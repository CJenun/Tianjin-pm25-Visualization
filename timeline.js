(function (root) {
  'use strict';

  const parseDate = d3.utcParse('%Y-%m-%d');
  const dateKey = d3.utcFormat('%Y-%m-%d');
  const valueText = d3.format('.1f');
  const briefValueText = d3.format('.0f');
  const DAY = 86400000;
  const MIN_HOURS = 20;
  const MAX_HOURS = 24;
  const VIEW_WIDTH = 900;
  const LEFT = 57;
  const RIGHT = 875;
  const TOP = 32;
  const OVERVIEW_TOP = 9;
  const OVERVIEW_BOTTOM = 62;

  function dayIndex(rows) {
    const byStation = d3.group(rows, row => row.stationId, row => row.date);
    return (stationId, date) => {
      const row = byStation.get(stationId)?.get(date)?.[0];
      return row && Number.isInteger(row.validHours) && row.validHours >= MIN_HOURS && row.validHours <= MAX_HOURS
        && Number.isFinite(row.pm25) && row.pm25 >= 0 ? row : null;
    };
  }

  function createTimeline(container, {filters, daily, stations, controlsContainer, chartHeight = 277, chartWidth = VIEW_WIDTH,
    onPreviewDate, onSelectDate, chartSelections, highStationsByDate, highRule}) {
    const {startDate: first, endDate: last} = filters.bounds;
    const stationNames = new Map(stations.map(({id, name}) => [id, name]));
    const origin = parseDate(first);
    const length = d3.utcDay.count(origin, parseDate(last)) + 1;
    const dateAt = day => d3.utcDay.offset(origin, day);
    const dayAt = value => Math.round((value - origin) / DAY);
    const readDay = dayIndex(daily);
    function valuesFor(stationId) {
      const ids = stationId === null ? [...stationNames.keys()] : [stationId];
      return d3.range(length).map(i => {
        const date = dateAt(i);
        const key = dateKey(date);
        const valid = ids.map(id => readDay(id, key)).filter(Boolean);
        return {
          date, value: d3.mean(valid, row => row.pm25), count: valid.length,
          lowest: d3.least(valid, row => row.pm25), highest: d3.greatest(valid, row => row.pm25),
        };
      });
    }
    const network = valuesFor(null);
    const maximum = Math.max(10, d3.max(network, point => point.highest?.pm25) ?? 0);
    const dateAxisY = chartHeight - (highStationsByDate ? 23 : 41);
    const baseline = dateAxisY - (highStationsByDate ? 60 : 0);
    const right = chartWidth - (VIEW_WIDTH - RIGHT);
    const panel = d3.select(container).classed('pm25-timeline', true);
    const shell = panel.append('div').attr('class', 'trend-chart');
    const main = shell.append('svg').attr('viewBox', `0 0 ${chartWidth} ${chartHeight}`)
      .attr('role', 'group').attr('aria-label', '所选范围的 PM2.5 日均折线图');
    const readout = root.pm25AnalysisData.createChartReadout(shell.node(), main.node(), 'trend-tooltip');
    const controls = controlsContainer ? d3.select(controlsContainer).classed('pm25-timeline', true) : panel;
    const overviewWidth = controlsContainer ? 450 : VIEW_WIDTH;
    const overviewLeft = controlsContainer ? 13 : LEFT;
    const overviewRight = controlsContainer ? overviewWidth - 16 : RIGHT;
    const overview = controls.append('svg').attr('viewBox', `0 0 ${overviewWidth} 90`)
      .attr('role', 'img').attr('aria-label', '拖选日期范围的 PM2.5 概览');

    function line(projectionX, projectionY) {
      return d3.line().defined(point => point.value !== undefined)
        .x(point => projectionX(point.date)).y(point => projectionY(point.value));
    }

    function dateAxis(x, start, end) {
      const count = d3.utcDay.count(start, end) + 1;
      const axis = d3.axisBottom(x).tickSizeOuter(0);
      if (count <= 7) return axis.tickValues(d3.utcDay.range(start, d3.utcDay.offset(end, 1))).tickFormat(d3.utcFormat('%m-%d'));
      return axis.ticks(6).tickFormat(d3.utcFormat(count > 150 ? '%Y-%m' : '%m-%d'));
    }

    let previewDate = null;
    let resetSelection = () => {};
    function preview(date) {
      if (date === previewDate) return;
      previewDate = date;
      onPreviewDate?.(date);
    }

    function drawMain(selection, series) {
      const redraw = main.node().childElementCount > 0;
      resetSelection(true);
      main.selectAll('*').remove();
      const firstIndex = dayAt(parseDate(selection.startDate));
      const lastIndex = dayAt(parseDate(selection.endDate));
      const selected = series.slice(firstIndex, lastIndex + 1);
      const ranges = network.slice(firstIndex, lastIndex + 1);
      const start = selected[0].date;
      const end = selected[selected.length - 1].date;
      const domain = firstIndex === lastIndex ? [new Date(+start - DAY / 2), new Date(+end + DAY / 2)] : [start, end];
      const x = d3.scaleUtc().domain(domain).range([LEFT, right]);
      const y = d3.scaleLinear().domain([0, maximum]).nice().range([baseline, TOP]);
      const highCounts = highStationsByDate?.(selection);
      main.append('text').attr('class', 'trend-unit').attr('x', LEFT).attr('y', 19).text('浓度/μg/m³');
      main.append('g').attr('class', 'trend-grid').attr('transform', `translate(${LEFT},0)`)
        .call(d3.axisLeft(y).ticks(5).tickSize(LEFT - right));
      main.append('g').attr('class', 'trend-axis').attr('transform', `translate(0,${dateAxisY})`).call(dateAxis(x, start, end));
      const comparable = point => (point?.count ?? 0) >= 2;
      const area = d3.area().defined(comparable).x(point => x(point.date))
        .y0(point => y(point.lowest.pm25)).y1(point => y(point.highest.pm25));
      main.append('path').datum(ranges).attr('class', 'trend-range').attr('d', area);
      main.selectAll('.trend-range-single').data(ranges.filter((point, i) =>
        comparable(point) && !comparable(ranges[i - 1]) && !comparable(ranges[i + 1])))
        .join('line').attr('class', 'trend-range-single')
        .attr('x1', point => x(point.date)).attr('x2', point => x(point.date))
        .attr('y1', point => y(point.lowest.pm25)).attr('y2', point => y(point.highest.pm25));
      const valid = selected.filter(d => d.value !== undefined);
      const name = selection.stationId === null ? '全站均值' : stationNames.get(selection.stationId);
      if (valid.length) {
        main.append('path').datum(selected).attr('class', 'trend-line').attr('d', line(x, y));
        main.selectAll('.trend-point').data(valid.filter((point) => {
          if (selected.length < 50) return true;
          const i = dayAt(point.date) - firstIndex;
          return selected[i - 1]?.value === undefined && selected[i + 1]?.value === undefined;
        })).join('circle').attr('class', 'trend-point').attr('cx', d => x(d.date)).attr('cy', d => y(d.value)).attr('r', 3)
          .attr('role', 'button').attr('tabindex', 0)
          .attr('aria-label', point => dateKey(point.date) + ' ' + name + ' ' + valueText(point.value) + '微克每立方米');
      } else {
        main.append('text').attr('class', 'trend-empty').attr('x', (LEFT + right) / 2).attr('y', 130)
          .attr('text-anchor', 'middle').text('所选范围无有效日均值');
      }
      if (highCounts) {
        const stripBottom = dateAxisY - 2;
        const highY = d3.scaleLinear([0, Math.max(1, stations.length)], [stripBottom, baseline + 13]);
        const barWidth = Math.min(18, (right - LEFT) / selected.length * .55);
        const strips = main.append('g').attr('class', 'trend-high-strip').attr('aria-label', '高值站点数 ' + highRule);
        strips.append('title').text(highRule);
        const readings = selected.map(({date}) => ({date, count: highCounts.get(dateKey(date)) ?? 0}));
        strips.selectAll('rect').data(readings.filter(row => row.count)).join('rect')
          .attr('class', 'trend-high-count').attr('x', row => x(row.date) - barWidth / 2)
          .attr('y', row => highY(row.count)).attr('width', barWidth)
          .attr('height', row => stripBottom - highY(row.count)).attr('rx', 2)
          .attr('data-date', row => dateKey(row.date)).attr('data-count', row => row.count);
        if (selected.length <= 12) {
          strips.selectAll('text').data(readings).join('text').attr('class', 'trend-high-label')
            .attr('text-anchor', 'middle').attr('x', row => x(row.date)).attr('y', row => highY(row.count) - 4)
            .text(row => row.count);
        }
      }
      const guide = main.append('line').attr('class', 'trend-date-guide').attr('y1', TOP).attr('y2', dateAxisY)
        .attr('visibility', 'hidden');
      const marker = main.append('circle').attr('class', 'trend-marker').attr('r', 5).attr('visibility', 'hidden')
        .attr('pointer-events', 'none');
      const surface = main.append('rect').attr('class', 'trend-surface').attr('x', LEFT).attr('y', TOP)
        .attr('width', right - LEFT).attr('height', dateAxisY - TOP).attr('fill', 'transparent');
      const points = main.selectAll('.trend-point').raise();
      const drawn = new Set(points.data());
      let pinned = null;
      let pinnedPointer;

      function nearest(px) {
        const index = dayAt(x.invert(px)) - firstIndex;
        return selected[Math.max(0, Math.min(selected.length - 1, index))];
      }

      function show(point, detailed, pointer) {
        const date = dateKey(point.date);
        const format = detailed ? valueText : briefValueText;
        const reading = value => value === undefined ? '缺测' : format(value) + ' μg/m³';
        const rows = [{label: name, value: reading(point.value)}];
        const range = network[dayAt(point.date)];
        if (detailed && comparable(range)) {
          rows.push({label: '最低 ' + stationNames.get(range.lowest.stationId), value: reading(range.lowest.pm25)},
            {label: '最高 ' + stationNames.get(range.highest.stationId), value: reading(range.highest.pm25), bold: true});
        }
        if (detailed && highCounts) rows.push({label: '高值站点', value: (highCounts.get(date) ?? 0) + '站'});
        const px = x(point.date);
        const py = point.value === undefined ? TOP : y(point.value);
        guide.attr('x1', px).attr('x2', px).attr('visibility', detailed ? 'hidden' : 'visible');
        marker.attr('cx', px).attr('cy', py).attr('r', detailed ? 5.5 : 4.5)
          .attr('visibility', point.value !== undefined && !drawn.has(point) ? 'visible' : 'hidden');
        points.attr('r', item => item === pinned ? 5.5 : item === point && !detailed ? 4.5 : 3);
        readout.show(date, rows, px, py, detailed, pointer);
      }

      function clearHover() {
        preview(null);
        if (pinned) {
          show(pinned, true, pinnedPointer);
          return;
        }
        guide.attr('visibility', 'hidden');
        marker.attr('visibility', 'hidden');
        points.attr('r', 3);
        readout.hide();
      }

      function inspect(point, pointer) {
        preview(dateKey(point.date));
        show(point, point === pinned, pointer);
      }

      function syncSelection() {
        points.attr('aria-pressed', item => item === pinned);
        clearHover();
      }

      function select(point, pointer) {
        pinned = pinned === point ? null : point;
        pinnedPointer = pinned ? pointer : undefined;
        onSelectDate?.(pinned ? dateKey(pinned.date) : null);
        syncSelection();
      }

      resetSelection = notify => {
        const hadSelection = !!pinned;
        pinned = null;
        pinnedPointer = undefined;
        if (notify && hadSelection) onSelectDate?.(null);
        syncSelection();
      };

      main.on('pointermove.inspect', event => {
        const [px, py] = d3.pointer(event, main.node());
        if (px < LEFT - 6 || px > right + 6 || py < TOP - 6 || py > dateAxisY) return clearHover();
        inspect(nearest(px), [px, py]);
      }).on('pointerleave.inspect pointercancel.inspect', clearHover);
      surface.on('click', event => {
        const pointer = d3.pointer(event, main.node());
        select(nearest(pointer[0]), pointer);
      });
      points.on('focus', (_, point) => inspect(point)).on('blur', clearHover)
        .on('click', (event, point) => select(point, event.detail ? d3.pointer(event, main.node()) : undefined))
        .on('keydown', (event, point) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          select(point);
        });
      syncSelection();
      if (redraw) root.pm25Motion.fade(main.node());
    }

    const overviewX = d3.scaleUtc().domain([origin, dateAt(length)]).range([overviewLeft, overviewRight]);
    const overviewY = d3.scaleLinear().domain([0, Math.max(10, d3.max(network, d => d.value) ?? 0)])
      .range([OVERVIEW_BOTTOM, OVERVIEW_TOP]);
    overview.append('rect').attr('class', 'trend-overview-background').attr('x', overviewLeft).attr('y', OVERVIEW_TOP)
      .attr('width', overviewRight - overviewLeft).attr('height', OVERVIEW_BOTTOM - OVERVIEW_TOP);
    const overviewLine = overview.append('path').attr('class', 'trend-line');
    const overviewPoints = overview.append('g');
    const overviewMarkX = date => overviewX(new Date(+date + DAY / 2));
    const overviewAxisX = overviewX.copy().domain([new Date(+origin - DAY / 2), new Date(+dateAt(length) - DAY / 2)]);
    overview.append('g').attr('class', 'trend-axis').attr('transform', `translate(0,${OVERVIEW_BOTTOM})`)
      .call(dateAxis(overviewAxisX, origin, dateAt(length - 1)));
    const brush = d3.brushX().extent([[overviewLeft, OVERVIEW_TOP], [overviewRight, OVERVIEW_BOTTOM]]).on('end', event => {
      if (!event.sourceEvent) return;
      if (!event.selection) {
        filters.setDateRange(first, last);
      } else {
        const [start, end] = event.selection.map(px => dayAt(overviewX.invert(px)));
        const from = Math.max(0, Math.min(length - 1, start));
        const to = Math.max(from, Math.min(length - 1, end - 1));
        filters.setDateRange(dateKey(dateAt(from)), dateKey(dateAt(to)));
      }
      syncBrush(filters.getState());
    });
    const brushLayer = overview.append('g').attr('class', 'trend-brush').call(brush);

    function syncBrush(selection) {
      const active = d3.brushSelection(brushLayer.node());
      if (selection.startDate === first && selection.endDate === last) {
        if (active) brushLayer.call(brush.move, null);
        return;
      }
      const ends = [parseDate(selection.startDate), d3.utcDay.offset(parseDate(selection.endDate), 1)].map(overviewX);
      if (!active || active.some((px, i) => Math.abs(px - ends[i]) > .01)) brushLayer.call(brush.move, ends);
    }

    let previousStation;
    let series;
    const unsubscribe = filters.subscribe(selection => {
      if (previousStation !== selection.stationId) {
        previousStation = selection.stationId;
        series = selection.stationId === null ? network : valuesFor(selection.stationId);
        overviewY.domain([0, Math.max(10, d3.max(network, d => d.value) ?? 0, d3.max(series, d => d.value) ?? 0)]);
        overviewLine.datum(series).attr('d', line(overviewMarkX, overviewY));
        overviewPoints.selectAll('circle').data(series.filter((point, i) => point.value !== undefined
          && series[i - 1]?.value === undefined && series[i + 1]?.value === undefined))
          .join('circle').attr('class', 'trend-point').attr('r', 2)
          .attr('cx', point => overviewMarkX(point.date)).attr('cy', point => overviewY(point.value));
      }
      const station = selection.stationId === null ? '全部样本站点' : stationNames.get(selection.stationId);
      main.attr('aria-label', `${station}PM2.5日均折线图，${selection.startDate}至${selection.endDate}`
        + (highStationsByDate ? '，含各站日均范围和高值站点数' : ''));
      syncBrush(selection);
      drawMain(selection, series);
    });
    chartSelections?.on('select.trend', source => {
      if (source !== 'trend') resetSelection(false);
    });
    return () => {
      resetSelection(true);
      unsubscribe();
      chartSelections?.on('select.trend', null);
      readout.remove();
      panel.selectAll('*').remove();
      if (controlsContainer) controls.selectAll('*').remove();
    };
  }

  root.mountPm25Timeline = createTimeline;
})(window);
