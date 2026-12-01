(function (root) {
  'use strict';

  const valueText = d3.format('.1f');
  const missingColor = '#d5d9dd';
  const top = 22;
  const legendMax = 150;
  const color = d3.scaleSequential(d3.interpolateYlOrRd).domain([0, legendMax]).clamp(true);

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

  function mountHeatmap(container, {filters, stations, hourly, compact = false}) {
    const cell = compact ? 19 : 32;
    const left = compact ? 76 : 92;
    const rows = cleanHourly(hourly, stations.map(station => station.id));
    const names = new Map(stations.map(station => [station.id, station.name]));
    const panel = d3.select(container).classed('pm25-heatmap', true).classed('heatmap-compact', compact);
    const modes = panel.append('div').attr('class', 'heatmap-modes').attr('role', 'group').attr('aria-label', '热力图时间粒度');
    const buttons = modes.selectAll('button').data([
      {id: 'day', label: '日期 × 小时'}, {id: 'month', label: '月份 × 小时'},
    ]).join('button').attr('type', 'button').text(item => item.label);
    let mode = dayKeys(filters.bounds.startDate, filters.bounds.endDate).length <= 31 ? 'day' : 'month';
    function syncModeButtons() {
      buttons.attr('aria-pressed', item => item.id === mode);
    }
    syncModeButtons();
    if (!rows.length) panel.append('p').attr('role', 'status').text('暂无小时数据。');
    const chart = panel.append('div').attr('class', 'heatmap-chart');
    const svg = chart.append('svg').attr('role', 'group').attr('aria-label', '月份与小时 PM2.5 热力图');
    const tip = chart.append('div').attr('class', 'heatmap-tip').attr('role', 'tooltip').attr('hidden', true);
    const legend = panel.append('div').attr('class', 'heatmap-legend');
    legend.append('span').text('低 0');
    legend.append('i').style('background', `linear-gradient(to right, ${color(0)}, ${color(50)}, ${color(100)}, ${color(150)})`);
    legend.append('span').text('高 ≥150 μg/m³');
    legend.append('b').text('无样本');
    const detail = panel.append('div').attr('class', 'heatmap-detail').attr('aria-live', 'polite');
    const detailHeading = detail.append('div').attr('class', 'heatmap-detail-heading');
    const detailTitle = detailHeading.append('h3');
    const clearDetail = detailHeading.append('button').attr('type', 'button').text('清除选择');
    const detailIntro = detail.append('p');
    const detailMetrics = detail.append('div').attr('class', 'heatmap-detail-metrics');
    const detailList = detail.append('ul').attr('class', 'heatmap-detail-stations');
    let selected = null;

    function syncSelection() {
      svg.selectAll('.heatmap-cell').attr('aria-pressed', item => Boolean(selected
        && item.month === selected.month && item.hour === selected.hour))
        .classed('is-selected', item => Boolean(selected
          && item.month === selected.month && item.hour === selected.hour));
    }

    function renderDetail(state) {
      detail.attr('hidden', selected ? null : true);
      if (!selected) return;
      const info = cellDetails(rows, state, selected.month, selected.hour, mode);
      detailTitle.text(`${selected.month} · ${String(selected.hour).padStart(2, '0')}:00`);
      detailIntro.text(info.count ? `${info.count}条有效记录` : '无有效记录');
      detailMetrics.selectAll('div').data([
        {label: '平均', value: info.mean}, {label: '最低', value: info.min}, {label: '最高', value: info.max},
      ]).join('div').html('').each(function (item) {
        const box = d3.select(this);
        box.append('span').text(item.label);
        box.append('strong').text(item.value === null ? '—' : `${valueText(item.value)} μg/m³`);
      });
      detailList.selectAll('li').data(info.stations, item => item.stationId).join('li')
        .text(item => `${names.get(item.stationId)}：${valueText(item.mean)} μg/m³ · ${item.count} 条记录`);
    }
    clearDetail.on('click', () => {
      selected = null;
      syncSelection();
      renderDetail(filters.getState());
    });

    function tooltip(event, item) {
      const subject = filters.getState().stationId === null ? '全部站点' : names.get(filters.getState().stationId);
      tip.text(`${item.month} · ${String(item.hour).padStart(2, '0')}:00 · ${subject} · `
        + (item.count ? `平均 ${valueText(item.value)} μg/m³ · ${item.count} 个有效小时记录` : '无样本'));
      tip.attr('hidden', null);
      const box = chart.node().getBoundingClientRect();
      const x = event.clientX ? event.clientX - box.left : 0;
      const y = event.clientY ? event.clientY - box.top : 0;
      tip.style('left', `${Math.min(Math.max(x + 8, 0), Math.max(box.width - 270, 0))}px`)
        .style('top', `${Math.max(y - 44, 0)}px`);
    }

    function render(state) {
      const months = mode === 'day' ? dayKeys(state.startDate, state.endDate) : monthKeys(state.startDate, state.endDate);
      if (selected && !months.includes(selected.month)) selected = null;
      const data = aggregate(rows, state, months, mode);
      const height = top + months.length * cell + (compact ? 35 : 64);
      svg.attr('viewBox', `0 0 ${left + 24 * cell + 20} ${height}`)
        .attr('aria-label', `${mode === 'day' ? '日期' : '月份'}与小时 PM2.5 热力图`);
      svg.selectAll('*').remove();
      const grid = svg.append('g').attr('transform', `translate(${left},${top})`);
      grid.selectAll('.heatmap-hour').data(d3.range(24)).join('text')
        .attr('class', 'heatmap-hour').attr('x', hour => hour * cell + cell / 2)
        .attr('y', -7).attr('text-anchor', 'middle')
        .text(hour => String(hour).padStart(2, '0'));
      grid.selectAll('.heatmap-month').data(months).join('text')
        .attr('class', 'heatmap-month').attr('x', -8)
        .attr('y', (_, index) => index * cell + cell / 2)
        .attr('dominant-baseline', 'central')
        .attr('text-anchor', 'end').text(month => month);
      grid.selectAll('.heatmap-cell').data(data).join('rect')
        .attr('class', 'heatmap-cell').attr('x', item => item.hour * cell + 1)
        .attr('y', item => months.indexOf(item.month) * cell + 1)
        .attr('width', cell - 2).attr('height', cell - 2).attr('rx', 3)
        .attr('fill', item => item.count ? color(item.value) : missingColor)
        .attr('tabindex', 0).attr('role', 'button')
        .attr('aria-label', item => `${item.month} ${item.hour}时，${item.count ? `平均${valueText(item.value)}微克每立方米，${item.count}条记录` : '无样本'}`)
        .on('mouseenter focus', tooltip)
        .on('mousemove', tooltip)
        .on('mouseleave blur', () => tip.attr('hidden', true))
        .on('click', (_, item) => {
          selected = selected && selected.month === item.month && selected.hour === item.hour ? null
            : {month: item.month, hour: item.hour};
          syncSelection();
          renderDetail(filters.getState());
        })
        .on('keydown', (event, item) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            selected = selected && selected.month === item.month && selected.hour === item.hour ? null
              : {month: item.month, hour: item.hour};
            syncSelection();
            renderDetail(filters.getState());
          }
        });
      syncSelection();
      renderDetail(state);
      svg.append('text').attr('class', 'heatmap-axis-label')
        .attr('x', left + 12 * cell).attr('y', height - 10)
        .attr('text-anchor', 'middle').text('北京时间（小时）');
    }
    buttons.on('click', (_, item) => {
      mode = item.id;
      selected = null;
      syncModeButtons();
      render(filters.getState());
    });
    return filters.subscribe(render);
  }

  root.mountPm25Heatmap = mountHeatmap;
  root.pm25HeatmapData = {cleanHourly, aggregate, monthKeys, dayKeys, cellDetails};
})(window);
