(function (root) {
  'use strict';

  const valueText = d3.format('.1f');
  const dateText = d3.utcFormat('%Y-%m-%d');
  const parseDate = d3.utcParse('%Y-%m-%d');
  const missingColor = '#d5d9dd';
  const color = d3.scaleSequential(t => d3.interpolateBlues(.13 + .78 * t)).domain([0, 150]).clamp(true);
  const hours = d3.range(24);
  const hourText = hour => String(hour).padStart(2, '0');

  function cleanHourly(rows, districtIds) {
    const known = new Set(districtIds);
    const unique = new Map();
    for (const row of rows || []) {
      if (!row || !known.has(row.districtId) || typeof row.date !== 'string'
          || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
          || !Number.isInteger(row.hour) || row.hour < 0 || row.hour > 23
          || !Number.isFinite(row.pm25) || row.pm25 < 0) continue;
      const key = row.districtId + '|' + row.date + '|' + row.hour;
      if (!unique.has(key)) unique.set(key, row);
    }
    return [...unique.values()];
  }

  function mountHeatmap(container, {filters, districts, hourly}) {
    const rows = cleanHourly(hourly, districts.map(district => district.id));
    const names = new Map(districts.map(district => [district.id, district.name]));
    const panel = d3.select(container).classed('pm25-heatmap heatmap-vertical', true);
    const chart = panel.append('div').attr('class', 'heatmap-chart');
    const svg = chart.append('svg').attr('role', 'group').attr('aria-label', '日期与小时 PM2.5 热力图');
    const readout = root.pm25AnalysisData.createChartReadout(chart.node(), svg.node(), 'heatmap-tip');
    const legend = panel.append('div').attr('class', 'heatmap-legend').attr('aria-label', '浓度色标');
    legend.append('span').text('0');
    legend.append('i').style('background', 'linear-gradient(to right, ' + [0, 50, 100, 150].map(color).join(',') + ')');
    legend.append('span').text('≥150 μg/m³');

    const unsubscribe = filters.subscribe(state => {
      const {startDate, endDate, districtId} = state;
      const redraw = svg.node().childElementCount > 0;
      readout.hide();
      svg.selectAll('*').remove();

      const dates = d3.utcDay.range(parseDate(startDate), d3.utcDay.offset(parseDate(endDate), 1)).map(dateText);
      const subject = districtId === null ? '全市各区均值' : names.get(districtId);
      const readings = d3.rollup(rows.filter(row => row.date >= startDate && row.date <= endDate
        && (districtId === null || districtId === row.districtId)), rows => d3.mean(rows, row => row.pm25),
      row => row.date, row => row.hour);
      const stepX = Math.min(27, 244 / dates.length);
      const stepY = 17;
      const tileSize = Math.min(stepX, stepY) * .88;
      const left = 28 + (244 - stepX * dates.length) / 2;
      const top = 22;
      const width = 286;
      const height = top + hours.length * stepY + 5;
      const dayX = column => left + (column + .5) * stepX;
      const hourY = hour => top + (hour + .5) * stepY;
      svg.attr('viewBox', [0, 0, width, height].join(' '))
        .attr('aria-label', subject + '日期与小时 PM2.5 热力图');

      svg.selectAll('.heatmap-hour').data(hours).join('text').attr('class', 'heatmap-hour')
        .attr('x', left - 8).attr('y', hourY).attr('dominant-baseline', 'central')
        .attr('text-anchor', 'end').text(hourText);

      const sharedMonth = startDate.slice(0, 7) === endDate.slice(0, 7);
      if (sharedMonth) {
        svg.append('text').attr('class', 'heatmap-month-context').attr('x', left - 5).attr('y', top - 7)
          .attr('text-anchor', 'end').text(Number(startDate.slice(5, 7)) + '月');
      }
      const labelStride = Math.max(1, Math.ceil(dates.length / (sharedMonth ? 14 : 8)));
      const labels = dates.map((date, column) => ({date, column}))
        .filter(item => item.column % labelStride === 0);
      svg.selectAll('.heatmap-date').data(labels).join('text').attr('class', 'heatmap-date')
        .attr('x', item => dayX(item.column)).attr('y', top - 7).attr('text-anchor', 'middle')
        .text(({date}) => sharedMonth ? date.slice(8) : Number(date.slice(5, 7)) + '/' + Number(date.slice(8)));

      const data = dates.flatMap((date, column) => hours.map(hour =>
        ({date, column, hour, value: readings.get(date)?.get(hour)})));
      const reading = value => value === undefined ? '缺测' : valueText(value) + ' μg/m³';
      const tiles = svg.selectAll('.heatmap-cell').data(data).join('rect').attr('class', 'heatmap-cell')
        .attr('data-date', item => item.date).attr('data-hour', item => item.hour)
        .attr('x', item => dayX(item.column) - tileSize / 2).attr('y', item => hourY(item.hour) - tileSize / 2)
        .attr('width', tileSize).attr('height', tileSize).attr('rx', .6)
        .attr('fill', item => item.value === undefined ? missingColor : color(item.value))
        .attr('role', 'img').attr('tabindex', (_, index) => index === 0 ? 0 : -1)
        .attr('aria-label', item => item.date + ' ' + hourText(item.hour) + ':00，' + subject + ' ' + reading(item.value));

      function show(item, pointer) {
        readout.show(item.date + ' ' + hourText(item.hour) + ':00', [{label: subject, value: reading(item.value)}],
          dayX(item.column), hourY(item.hour), false, pointer);
      }

      tiles.on('pointerenter pointermove', (event, item) => {
        if (event.pointerType !== 'touch') show(item, d3.pointer(event, svg.node()));
      }).on('focus', (_, item) => show(item)).on('pointerleave pointercancel blur', readout.hide)
        .on('keydown', (event, item) => {
          const direction = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
          if (!direction) return;
          event.preventDefault();
          const [dx, dy] = direction;
          const next = tiles.filter(other => other.column === item.column + dx && other.hour === item.hour + dy);
          if (next.empty()) return;
          tiles.attr('tabindex', -1);
          next.attr('tabindex', 0).node().focus({preventScroll: true});
        });

      if (redraw) root.pm25Motion.fade(svg.node());
    });
    return () => {
      unsubscribe();
      readout.remove();
      panel.selectAll('*').remove();
    };
  }

  root.mountPm25Heatmap = mountHeatmap;
  root.pm25HeatmapData = {cleanHourly};
})(window);
