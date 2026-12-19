(function (root) {
  'use strict';

  const parseDate = d3.utcParse('%Y-%m-%d');
  const dateKey = d3.utcFormat('%Y-%m-%d');
  const valueText = d3.format('.1f');
  const colors = ['#2563a5', '#238154'];
  const hourMs = 3600000;
  const halfDay = hourMs * 12;

  function compareDistricts(daily, firstId, secondId, state) {
    const valid = new Map();
    for (const row of daily) {
      if (row.date < state.startDate || row.date > state.endDate
          || ![firstId, secondId].includes(row.districtId)
          || !Number.isInteger(row.validHours) || row.validHours < 20 || row.validHours > 24
          || !Number.isFinite(row.pm25) || row.pm25 < 0) continue;
      valid.set(`${row.date}|${row.districtId}`, row.pm25);
    }
    const dates = d3.utcDay.range(parseDate(state.startDate), d3.utcDay.offset(parseDate(state.endDate), 1));
    const series = dates.map(date => {
      const day = dateKey(date);
      const first = valid.get(`${day}|${firstId}`) ?? null;
      const second = valid.get(`${day}|${secondId}`) ?? null;
      return {date: day, first, second, delta: first === null || second === null ? null : first - second};
    });
    const common = series.filter(row => row.delta !== null);
    const firstMean = d3.mean(common, row => row.first) ?? null;
    const secondMean = d3.mean(common, row => row.second) ?? null;
    return {series, commonDays: common.length, firstMean, secondMean,
      difference: firstMean === null ? null : firstMean - secondMean};
  }

  function comparisonBands(series) {
    const bands = [];
    let current;
    function append(higher, from, to) {
      if (current?.higher !== higher) {
        current = {higher, points: [from]};
        bands.push(current);
      }
      current.points.push(to);
    }
    for (let i = 1; i < series.length; i++) {
      const from = series[i - 1];
      const to = series[i];
      if (from.delta === null || to.delta === null || (from.delta === 0 && to.delta === 0)) {
        current = undefined;
        continue;
      }
      if (from.delta * to.delta < 0) {
        const fraction = from.delta / (from.delta - to.delta);
        const time = from.time + (to.time - from.time) * fraction;
        const value = from.first + (to.first - from.first) * fraction;
        const crossing = {time, first: value, second: value};
        append(from.delta > 0 ? 'first' : 'second', from, crossing);
        append(to.delta > 0 ? 'first' : 'second', crossing, to);
      } else {
        append((from.delta || to.delta) > 0 ? 'first' : 'second', from, to);
      }
    }
    return bands;
  }

  function mountComparison(container, {filters, districts, daily, pairSelection, chartWidth = 920, chartHeight = 500,
    hourlyAnalysis, onPreviewDate, onSelectDate, chartSelections, controlsContainer}) {
    const panel = d3.select(container).classed('pm25-comparison', true);
    const names = new Map(districts.map(district => [district.id, district.name]));
    const controls = controlsContainer ? d3.select(controlsContainer) : panel.append('div').attr('class', 'comparison-controls');
    function districtSelect(slot, color) {
      const field = controls.append('label').style('--district-color', color);
      field.append('span').attr('class', 'comparison-district-key')
        .attr('aria-hidden', 'true').text(slot);
      const select = field.append('select').attr('aria-label', '区 ' + slot).node();
      for (const district of districts) select.add(new Option(district.name, district.id));
      return select;
    }
    const firstSelect = districtSelect('A', colors[0]);
    const secondSelect = districtSelect('B', colors[1]);
    const [initialFirst, initialSecond] = pairSelection?.get() ?? [districts[0].id, districts.at(-1).id];
    firstSelect.value = initialFirst;
    secondSelect.value = initialSecond;
    const legend = controls.append('div').attr('class', 'comparison-legend');
    const bandKey = legend.append('span');
    bandKey.append('i').attr('class', 'comparison-range-key').attr('aria-hidden', 'true');
    bandKey.append('b').text('差值带');
    const caption = panel.append('div').attr('class', 'comparison-caption');
    caption.append('span').text('浓度/μg/m³');
    const referenceKey = caption.append('span').attr('class', 'comparison-reference-legend').attr('hidden', true);
    referenceKey.append('i').attr('aria-hidden', 'true');
    referenceKey.append('b').text('当日均值');
    const actions = caption.append('div').attr('class', 'comparison-actions');
    const swap = actions.append('button').attr('type', 'button').attr('aria-label', '交换两个区').text('交换区');
    const backButton = actions.append('button').attr('type', 'button').attr('hidden', true).text('返回总览');
    const chart = panel.append('div').attr('class', 'comparison-chart');
    const svg = chart.append('svg').attr('viewBox', `0 0 ${chartWidth} ${chartHeight}`).attr('role', 'group');
    const readout = root.pm25AnalysisData.createChartReadout(chart.node(), svg.node(), 'comparison-tooltip',
      {pinBesideChart: true});
    const empty = panel.append('p').attr('class', 'comparison-empty');
    let focusedDate = null;
    let previewDate = null;
    let previewHour;
    let resetSelection = () => {};

    function preview(date, hour) {
      if (previewDate === date && previewHour === hour) return;
      previewDate = date;
      previewHour = hour;
      onPreviewDate?.(date, hour);
    }

    function distinct() {
      if (firstSelect.value === secondSelect.value) {
        secondSelect.value = districts.find(district => district.id !== firstSelect.value)?.id || firstSelect.value;
      }
    }


    function render(state) {
      resetSelection(true);
      if (focusedDate < state.startDate || focusedDate > state.endDate) focusedDate = null;
      distinct();
      const firstId = firstSelect.value;
      const secondId = secondSelect.value;
      pairSelection?.set(firstId, secondId);
      const data = compareDistricts(daily, firstId, secondId, state);
      const firstName = names.get(firstId);
      const secondName = names.get(secondId);
      const series = data.series.map(row => ({...row, time: +parseDate(row.date) + halfDay}));
      const hourly = hourlyAnalysis?.pairGrid(firstId, secondId, series.map(row => row.date))
        .map(row => ({...row, time: +parseDate(row.date) + row.hour * hourMs})) ?? [];
      const hasHours = hourly.some(row => row.first !== null || row.second !== null);
      if (!hasHours) focusedDate = null;
      const hoursByDate = d3.group(hourly, row => row.date);
      const maximum = d3.max([...series, ...hourly], row => Math.max(row.first ?? 0, row.second ?? 0)) ?? 0;
      empty.attr('hidden', data.commonDays || hasHours ? true : null).text('所选日期无共同有效数据。');

      const left = 46, right = chartWidth - 18, top = 24, bottom = chartHeight - 30;
      const y = d3.scaleLinear().domain([0, Math.max(10, maximum)]).nice(5).range([bottom, top]);
      const keys = ['first', 'second'];
      const dayLabel = d3.utcFormat('%m-%d');
      const nearestTime = d3.bisector(row => row.time).center;
      const hourLabel = row => String(row.hour).padStart(2, '0') + ':00';
      const reading = value => value === null ? '缺测' : valueText(value) + ' μg/m³';
      const difference = row => row.delta === null ? '—' : (row.delta > 0 ? '+' : '') + reading(row.delta);
      let pinned = null;
      let selected = false;

      function select(row) {
        selected = !!row;
        onSelectDate?.(row?.date ?? null, row?.hour);
      }

      function draw({keyboard = false, returnDay = null} = {}) {
        const redraw = svg.node().childElementCount > 0;
        preview(null);
        readout.hide();
        svg.selectAll('*').remove();
        svg.on('.inspect', null);

        const focus = series.find(row => row.date === focusedDate);
        const detail = !!focus;
        const visibleHours = detail ? hoursByDate.get(focus.date) : hourly;
        const highestGap = detail ? d3.greatest(visibleHours.filter(row => row.delta !== null), row => Math.abs(row.delta)) : null;
        bandKey.attr('title', (hasHours ? '小时' : '日均') + '差值带，颜色对应浓度较高的区');
        referenceKey.attr('hidden', detail ? null : true);
        backButton.attr('hidden', detail ? null : true).on('click', event => closeDay(event.detail === 0));
        svg.attr('aria-label', detail ? focus.date + '两区逐小时浓度与差值' : '两区日均浓度与小时差值带');

        if (!hasHours && !series.some(row => row.first !== null || row.second !== null)) return;
        const start = detail ? focus.time - halfDay : series[0].time - halfDay;
        const end = detail ? visibleHours.at(-1).time : series.at(-1).time + halfDay;
        const hourPadding = detail ? hourMs / 2 : 0;
        const x = d3.scaleUtc().domain([start - hourPadding, end + hourPadding]).range([left, right]);
        if (detail) {
          const context = svg.append('text').attr('class', 'comparison-hour-summary').attr('x', right)
            .attr('y', top - 12).attr('text-anchor', 'end').text(dayLabel(focus.time) + ' 小时浓度');
          if (highestGap && highestGap.delta !== 0) context.append('tspan').text('　最大差距 ' + reading(Math.abs(highestGap.delta)));
        }
        svg.append('g').attr('class', 'comparison-grid').attr('transform', 'translate(' + left + ',0)')
          .call(d3.axisLeft(y).ticks(5).tickSize(left - right).tickSizeOuter(0));
        const axis = d3.axisBottom(x).tickSizeOuter(0);
        if (detail) {
          axis.tickValues([0, 6, 12, 18, 23].map(hour => new Date(start + hour * hourMs))).tickFormat(d3.utcFormat('%H:%M'));
        } else {
          const stride = Math.ceil(series.length / 10);
          axis.tickValues(series.filter((_, index) => index % stride === 0).map(row => new Date(row.time)))
            .tickFormat(series.length > 150 ? d3.utcFormat('%Y-%m') : dayLabel);
        }
        const axisLayer = svg.append('g').attr('class', 'comparison-axis')
          .attr('transform', 'translate(0,' + bottom + ')').call(axis);
        const ticks = axisLayer.selectAll('.tick');

        const area = d3.area().x(row => x(row.time)).y0(row => y(row.first)).y1(row => y(row.second));
        svg.append('g').attr('aria-hidden', 'true').selectAll('path')
          .data(comparisonBands(hasHours ? visibleHours : series)).join('path')
          .attr('class', band => 'comparison-range is-' + band.higher).attr('d', band => area(band.points));

        const paths = svg.append('g').attr('aria-hidden', 'true');
        function drawLines(rows, className) {
          for (const [index, key] of keys.entries()) {
            const line = d3.line().defined(row => row[key] !== null).x(row => x(row.time)).y(row => y(row[key]));
            paths.append('path').datum(rows).attr('class', className).attr('stroke', colors[index]).attr('d', line);
          }
        }
        if (hasHours) drawLines(visibleHours, 'comparison-hour-line' + (detail ? ' is-detail' : ''));
        if (detail) {
          paths.selectAll('line').data(keys.filter(key => focus[key] !== null)).join('line').attr('class', 'comparison-reference')
            .attr('stroke', key => colors[keys.indexOf(key)]).attr('x1', left).attr('x2', right)
            .attr('y1', key => y(focus[key])).attr('y2', key => y(focus[key]));
        } else {
          drawLines(series, 'comparison-line');
        }

        const guide = svg.append('line').attr('class', 'comparison-guide').attr('aria-hidden', 'true')
          .attr('y1', top).attr('y2', bottom).attr('visibility', 'hidden');
        const dots = svg.append('g').attr('class', 'comparison-hover-points').attr('aria-hidden', 'true');
        if (highestGap && highestGap.delta !== 0) {
          svg.append('circle').attr('class', 'comparison-peak').attr('r', 5.4)
            .attr('cx', x(highestGap.time)).attr('cy', y((highestGap.first + highestGap.second) / 2))
            .attr('fill', colors[highestGap.delta > 0 ? 0 : 1]);
        }

        function show(row, pointer, fixed = false) {
          const position = x(row.time);
          guide.attr('x1', position).attr('x2', position).attr('visibility', 'visible');
          dots.selectAll('circle').data(keys.filter(key => row[key] !== null)).join('circle')
            .attr('cx', position).attr('cy', key => y(row[key])).attr('r', fixed ? 5.5 : 4.4)
            .attr('fill', key => colors[keys.indexOf(key)]);
          const anchorY = y(d3.mean([row.first, row.second]) ?? y.invert(top));
          const time = row.date + (row.hour === undefined ? ' 日均' : ' ' + hourLabel(row));
          readout.show(time, [
            {label: firstName, value: reading(row.first), bold: fixed && row.delta > 0},
            {label: secondName, value: reading(row.second), bold: fixed && row.delta < 0},
            {value: difference(row)},
          ], position, anchorY, fixed, pointer);
        }

        function inspect(row, pointer) {
          if (!row) return;
          preview(row.date, row.hour);
          show(row, pointer, row === pinned);
        }

        function clearHover() {
          preview(null);
          if (pinned) {
            show(pinned, undefined, true);
            return;
          }
          guide.attr('visibility', 'hidden');
          dots.selectAll('*').remove();
          readout.hide();
        }

        function openDay(row, keyboard) {
          if (!hasHours) {
            pinned = pinned === row ? null : row;
            select(pinned);
            clearHover();
            return;
          }
          pinned = null;
          focusedDate = row.date;
          select(row);
          draw({keyboard});
        }

        function closeDay(keyboard) {
          const returnDay = focusedDate;
          focusedDate = null;
          pinned = null;
          select(null);
          draw({keyboard, returnDay});
        }

        function activate(event, action) {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          action();
        }

        const interaction = svg.append('g');
        let hourTargets;
        resetSelection = notify => {
          if (notify && selected) select(null);
          selected = false;
          pinned = null;
          hourTargets?.attr('aria-pressed', false);
          clearHover();
        };
        if (detail) {
          hourTargets = interaction.selectAll('rect').data(visibleHours).join('rect')
            .attr('class', 'comparison-surface comparison-hour-target').attr('role', 'button').attr('fill', 'transparent')
            .attr('x', row => Math.max(left, x(row.time - hourMs / 2))).attr('y', top)
            .attr('width', row => Math.min(right, x(row.time + hourMs / 2)) - Math.max(left, x(row.time - hourMs / 2)))
            .attr('height', bottom - top).attr('data-hour', row => row.hour).attr('aria-pressed', false)
            .attr('aria-label', row => hourLabel(row) + '，' + firstName + ' ' + reading(row.first) + '，' + secondName
              + ' ' + reading(row.second) + '，差值 ' + difference(row))
            .attr('tabindex', (_, index) => index === (highestGap?.hour ?? 0) ? 0 : -1);

          function pin(row) {
            pinned = pinned === row ? null : row;
            select(pinned ?? focus);
            hourTargets.attr('aria-pressed', item => item === pinned);
            clearHover();
            if (pinned) root.pm25Motion.fade(dots.node(), 140);
          }

          hourTargets.on('pointermove', (event, row) => inspect(row, d3.pointer(event, svg.node())))
            .on('focus', (_, row) => inspect(row)).on('blur', clearHover)
            .on('click', (_, row) => pin(row))
            .on('keydown', (event, row) => {
              activate(event, () => pin(row));
              const nextHour = {ArrowLeft: row.hour - 1, ArrowRight: row.hour + 1, Home: 0, End: 23}[event.key];
              if (nextHour === undefined || nextHour < 0 || nextHour > 23) return;
              event.preventDefault();
              hourTargets.attr('tabindex', item => item.hour === nextHour ? 0 : -1)
                .filter(item => item.hour === nextHour).node().focus({preventScroll: true});
            });
          svg.on('keydown.inspect', event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            closeDay(true);
          });
          if (keyboard) hourTargets.filter(row => row.hour === (highestGap?.hour ?? 0)).node()?.focus({preventScroll: true});
        } else {
          function rowAt(pointer, rows) {
            return rows[nearestTime(rows, +x.invert(pointer))];
          }

          interaction.append('rect').attr('class', 'comparison-surface').attr('x', left).attr('y', top)
            .attr('width', right - left).attr('height', bottom - top).attr('fill', 'transparent')
            .on('pointermove', event => {
              const pointer = d3.pointer(event, svg.node());
              inspect(rowAt(pointer[0], hasHours ? hourly : series), pointer);
            }).on('click', event => openDay(rowAt(d3.pointer(event, svg.node())[0], series), false));

          const positions = d3.index(series, row => row.time);
          const actions = ticks.datum(time => positions.get(+time)).attr('class', 'tick comparison-day-tick')
            .attr('tabindex', 0).attr('role', 'button')
            .attr('aria-label', row => hasHours ? '查看' + row.date + '逐小时对比' : row.date + '日均对比');
          actions.insert('rect', ':first-child').attr('x', -18).attr('width', 36).attr('height', 24).attr('fill', 'transparent');
          const dayPoints = interaction.selectAll('g').data(keys).join('g').each(function (key, index) {
            d3.select(this).selectAll('circle').data(series.filter(row => row[key] !== null)).join('circle')
              .attr('class', 'comparison-point').attr('fill', colors[index]).attr('cx', row => x(row.time))
              .attr('cy', row => y(row[key])).attr('r', 3.6).attr('aria-hidden', 'true');
          }).selectAll('circle');
          for (const target of [actions, dayPoints]) {
            target.on('pointermove', (event, row) => inspect(row, d3.pointer(event, svg.node())))
              .on('click', (_, row) => openDay(row, false));
          }
          actions.on('focus', (_, row) => inspect(row)).on('blur', clearHover)
            .on('keydown', (event, row) => activate(event, () => openDay(row, true)));
          if (keyboard && returnDay) actions.filter(row => row.date === returnDay).node()?.focus({preventScroll: true});
        }
        svg.on('pointermove.inspect', event => {
          if (!interaction.node().contains(event.target) && !event.target.closest('.comparison-day-tick')) clearHover();
        }).on('pointerleave.inspect pointercancel.inspect', clearHover);
        if (redraw) root.pm25Motion.fade(svg.node());
      }

      draw();
    }

    firstSelect.addEventListener('change', () => render(filters.getState()));
    secondSelect.addEventListener('change', () => {
      if (pairSelection && firstSelect.value === secondSelect.value) firstSelect.value = pairSelection.get()[1];
      render(filters.getState());
    });
    swap.on('click', () => {
      const first = firstSelect.value;
      firstSelect.value = secondSelect.value;
      secondSelect.value = first;
      render(filters.getState());
    });
    let dateRange;
    const unsubscribePair = pairSelection?.subscribe('comparison', ([first, second]) => {
      if (first === firstSelect.value && second === secondSelect.value) return;
      firstSelect.value = first;
      secondSelect.value = second;
      render(filters.getState());
    });
    const unsubscribeFilters = filters.subscribe(state => {
      const nextRange = state.startDate + '|' + state.endDate;
      if (nextRange === dateRange) return;
      dateRange = nextRange;
      render(state);
    });
    chartSelections?.on('select.comparison', source => {
      if (source !== 'comparison') resetSelection(false);
    });
    return () => {
      resetSelection(true);
      unsubscribePair?.();
      unsubscribeFilters();
      chartSelections?.on('select.comparison', null);
      readout.remove();
    };
  }

  root.pm25ComparisonData = {compareDistricts, comparisonBands};
  root.mountPm25Comparison = mountComparison;
})(window);
