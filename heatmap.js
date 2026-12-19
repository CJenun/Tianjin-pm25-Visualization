(function (root) {
  'use strict';

  const valueText = d3.format('.1f');
  const briefValueText = d3.format('.0f');
  const missingColor = '#d5d9dd';
  const top = 22;
  const legendMax = 150;
  const color = d3.scaleSequential(t => d3.interpolateBlues(.13 + .78 * t)).domain([0, legendMax]).clamp(true);

  // The source contract is one Beijing-time observation per station, date and hour.
  function cleanHourly(rows, stationIds) {
    const known = new Set(stationIds);
    const unique = new Map();
    for (const row of rows || []) {
      if (!row || !known.has(row.stationId) || typeof row.date !== 'string'
          || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
          || !Number.isInteger(row.hour) || row.hour < 0 || row.hour > 23
          || !Number.isFinite(row.pm25) || row.pm25 < 0) continue;
      const key = `${row.stationId}|${row.date}|${row.hour}`;
      if (!unique.has(key)) unique.set(key, row);
    }
    return [...unique.values()];
  }

  function aggregate(rows, state, keys, mode = 'month') {
    const groups = new Map();
    for (const row of rows) {
      if (row.date < state.startDate || row.date > state.endDate
          || (state.stationId !== null && row.stationId !== state.stationId)) continue;
      const period = mode === 'day' ? row.date : row.date.slice(0, 7);
      const key = `${period}|${row.hour}`;
      const item = groups.get(key) || {sum: 0, count: 0};
      item.sum += row.pm25;
      item.count += 1;
      groups.set(key, item);
    }
    return keys.flatMap(month => d3.range(24).map(hour => {
      const item = groups.get(`${month}|${hour}`);
      return {month, hour, count: item?.count || 0, value: item ? item.sum / item.count : null};
    }));
  }

  function dayKeys(start, end) {
    const keys = [];
    const limit = Date.parse(`${end}T00:00:00Z`);
    for (let time = Date.parse(`${start}T00:00:00Z`); time <= limit; time += 86400000) {
      keys.push(new Date(time).toISOString().slice(0, 10));
    }
    return keys;
  }

  function cellDetails(rows, state, period, hour, mode) {
    const matching = rows.filter(row => row.date >= state.startDate && row.date <= state.endDate
      && (state.stationId === null || row.stationId === state.stationId)
      && (mode === 'day' ? row.date === period : row.date.slice(0, 7) === period)
      && row.hour === hour);
    const stations = d3.rollups(matching, values => ({count: values.length,
      mean: d3.mean(values, row => row.pm25)}), row => row.stationId)
      .map(([stationId, stats]) => ({stationId, ...stats}))
      .sort((a, b) => b.mean - a.mean || a.stationId.localeCompare(b.stationId));
    return {count: matching.length, mean: d3.mean(matching, row => row.pm25) ?? null,
      min: d3.min(matching, row => row.pm25) ?? null,
      max: d3.max(matching, row => row.pm25) ?? null, stations};
  }

  function monthKeys(start, end) {
    const keys = [];
    let year = +start.slice(0, 4);
    let month = +start.slice(5, 7);
    const limit = +end.slice(0, 4) * 12 + +end.slice(5, 7);
    while (year * 12 + month <= limit) {
      keys.push(`${year}-${String(month).padStart(2, '0')}`);
      if (++month === 13) { month = 1; year++; }
    }
    return keys;
  }

  function tileShape(kind, width, height) {
    if (kind === 'peak') {
      const radius = Math.min(width, height) / 2 + .65;
      return d3.symbol(d3.symbolCircle, Math.PI * radius ** 2)();
    }
    const x = width / 2;
    const y = height / 2;
    const radius = kind === 'high' ? Math.min(width, height) * .31 : .6;
    return ['M', -x + radius, -y, 'H', x - radius, 'Q', x, -y, x, -y + radius, 'V', y - radius,
      'Q', x, y, x - radius, y, 'H', -x + radius, 'Q', -x, y, -x, y - radius, 'V', -y + radius,
      'Q', -x, -y, -x + radius, -y, 'Z'].join(' ');
  }

  function mountHeatmap(container, {filters, stations, hourly, compact = false, previewDates,
    onHourPreview, onHourSelect, hourlyAnalysis, controlsContainer, detailContainer, vertical = false, chartSelections}) {
    const cell = compact ? 19 : 32;
    const rowHeight = compact && controlsContainer ? 13 : cell;
    const left = compact ? 76 : 92;
    const rows = cleanHourly(hourly, stations.map(station => station.id));
    const names = new Map(stations.map(station => [station.id, station.name]));
    const panel = d3.select(container).classed('pm25-heatmap', true).classed('heatmap-compact', compact)
      .classed('heatmap-vertical', vertical);
    const modes = (controlsContainer ? d3.select(controlsContainer) : panel).append('div')
      .attr('class', 'heatmap-modes').attr('role', 'group').attr('aria-label', '热力图视图');
    const modeOptions = [
      {id: 'day', label: '日期 × 小时'}, {id: 'month', label: '月份 × 小时'},
    ];
    const buttons = modes.selectAll('button').data(modeOptions).join('button').attr('type', 'button').text(item => item.label);
    let mode = dayKeys(filters.bounds.startDate, filters.bounds.endDate).length <= 31 ? 'day' : 'month';
    function syncModeButtons() {
      buttons.attr('aria-pressed', item => item.id === mode);
    }
    syncModeButtons();
    if (!rows.length) panel.append('p').attr('role', 'status').text('暂无小时数据。');
    const chart = panel.append('div').attr('class', 'heatmap-chart');
    const svg = chart.append('svg').attr('role', 'group').attr('aria-label', '月份与小时 PM2.5 热力图');
    const workspace = vertical ? container.closest('.map-workspace') : null;
    const tipHost = workspace ? d3.select(workspace) : chart;
    const tip = tipHost.append('div').attr('class', 'heatmap-tip')
      .classed('heatmap-float-tip', !!workspace).attr('role', 'tooltip').attr('hidden', true);
    const viewport = container.ownerDocument.defaultView;
    const hourlyDrawer = container.closest('.hourly-drawer');
    const analysisPanels = workspace?.querySelector('.analysis-panels');
    const detailHost = detailContainer ? d3.select(detailContainer) : panel;
    const legend = panel.append('div').attr('class', 'heatmap-legend');
    legend.append('span').text('低 0');
    legend.append('i').style('background', 'linear-gradient(to right, ' + [0, 50, 100, 150].map(color).join(',') + ')');
    legend.append('span').text('高 ≥150 μg/m³');
    const highLegend = hourlyAnalysis ? panel.append('div').attr('class', 'heatmap-shapes') : null;
    if (highLegend) {
      highLegend.append('div').attr('class', 'heatmap-shape-items').selectAll('span').data([
        {kind: 'normal', name: '普通时段'}, {kind: 'high', name: '高值时段'}, {kind: 'peak', name: '时段峰值'},
      ]).join('span').attr('class', item => 'heatmap-key-' + item.kind).text(item => item.name);
      highLegend.append('p').text(hourlyAnalysis.ruleDescription);
    }
    const detail = detailHost.append('div')
      .attr('class', 'heatmap-detail').attr('aria-live', 'polite').attr('hidden', true).property('inert', true);
    const detailTitle = detail.append('h3');
    const detailIntro = detail.append('p');
    const detailMetrics = detail.append('div').attr('class', 'heatmap-detail-metrics');
    const detailList = detail.append('ul').attr('class', 'heatmap-detail-stations');
    let selected = null;
    let previewDate = null;
    let previewHour;
    let highByCell = new Map();
    let layout;
    let floatingAnchor = null;

    function highSummary(item) {
      const entries = highByCell.get(item.month + '|' + item.hour);
      if (!entries?.length) return '';
      const label = '处于高值时段 ' + new Set(entries.map(entry => entry.stationId)).size + '站';
      const peaks = [...new Set(entries.filter(entry => entry.peak).map(entry => entry.stationId))];
      return label + (peaks.length ? '，时段峰值 ' + peaks.map(id => names.get(id)).join('、') : '');
    }

    function syncDatePreview() {
      const labels = svg.selectAll('.heatmap-month');
      const index = mode === 'month' || !layout ? -1 : layout.periods.indexOf(previewDate);
      labels.classed('is-previewed', (_, position) => position === index);
      const wholePeriod = index >= 0 && !Number.isInteger(previewHour);
      const outline = svg.select('.heatmap-preview-outline').attr('visibility', wholePeriod ? 'visible' : 'hidden');
      if (!wholePeriod) return;
      outline.attr('x', vertical ? index * layout.stepX : 0)
        .attr('y', vertical ? 0 : index * layout.stepY)
        .attr('width', vertical ? layout.stepX : layout.width)
        .attr('height', vertical ? layout.height : layout.stepY);
    }

    function syncSelection(animate = false) {
      const active = item => selected?.month === item.month && selected.hour === item.hour;
      const tiles = svg.selectAll('.heatmap-cell');
      const changed = animate ? tiles.filter(function (item) {
        return (this.getAttribute('aria-pressed') === 'true') !== active(item);
      }) : tiles;
      tiles.attr('aria-pressed', active);
      changed.interrupt('selection');
      const shapes = animate && root.pm25Motion.enabled()
        ? changed.transition('selection').duration(180).ease(d3.easeCubicOut) : changed;
      shapes.attr('d', function (item) {
        const kind = this.getAttribute('data-shape');
        return (active(item) ? layout.selectedShapes : layout.shapes)[kind];
      });
    }

    function renderDetail(state) {
      const card = detail.node();
      if (!selected) {
        if (!card.inert) root.pm25Motion.disclose(card, false);
        return;
      }
      if (card.inert) root.pm25Motion.disclose(card, true);
      else root.pm25Motion.fade(card, 160);
      detailTitle.text(`${selected.month} ${String(selected.hour).padStart(2, '0')}:00`);
      detailIntro.text('').attr('hidden', true);
      const info = cellDetails(rows, state, selected.month, selected.hour, mode);
      const highEntries = highByCell.get(selected.month + '|' + selected.hour) ?? [];
      const highStations = new Set(highEntries.map(entry => entry.stationId));
      const peaks = [...new Set(highEntries.filter(entry => entry.peak).map(entry => entry.stationId))];
      if (peaks.length) {
        detailIntro.attr('hidden', null).append('span').text('时段峰值 ');
        detailIntro.selectAll('strong').data(peaks).join('strong')
          .text((id, index) => (index ? '、' : '') + names.get(id));
      } else if (highStations.size || info.mean === null) {
        detailIntro.attr('hidden', null).text(highStations.size ? '持续高值' : '缺测');
      }
      const readings = [
        {label: '平均', value: info.mean}, {label: '最低', value: info.min}, {label: '最高', value: info.max},
      ];
      detailMetrics.selectAll('div').data(readings).join('div').html('').each(function (item) {
        const box = d3.select(this);
        box.append('span').text(item.label);
        box.append('strong').text(item.value === null ? '—' : valueText(item.value) + ' μg/m³');
      });
      detailList.selectAll('li').data(info.stations, item => item.stationId).join('li')
        .text('').each(function (item) {
          const station = d3.select(this);
          station.append(highStations.has(item.stationId) ? 'strong' : 'span').text(names.get(item.stationId));
          station.append('span').attr('class', 'heatmap-station-reading').text(`${valueText(item.mean)} μg/m³`);
        });
      placeDetail();
    }

    function placeDetail() {
      if (!selected || !workspace || !detailContainer) return;
      const activeTile = svg.select('.heatmap-cell[aria-pressed="true"]').node();
      if (!activeTile) return;
      const tileBox = activeTile.getBoundingClientRect();
      const workspaceBox = workspace.getBoundingClientRect();
      const drawerBox = (hourlyDrawer ?? chart.node()).getBoundingClientRect();
      const {width, height} = detail.node().getBoundingClientRect();
      if (!width || !height) return;
      const gap = 12;
      const stacked = Boolean(analysisPanels?.offsetHeight);
      const centerX = (tileBox.left + tileBox.right) / 2;
      const centerY = Math.max(drawerBox.top, Math.min((tileBox.top + tileBox.bottom) / 2, drawerBox.bottom));
      const drawerRight = hourlyDrawer ? workspaceBox.left + hourlyDrawer.offsetLeft + hourlyDrawer.offsetWidth : drawerBox.right;
      const left = stacked ? centerX - width / 2 : drawerRight + gap;
      const top = stacked ? workspaceBox.top + analysisPanels.offsetTop - gap - height : centerY - height / 2;
      const clampedLeft = Math.max(workspaceBox.left + gap, Math.min(left, workspaceBox.right - gap - width));
      const visibleBottom = Math.min(workspaceBox.bottom, viewport.innerHeight);
      const clampedTop = Math.max(workspaceBox.top + gap, Math.min(top, visibleBottom - gap - height));
      detailHost.style('left', clampedLeft - workspaceBox.left + 'px').style('top', clampedTop - workspaceBox.top + 'px');
    }
    function hideTip() {
      floatingAnchor = null;
      tip.attr('hidden', true);
    }

    function followFloatingTip() {
      if (!floatingAnchor) return;
      const {node, point} = floatingAnchor;
      const bounds = node.getBoundingClientRect();
      const [x, y] = point ?? [(bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2];
      if (container.ownerDocument.elementFromPoint(x, y) === node) placeFloatingTip(bounds);
      else hideTip();
    }

    function placeFloatingTip(target) {
      const pane = (hourlyDrawer ?? chart.node()).getBoundingClientRect();
      const width = tip.node().offsetWidth;
      const height = tip.node().offsetHeight;
      const gap = 12;
      const right = viewport.innerWidth - gap;
      const bottom = viewport.innerHeight - gap;
      const toRight = pane.right + gap;
      const toLeft = pane.left - width - gap;
      const clampX = x => Math.max(gap, Math.min(x, right - width));
      const clampY = y => Math.max(gap, Math.min(y, bottom - height));
      const sheet = analysisPanels?.getBoundingClientRect();
      const hasSheet = Boolean(sheet?.height);
      const x = clampX((target.left + target.right - width) / 2);
      const y = clampY((target.top + target.bottom - height) / 2);
      const candidates = hasSheet ? [[x, sheet.top - gap - height]]
        : [[toRight, y], [toLeft, y], [x, target.top - gap - height]];
      const avoid = [hasSheet ? sheet : pane, detail.node().getBoundingClientRect()];
      const position = root.pm25AnalysisData.mapReadoutPosition(workspace, tip.node(), candidates, avoid);
      if (!position) return hideTip();
      tip.style('left', position[0] + 'px').style('top', position[1] + 'px');
    }

    function tooltip(event, item) {
      if (mode !== 'month') onHourPreview?.(item.month, item.hour);
      if (selected?.month === item.month && selected.hour === item.hour) return;
      const stationId = filters.getState().stationId;
      const subject = stationId === null ? '全站均值' : names.get(stationId);
      const reading = item.value === null ? '缺测' : subject + ' ' + briefValueText(item.value) + ' μg/m³';
      const entries = highByCell.get(item.month + '|' + item.hour) ?? [];
      const peakIds = new Set(entries.filter(entry => entry.peak).map(entry => entry.stationId));
      const highIds = new Set(entries.map(entry => entry.stationId));
      const label = peakIds.size ? '时段峰值' : highIds.size ? '持续高值' : '';
      const count = peakIds.size || highIds.size;
      const state = label && stationId === null ? label + ' ' + count + '站' : label;
      const time = item.month + ' ' + String(item.hour).padStart(2, '0') + ':00';
      tip.text([time, reading, state].filter(Boolean).join('\n'));
      tip.attr('hidden', null);
      const target = event.currentTarget.getBoundingClientRect();
      if (workspace) {
        floatingAnchor = {node: event.currentTarget, point: event.type === 'focus' ? null : [event.clientX, event.clientY]};
        placeFloatingTip(target);
        return;
      }
      const box = chart.node().getBoundingClientRect();
      const x = (event.clientX ?? target.left + target.width / 2) - box.left;
      const y = (event.clientY ?? target.top) - box.top;
      const frame = chart.node();
      tip.style('left', (frame.scrollLeft + Math.min(Math.max(x + 8, 0), Math.max(box.width - tip.node().offsetWidth, 0))) + 'px')
        .style('top', Math.max(y - tip.node().offsetHeight - 8, 0) + 'px');
    }

    function selectCell(item) {
      hideTip();
      selected = selected && selected.month === item.month && selected.hour === item.hour ? null
        : {month: item.month, hour: item.hour};
      if (mode !== 'month') onHourSelect?.(selected?.month, selected?.hour);
      syncSelection(true);
      renderDetail(filters.getState());
    }

    function render(state) {
      const redraw = svg.node().childElementCount > 0;
      highByCell = hourlyAnalysis?.highGrid(state, mode) ?? new Map();
      const months = mode === 'month' ? monthKeys(state.startDate, state.endDate) : dayKeys(state.startDate, state.endDate);
      if (selected && !months.includes(selected.month)) selected = null;
      const data = aggregate(rows, state, months, mode);
      hideTip();
      const stepX = vertical ? Math.min(27, 244 / months.length) : cell;
      const stepY = vertical ? 17 : rowHeight;
      const gridWidth = (vertical ? months.length : 24) * stepX;
      const gridHeight = (vertical ? 24 : months.length) * stepY;
      const width = vertical ? 286 : left + gridWidth + 20;
      const height = top + gridHeight + (vertical ? 5 : compact ? 21 : 64);
      const startX = vertical ? 28 + (244 - gridWidth) / 2 : left;
      layout = {periods: months, stepX, stepY, width: gridWidth, height: gridHeight};
      svg.attr('viewBox', '0 0 ' + width + ' ' + height)
        .attr('aria-label', (mode === 'month' ? '月份' : '日期') + '与小时 PM2.5 热力图');
      svg.selectAll('*').remove();
      const grid = svg.append('g').attr('transform', 'translate(' + startX + ',' + top + ')');
      const highEntries = item => highByCell.get(item.month + '|' + item.hour);
      const kind = item => highEntries(item)?.some(entry => entry.peak) ? 'peak'
        : highEntries(item)?.length ? 'high' : 'normal';
      const middle = (index, step) => (index + .5) * step;
      grid.selectAll('.heatmap-hour').data(d3.range(24)).join('text')
        .attr('class', 'heatmap-hour').attr('x', hour => vertical ? -8 : middle(hour, stepX))
        .attr('y', hour => vertical ? middle(hour, stepY) : -7)
        .attr('dominant-baseline', vertical ? 'central' : null)
        .attr('text-anchor', vertical ? 'end' : 'middle')
        .text(hour => String(hour).padStart(2, '0'));
      const sharedMonth = vertical && mode !== 'month' && months[0].slice(0, 7) === months.at(-1).slice(0, 7);
      if (sharedMonth) {
        grid.append('text').attr('class', 'heatmap-month-context').attr('x', -5).attr('y', -7)
          .attr('text-anchor', 'end').text(Number(months[0].slice(5, 7)) + '月');
      }
      grid.selectAll('.heatmap-month').data(months).join('text')
        .attr('class', 'heatmap-month').attr('x', (_, index) => vertical ? middle(index, stepX) : -8)
        .attr('y', (_, index) => vertical ? -7 : middle(index, stepY))
        .attr('dominant-baseline', vertical ? null : 'central')
        .attr('text-anchor', vertical ? 'middle' : 'end')
        .text(period => {
          if (!vertical || mode === 'month') return period;
          return sharedMonth ? period.slice(8) : Number(period.slice(5, 7)) + '/' + Number(period.slice(8));
        });
      const tileWidth = vertical ? Math.min(stepX, stepY) - 2 : stepX - 2;
      const tileHeight = vertical ? tileWidth : stepY - 2;
      const shapeNames = ['normal', 'high', 'peak'];
      layout.shapes = Object.fromEntries(shapeNames.map(name => [name, tileShape(name, tileWidth, tileHeight)]));
      layout.selectedShapes = Object.fromEntries(shapeNames.map(name => [name, tileShape(name, tileWidth * 1.15, tileHeight * 1.15)]));
      const tiles = grid.selectAll('.heatmap-cell').data(data).join('path')
        .attr('class', 'heatmap-cell').attr('data-shape', kind)
        .attr('data-date', item => item.month).attr('data-hour', item => item.hour)
        .attr('transform', item => {
          const i = months.indexOf(item.month);
          return 'translate(' + middle(vertical ? i : item.hour, stepX) + ',' + middle(vertical ? item.hour : i, stepY) + ')';
        })
        .attr('fill', item => item.value === null ? missingColor : color(item.value))
        .attr('tabindex', (_, index) => index === 0 ? 0 : -1).attr('role', 'button')
        .attr('aria-label', item => [`${item.month} ${item.hour}时`, item.value !== null ? `平均${valueText(item.value)}微克每立方米`
            : '无样本', highSummary(item)].filter(Boolean).join('，'))
        .on('mouseenter focus', tooltip)
        .on('mousemove', tooltip)
        .on('mouseleave blur', () => {
          hideTip();
          onHourPreview?.(null);
        })
        .on('click', (_, item) => selectCell(item))
        .on('keydown', (event, item) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            selectCell(item);
            return;
          }
          const offset = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
          if (!offset) return;
          event.preventDefault();
          const [dx, dy] = offset;
          const period = months[months.indexOf(item.month) + (vertical ? dx : dy)];
          const hour = item.hour + (vertical ? dy : dx);
          const target = tiles.filter(row => row.month === period && row.hour === hour).node();
          if (!target) return;
          tiles.attr('tabindex', function () { return this === target ? 0 : -1; });
          target.focus();
        });
      grid.append('rect').attr('class', 'heatmap-preview-outline').attr('rx', 2).attr('aria-hidden', 'true');
      syncDatePreview();
      syncSelection();
      renderDetail(state);
      if (!vertical) {
        svg.append('text').attr('class', 'heatmap-axis-label')
          .attr('x', width / 2).attr('y', height - 5).attr('text-anchor', 'middle').text('北京时间（小时）');
      }
      if (redraw) root.pm25Motion.fade(svg.node());
    }
    buttons.on('click', (_, item) => {
      if (selected && mode !== 'month') onHourSelect?.(null);
      mode = item.id;
      selected = null;
      onHourPreview?.(null);
      syncModeButtons();
      render(filters.getState());
    });
    const unsubscribe = filters.subscribe(render);
    chartSelections?.on('select.heatmap', source => {
      if (source === 'heatmap' || !selected) return;
      selected = null;
      hideTip();
      syncSelection(true);
      renderDetail(filters.getState());
    });
    previewDates?.on('change.heatmap', (date, hour) => {
      previewDate = date;
      previewHour = hour;
      syncDatePreview();
    });
    if (workspace) {
      viewport.addEventListener('scroll', followFloatingTip, true);
      viewport.addEventListener('scroll', placeDetail, true);
      viewport.addEventListener('resize', placeDetail);
      viewport.addEventListener('resize', hideTip);
      workspace.addEventListener('map-layout', placeDetail);
      workspace.addEventListener('map-layout', hideTip);
    }
    return () => {
      unsubscribe();
      previewDates?.on('change.heatmap', null);
      chartSelections?.on('select.heatmap', null);
      if (workspace) {
        viewport.removeEventListener('scroll', followFloatingTip, true);
        viewport.removeEventListener('scroll', placeDetail, true);
        viewport.removeEventListener('resize', placeDetail);
        viewport.removeEventListener('resize', hideTip);
        workspace.removeEventListener('map-layout', placeDetail);
        workspace.removeEventListener('map-layout', hideTip);
        tip.remove();
      }
    };
  }

  root.mountPm25Heatmap = mountHeatmap;
  root.pm25HeatmapData = {cleanHourly, aggregate, monthKeys, dayKeys, cellDetails};
})(window);
