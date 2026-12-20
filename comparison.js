(function (root) {
  'use strict';

  const parseDate = d3.utcParse('%Y-%m-%d');
  const dateKey = d3.utcFormat('%Y-%m-%d');
  const valueText = d3.format('.1f');
  const colors = ['#2563a5', '#238154'];
  const validDaily = row => Number.isInteger(row.validHours) && row.validHours >= 20 && row.validHours <= 24
    && Number.isFinite(row.pm25) && row.pm25 >= 0;

  function compareDistricts(daily, firstId, secondId, state) {
    const valid = new Map();
    for (const row of daily) {
      if (row.date < state.startDate || row.date > state.endDate
          || ![firstId, secondId].includes(row.districtId) || !validDaily(row)) continue;
      valid.set(row.date + '|' + row.districtId, row.pm25);
    }
    const dates = d3.utcDay.range(parseDate(state.startDate), d3.utcDay.offset(parseDate(state.endDate), 1));
    return dates.map(date => {
      const day = dateKey(date);
      const first = valid.get(day + '|' + firstId) ?? null;
      const second = valid.get(day + '|' + secondId) ?? null;
      return {date: day, first, second, delta: first === null || second === null ? null : first - second};
    });
  }

  function labelDates(svg, data, points, x, y, bounds) {
    const widest = d3.greatest(data, point => Math.abs(point.delta));
    const dates = [...new Set([data[0], data.at(-1), ...(widest?.delta ? [widest] : [])])];
    const occupied = points.map(({x, y, radius}) => [x - radius - 1, y - radius - 1, x + radius + 1, y + radius + 1]);
    const {left, right, top, bottom} = bounds;
    const width = 30;
    const height = 13;

    for (const point of dates) {
      const px = x(point.first);
      const py = y(point.second);
      const gap = points.find(marker => marker.x === px && marker.y === py).radius + 3;
      const candidates = [[px + gap, py - height - 2], [px - width - gap, py - height - 2],
        [px + gap, py + 2], [px - width - gap, py + 2]];
      const position = candidates.find(([a, b]) => a >= left && a + width <= right && b >= top && b + height <= bottom
        && occupied.every(([l, t, r, b2]) => a + width <= l || a >= r || b + height <= t || b >= b2));
      if (!position) continue;
      const [a, b] = position;
      occupied.push([a, b, a + width, b + height]);
      svg.append('text').attr('class', 'comparison-date-label').attr('x', a).attr('y', b + 10)
        .attr('aria-hidden', 'true').text(point.date.slice(5));
    }
  }

  function drawDirectionArrows(svg, series, points, x, y) {
    const segments = d3.pairs(series).filter(([from, to]) => from.delta !== null && to.delta !== null)
      .map(([from, to]) => {
        const startX = x(from.first), startY = y(from.second);
        const dx = x(to.first) - startX, dy = y(to.second) - startY;
        return {from, to, startX, startY, dx, dy, length: Math.hypot(dx, dy)};
      });
    const arrows = [];
    for (const segment of d3.sort(segments.filter(segment => segment.length >= 50), segment => -segment.length)) {
      const {startX, startY, dx, dy} = segment;
      const position = [.55, .67, .42].map(part => ({x: startX + dx * part, y: startY + dy * part}))
        .find(tip => points.every(point => Math.hypot(tip.x - point.x, tip.y - point.y) >= point.radius + 7)
          && arrows.every(arrow => Math.hypot(tip.x - arrow.x, tip.y - arrow.y) >= 20));
      if (position) arrows.push({...segment, ...position, angle: Math.atan2(dy, dx) * 180 / Math.PI});
      if (arrows.length === 4) break;
    }
    svg.selectAll('.comparison-direction-arrow').data(arrows).join('path')
      .attr('class', 'comparison-direction-arrow').attr('aria-hidden', 'true')
      .attr('d', 'M-5,-3.5L2,0L-5,3.5Z')
      .attr('transform', arrow => 'translate(' + arrow.x + ',' + arrow.y + ') rotate(' + arrow.angle + ')');
  }

  function mountComparison(container, {filters, districts, daily, pairSelection, controlsContainer, wind = {}}) {
    const panel = d3.select(container).classed('pm25-comparison', true);
    const names = new Map(districts.map(district => [district.id, district.name]));
    const controls = controlsContainer ? d3.select(controlsContainer) : panel.append('div').attr('class', 'comparison-controls');
    function districtSelect(slot, color) {
      const field = controls.append('label').style('--district-color', color);
      field.append('span').attr('class', 'comparison-district-key').attr('aria-hidden', 'true').text(slot);
      const select = field.append('select').attr('aria-label', '区 ' + slot).node();
      for (const district of districts) select.add(new Option(district.name, district.id));
      return select;
    }
    const firstSelect = districtSelect('A', colors[0]);
    const secondSelect = districtSelect('B', colors[1]);
    const [initialFirst, initialSecond] = pairSelection?.get() ?? [districts[0].id, districts.at(-1).id];
    firstSelect.value = initialFirst;
    secondSelect.value = initialSecond;
    const swap = controls.append('button').attr('class', 'comparison-swap').attr('type', 'button')
      .attr('aria-label', '交换两个区').text('交换区');

    const chart = panel.append('div').attr('class', 'comparison-chart');
    const svg = chart.append('svg').attr('viewBox', '0 0 400 364').attr('role', 'group');
    const readout = root.pm25AnalysisData.createChartReadout(chart.node(), svg.node(), 'comparison-tooltip');
    const empty = panel.append('p').attr('class', 'comparison-empty');
    const maximum = d3.max(daily.filter(validDaily), row => row.pm25) ?? 0;
    const tickStep = 25;
    const upperBound = Math.max(tickStep, Math.ceil(maximum / tickStep) * tickStep);
    const concentration = d3.scaleLinear().domain([0, upperBound]);
    const ticks = d3.range(0, upperBound + tickStep, tickStep);
    const left = 70, right = 340, top = 44, bottom = 314;
    const x = concentration.copy().range([left, right]);
    const y = concentration.copy().range([bottom, top]);
    const reading = value => valueText(value) + ' μg/m³';
    const windFor = date => Number.isFinite(wind[date]) && wind[date] >= 0 ? wind[date] : null;
    const windMaximum = Math.ceil(d3.max(Object.keys(wind), windFor) ?? 0);
    const windRadius = d3.scaleSqrt().domain([0, Math.max(1, windMaximum)]).range([0, 9]);
    const windTicks = d3.ticks(0, windMaximum, 5).filter((_, index) => index % 2 === 1);
    const windText = value => value === null ? '缺测' : valueText(value) + ' m/s';

    function render(state) {
      const firstId = firstSelect.value;
      const secondId = secondSelect.value;
      const firstName = names.get(firstId);
      const secondName = names.get(secondId);
      for (const option of firstSelect.options) option.disabled = option.value === secondId;
      for (const option of secondSelect.options) option.disabled = option.value === firstId;
      const series = compareDistricts(daily, firstId, secondId, state);
      const valid = series.filter(row => row.delta !== null);
      const redraw = svg.node().childElementCount > 0;
      readout.hide();
      svg.selectAll('*').remove();
      svg.attr('aria-label', firstName + '与' + secondName + '的PM2.5日均浓度对比，日期按顺序连线，圆点面积表示日平均风速');
      empty.attr('hidden', valid.length ? true : null).text('所选日期无共同有效日均值');

      if (windTicks.length) {
        const key = svg.append('g').attr('class', 'comparison-wind-key').attr('transform', 'translate(' + left + ',17)')
          .attr('aria-hidden', 'true');
        key.append('text').attr('y', 4).text('平均风速/m/s');
        const entries = key.selectAll('g').data(windTicks).join('g')
          .attr('transform', (_, index) => 'translate(' + (100 + 38 * index) + ',0)');
        entries.append('circle').attr('class', 'comparison-point').attr('r', windRadius);
        entries.append('text').attr('x', value => windRadius(value) + 4).attr('y', 4).text(value => value);
      }

      svg.append('g').attr('class', 'comparison-grid').attr('transform', 'translate(' + left + ',0)')
        .call(d3.axisLeft(y).tickValues(ticks).tickSize(left - right).tickFormat(''));
      svg.append('g').attr('class', 'comparison-grid').attr('transform', 'translate(0,' + bottom + ')')
        .call(d3.axisBottom(x).tickValues(ticks).tickSize(top - bottom).tickFormat(''));
      svg.append('g').attr('class', 'comparison-axis').attr('transform', 'translate(' + left + ',0)')
        .call(d3.axisLeft(y).tickValues(ticks).tickSizeOuter(0));
      svg.append('g').attr('class', 'comparison-axis').attr('transform', 'translate(0,' + bottom + ')')
        .call(d3.axisBottom(x).tickValues(ticks).tickSizeOuter(0));
      svg.append('line').attr('class', 'comparison-equality').attr('x1', left).attr('y1', bottom)
        .attr('x2', right).attr('y2', top);

      svg.append('text').attr('class', 'comparison-axis-name').attr('x', (left + right) / 2).attr('y', bottom + 34)
        .attr('text-anchor', 'middle').text(firstName + '/μg/m³');
      svg.append('text').attr('class', 'comparison-axis-name')
        .attr('transform', 'translate(25,' + (top + bottom) / 2 + ') rotate(-90)')
        .attr('text-anchor', 'middle').text(secondName + '/μg/m³');
      if (!valid.length) return;

      const line = d3.line().defined(point => point.delta !== null).x(point => x(point.first)).y(point => y(point.second));
      svg.append('path').datum(series).attr('class', 'comparison-trajectory').attr('d', line);
      const points = d3.groups(valid, row => row.first + '|' + row.second).map(([, rows]) => {
        const bubbles = rows.map(row => {
          const speed = windFor(row.date);
          return {speed, radius: speed === null || speed === 0 ? 3.5 : windRadius(speed)};
        }).sort((a, b) => b.radius - a.radius);
        return {rows, bubbles, radius: bubbles[0].radius, x: x(rows[0].first), y: y(rows[0].second)};
      });
      drawDirectionArrows(svg, series, points, x, y);
      const nearest = d3.Delaunay.from(points, point => point.x, point => point.y);
      const markers = svg.selectAll('.comparison-marker').data(points).join('g').attr('class', 'comparison-marker')
        .attr('transform', point => 'translate(' + point.x + ',' + point.y + ')')
        .attr('role', 'img').attr('tabindex', 0)
        .attr('aria-label', point => point.rows.map(row => row.date).join('、') + '，'
          + firstName + ' ' + reading(point.rows[0].first) + '，' + secondName + ' ' + reading(point.rows[0].second)
          + '，平均风速 ' + point.rows.map(row => windText(windFor(row.date))).join('、'));
      markers.selectAll('circle').data(point => point.bubbles).join('circle').attr('class', 'comparison-point')
        .classed('is-hollow', bubble => bubble.speed === null || bubble.speed === 0)
        .attr('r', bubble => bubble.radius);
      labelDates(svg, valid, points, x, y, {left, right, top, bottom});

      function show(point, pointer) {
        const {first, second, delta} = point.rows[0];
        markers.classed('is-previewed', item => item === point);
        readout.show(point.rows.map(row => row.date).join('、'), [
          {label: firstName, value: reading(first)},
          {label: secondName, value: reading(second)},
          {label: delta === 0 ? '差值' : (delta > 0 ? firstName : secondName) + '高', value: reading(Math.abs(delta))},
          ...point.rows.map(row => ({label: (point.rows.length > 1 ? row.date.slice(5) + ' ' : '') + '平均风速',
            value: windText(windFor(row.date))})),
        ], point.x, point.y, false, pointer);
      }
      function hide() {
        markers.classed('is-previewed', false);
        readout.hide();
      }
      markers.on('focus', (_, point) => show(point)).on('blur', hide);
      svg.append('rect').attr('class', 'comparison-inspect').attr('x', left - 6).attr('y', top - 6)
        .attr('width', right - left + 12).attr('height', bottom - top + 12).attr('fill', 'transparent')
        .on('pointerenter pointermove', event => {
          if (event.pointerType === 'touch') return;
          const [px, py] = d3.pointer(event, svg.node());
          const point = points[nearest.find(px, py)];
          if (Math.hypot(point.x - px, point.y - py) <= Math.max(12, point.radius + 3)) show(point, [px, py]);
          else hide();
        }).on('pointerleave pointercancel', hide);
      if (redraw) root.pm25Motion.fade(svg.node());
    }

    function updatePair() {
      pairSelection?.set(firstSelect.value, secondSelect.value);
      render(filters.getState());
    }
    d3.select(firstSelect).on('change', updatePair);
    d3.select(secondSelect).on('change', updatePair);
    swap.on('click', () => {
      const first = firstSelect.value;
      firstSelect.value = secondSelect.value;
      secondSelect.value = first;
      updatePair();
    });

    const unsubscribePair = pairSelection?.subscribe('comparison', ([first, second]) => {
      if (first === firstSelect.value && second === secondSelect.value) return;
      firstSelect.value = first;
      secondSelect.value = second;
      render(filters.getState());
    });
    let dateRange;
    const unsubscribeFilters = filters.subscribe(state => {
      const nextRange = state.startDate + '|' + state.endDate;
      if (nextRange === dateRange) return;
      dateRange = nextRange;
      render(state);
    });
    return () => {
      unsubscribePair?.();
      unsubscribeFilters();
      readout.remove();
    };
  }

  root.mountPm25Comparison = mountComparison;
})(window);
