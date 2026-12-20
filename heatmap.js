(function (root) {
  'use strict';

  const valueText = d3.format('.1f');
  const dateText = d3.utcFormat('%Y-%m-%d');
  const parseDate = d3.utcParse('%Y-%m-%d');
  const missingColor = '#d5d9dd';
  const color = d3.scaleSequential(t => d3.interpolateBlues(.13 + .78 * t)).domain([0, 150]).clamp(true);
  const hours = d3.range(24);
  const hourText = hour => String(hour).padStart(2, '0');

  function concaveStarPath(size, amount) {
    const middle = size / 2;
    const circleHandle = 4 / 3 * (Math.SQRT2 - 1);
    const reach = middle * d3.interpolateNumber(circleHandle, .12)(amount);
    const inset = middle * .62 * amount;
    const path = d3.pathRound(3);
    path.moveTo(middle, 0);
    path.bezierCurveTo(middle + reach, inset, size - inset, middle - reach, size, middle);
    path.bezierCurveTo(size - inset, middle + reach, middle + reach, size - inset, middle, size);
    path.bezierCurveTo(middle - reach, size - inset, inset, middle + reach, 0, middle);
    path.bezierCurveTo(inset, middle - reach, middle - reach, inset, middle, 0);
    path.closePath();
    return path.toString();
  }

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

  function mountHeatmap(container, {filters, districts, hourly, wind = {}}) {
    const rows = cleanHourly(hourly, districts.map(district => district.id));
    const names = new Map(districts.map(district => [district.id, district.name]));
    const winds = Object.values(wind).flat().filter(value => Number.isFinite(value) && value >= 0);
    const windLimit = Math.max(2, Math.ceil((d3.max(winds) ?? 0) / 2) * 2);
    const circleWind = windLimit / 2;
    const windRoundness = d3.scaleSqrt().domain([0, circleWind]).range([0, .5]).clamp(true);
    const windIndent = d3.scaleLinear().domain([circleWind, windLimit]).clamp(true);
    const windSize = d3.scaleLinear().domain([0, circleWind]).range([1, 1.03]).clamp(true);
    const windText = speed => Number.isFinite(speed) && speed >= 0 ? valueText(speed) + ' m/s' : '缺测';

    function cellPath(size, speed) {
      if (speed > circleWind) return concaveStarPath(size, windIndent(speed));
      const radius = Number.isFinite(speed) && speed >= 0 ? size * windRoundness(speed) : .6;
      const path = d3.pathRound(3);
      path.moveTo(radius, 0);
      path.arcTo(size, 0, size, size, radius);
      path.arcTo(size, size, 0, size, radius);
      path.arcTo(0, size, 0, 0, radius);
      path.arcTo(0, 0, size, 0, radius);
      path.closePath();
      return path.toString();
    }

    function drawCellShapes(paths, baseSize, speedFor, padding = 0) {
      paths.each(function (item) {
        const speed = speedFor(item);
        const progress = speed > circleWind ? windIndent(speed) : 0;
        const growth = (progress + progress * progress) / 2;
        const normalSize = Number.isFinite(speed) && speed >= 0 ? windSize(speed) : 1;
        const size = baseSize * (normalSize + .07 * growth);
        const offset = padding + (baseSize - size) / 2;
        d3.select(this).attr('transform', 'translate(' + offset + ',' + offset + ')')
          .attr('d', cellPath(size, speed)).attr('stroke-width', 1 - .55 * growth);
      });
    }

    const panel = d3.select(container).classed('pm25-heatmap heatmap-vertical', true);
    const chart = panel.append('div').attr('class', 'heatmap-chart');
    const svg = chart.append('svg').attr('role', 'group').attr('aria-label', '日期与小时 PM2.5 热力图');
    const readout = root.pm25AnalysisData.createChartReadout(chart.node(), svg.node(), 'heatmap-tip');
    const legend = panel.append('div').attr('class', 'heatmap-legend').attr('aria-label', '浓度色标');
    legend.append('span').text('0');
    legend.append('i').style('background', 'linear-gradient(to right, ' + [0, 50, 100, 150].map(color).join(',') + ')');
    legend.append('span').text('≥150 μg/m³');
    if (winds.length) {
      const windLegend = panel.append('div').attr('class', 'heatmap-legend heatmap-wind-legend')
        .attr('aria-label', '格子形状表示风速');
      windLegend.append('span').text('风速/m/s');
      const examples = windLegend.selectAll('.heatmap-wind-entry').data([0, circleWind, windLimit])
        .join('span').attr('class', 'heatmap-wind-entry');
      examples.append('svg').attr('class', 'heatmap-wind-icon').attr('viewBox', '0 0 16 16')
        .attr('aria-hidden', 'true').append('path').call(drawCellShapes, 14, speed => speed, 1);
      examples.append('span').text(speed => speed);
    }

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
        .attr('aria-label', subject + '日期与小时 PM2.5 热力图，颜色表示浓度，格子形状表示风速');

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
        ({date, column, hour, value: readings.get(date)?.get(hour), speed: wind[date]?.[hour]})));
      const reading = value => value === undefined ? '缺测' : valueText(value) + ' μg/m³';
      const tiles = svg.selectAll('.heatmap-cell').data(data).join('g').attr('class', 'heatmap-cell')
        .attr('data-date', item => item.date).attr('data-hour', item => item.hour)
        .attr('transform', item => 'translate(' + (dayX(item.column) - tileSize / 2) + ','
          + (hourY(item.hour) - tileSize / 2) + ')')
        .attr('role', 'img').attr('tabindex', (_, index) => index === 0 ? 0 : -1)
        .attr('aria-label', item => item.date + ' ' + hourText(item.hour) + ':00，' + subject + ' ' + reading(item.value)
          + (winds.length ? '，风速 ' + windText(item.speed) : ''));
      tiles.append('rect').attr('width', tileSize).attr('height', tileSize)
        .attr('fill', 'transparent').attr('aria-hidden', 'true');
      tiles.append('path').attr('class', 'heatmap-cell-shape').attr('aria-hidden', 'true')
        .call(drawCellShapes, tileSize, item => item.speed)
        .attr('fill', item => item.value === undefined ? missingColor : color(item.value));

      function show(item, pointer) {
        const readings = [{label: subject, value: reading(item.value)}];
        if (winds.length) readings.push({label: '风速', value: windText(item.speed)});
        readout.show(item.date + ' ' + hourText(item.hour) + ':00', readings, dayX(item.column), hourY(item.hour), false, pointer);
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
