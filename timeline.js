(function (root) {
  'use strict';

  const parseDate = d3.utcParse('%Y-%m-%d');
  const dateKey = d3.utcFormat('%Y-%m-%d');
  const valueText = d3.format('.1f');
  const dayMs = 86400000;
  const southernDistrictOrder = ['120118', '120111', '120112', '120116'];

  function axisPositions(axis, extra) {
    const positions = axis.gaps.map(() => 0);
    for (const [index, gaps] of axis.gaps.entries()) {
      for (const {to, distance} of gaps) {
        positions[to] = Math.max(positions[to], positions[index] + distance);
      }
      if (extra?.from === index) {
        positions[extra.to] = Math.max(positions[extra.to], positions[index] + axis.tileSize);
      }
    }
    return positions;
  }

  function placeDistricts(districts, width, height) {
    const projection = d3.geoMercator().scale(1).translate([0, 0]);
    const projected = districts.map(district => ({id: district.id, point: projection(district.coordinates)}));
    const baodi = projected.find(district => district.id === '120115');
    const jizhou = projected.find(district => district.id === '120119');
    if (baodi && jizhou) jizhou.point[0] = baodi.point[0];
    const axes = [[width, 200, 344], [height, 124, 440]].map(([tileSize, span, budget], dimension) => {
      const ordered = d3.sort(projected, district => district.point[dimension]);
      const groups = dimension === 0
        ? d3.groups(ordered, district => district.point[0]).map(([, districts]) => districts)
        : ordered.map(district => [district]);
      const coordinates = groups.map(([district]) => district.point[dimension]);
      const ranks = new Map(groups.flatMap((districts, index) => districts.map(({id}) => [id, index])));
      const scale = d3.scaleLinear().domain(d3.extent(coordinates)).range([0, span]);
      const anchors = coordinates.map((point, index) =>
        .25 * scale(point) + .75 * span * index / Math.max(1, groups.length - 1));
      const gaps = anchors.map((anchor, index) => index + 1 === anchors.length ? []
        : [{to: index + 1, distance: anchors[index + 1] - anchor}]);
      return {ranks, gaps, tileSize, budget};
    });
    const horizontal = axes[0];
    const southernRanks = southernDistrictOrder.map(id => horizontal.ranks.get(id)).filter(Number.isInteger);
    for (const [from, to] of d3.pairs(southernRanks)) {
      horizontal.gaps[from].push({to, distance: width});
    }
    const pairs = districts.flatMap((first, index) => districts.slice(index + 1).map(second => axes.map(({ranks}) => {
      const a = ranks.get(first.id);
      const b = ranks.get(second.id);
      return {from: Math.min(a, b), to: Math.max(a, b)};
    })));
    const positions = axes.map(axis => axisPositions(axis));

    for (let pass = 0; pass < pairs.length; pass++) {
      const conflicts = pairs.map(pair => ({pair, clearance: d3.max(pair, ({from, to}, index) =>
        (positions[index][to] - positions[index][from]) / axes[index].tileSize)}));
      const conflict = d3.least(conflicts, item => item.clearance);
      if (conflict.clearance >= 1 - 1e-7) break;
      const alternatives = axes.map((axis, index) => {
        const range = conflict.pair[index];
        return range.from === range.to ? null : axisPositions(axis, range);
      });
      const costs = alternatives.map((alternative, index) => {
        if (!alternative) return Infinity;
        const previous = positions[index];
        const extentIncrease = alternative.at(-1) - previous.at(-1);
        const averageShift = d3.mean(alternative, (position, rank) => position - previous[rank]);
        return (extentIncrease + .35 * averageShift) / axes[index].budget;
      });
      const dimension = d3.leastIndex(costs);
      const axis = axes[dimension];
      const {from, to} = conflict.pair[dimension];
      axis.gaps[from].push({to, distance: axis.tileSize});
      positions[dimension] = alternatives[dimension];
    }

    return districts.map(district => ({...district,
      x: positions[0][axes[0].ranks.get(district.id)],
      y: positions[1][axes[1].ranks.get(district.id)]}));
  }

  function dayIndex(rows) {
    const byDistrict = d3.group(rows, row => row.districtId, row => row.date);
    return (districtId, date) => {
      const row = byDistrict.get(districtId)?.get(date)?.[0];
      return row && Number.isInteger(row.validHours) && row.validHours >= 20 && row.validHours <= 24
        && Number.isFinite(row.pm25) && row.pm25 >= 0 ? row.pm25 : undefined;
    };
  }

  function dateAxis(x, start, end) {
    const count = d3.utcDay.count(start, end) + 1;
    const axis = d3.axisBottom(x).tickSizeOuter(0);
    if (count <= 7) return axis.tickValues(d3.utcDay.range(start, d3.utcDay.offset(end, 1))).tickFormat(d3.utcFormat('%m-%d'));
    return axis.ticks(6).tickFormat(d3.utcFormat(count > 150 ? '%Y-%m' : '%m-%d'));
  }

  function trendLine(x, y) {
    return d3.line().defined(point => point.value !== undefined)
      .x(point => x(point.date)).y(point => y(point.value));
  }

  function createTimeline(container, {filters, daily, districts, controlsContainer}) {
    const {startDate: first, endDate: last} = filters.bounds;
    const names = new Map(districts.map(({id, name}) => [id, name]));
    const origin = parseDate(first);
    const dayAfterLast = d3.utcDay.offset(parseDate(last), 1);
    const length = d3.utcDay.count(origin, dayAfterLast);
    const dates = d3.utcDay.range(origin, dayAfterLast);
    const dateAt = day => d3.utcDay.offset(origin, day);
    const dayAt = date => Math.round((date - origin) / dayMs);
    const readDay = dayIndex(daily);
    const seriesFor = districtId => dates.map(date => {
      const key = dateKey(date);
      const value = districtId === null ? d3.mean(names.keys(), id => readDay(id, key)) : readDay(districtId, key);
      return {date, value};
    });
    const tileWidth = 90;
    const tileHeight = 53;
    const placed = placeDistricts(districts, tileWidth, tileHeight);
    const series = placed.map(district => ({id: district.id, name: district.name, values: seriesFor(district.id),
      x: district.x + 35, y: district.y + 5}));
    const axisDistrict = d3.least(series, district => district.x);
    const maximum = Math.max(10, d3.max(series, district => d3.max(district.values, point => point.value)) ?? 0);
    const tileLeft = 2;
    const tileRight = tileWidth - 2;
    const plotTop = 17;
    const plotBottom = tileHeight - 3;
    const y = d3.scaleLinear().domain([0, maximum]).nice(2).range([plotBottom, plotTop]);
    const panel = d3.select(container).classed('pm25-timeline', true);
    const shell = panel.append('div').attr('class', 'trend-chart');
    const width = Math.ceil(d3.max(series, district => district.x) + tileWidth + 8);
    const height = Math.ceil(d3.max(series, district => district.y) + tileHeight + 20);
    const main = shell.append('svg').attr('viewBox', [0, 0, width, height].join(' '))
      .attr('preserveAspectRatio', 'xMidYMin meet').attr('role', 'group');
    const readout = root.pm25AnalysisData.createChartReadout(shell.node(), main.node(), 'trend-tooltip');

    function drawMain(selection) {
      const redraw = main.node().childElementCount > 0;
      readout.hide();
      main.selectAll('*').remove();
      const start = parseDate(selection.startDate);
      const end = parseDate(selection.endDate);
      const firstIndex = dayAt(start);
      const lastIndex = dayAt(end);
      const domain = firstIndex === lastIndex ? [new Date(+start - dayMs / 2), new Date(+end + dayMs / 2)] : [start, end];
      const x = d3.scaleUtc().domain(domain).range([tileLeft, tileRight]);
      const ticks = y.ticks(2);
      main.attr('aria-label', '天津PM2.5日均趋势，按地理方位排列，'
        + selection.startDate + '至' + selection.endDate + '，统一浓度刻度0至' + y.domain()[1] + '微克每立方米');

      main.append('text').attr('class', 'trend-north').attr('x', width - 20).attr('y', 23)
        .attr('text-anchor', 'middle').attr('aria-hidden', 'true').text('↑ 北');

      const tiles = main.selectAll('.trend-series').data(series, district => district.id).join('g')
        .attr('class', 'trend-series').attr('data-district', district => district.id)
        .attr('transform', district => 'translate(' + district.x + ',' + district.y + ')');
      tiles.append('text').attr('class', 'trend-district-name')
        .attr('x', tileWidth / 2).attr('y', 14).attr('text-anchor', 'middle').text(district => district.name);
      tiles.selectAll('line').data(ticks).join('line').attr('class', 'trend-gridline')
        .attr('x1', tileLeft).attr('x2', tileRight).attr('y1', y).attr('y2', y);
      const axes = tiles.filter(district => district === axisDistrict)
        .append('g').attr('class', 'trend-tile-axes').attr('aria-hidden', 'true');
      axes.append('text').attr('class', 'trend-axis-unit').attr('x', tileLeft - 4).attr('y', 9)
        .attr('text-anchor', 'end').text('μg/m³');
      axes.append('g').attr('class', 'trend-key-y').attr('transform', 'translate(' + tileLeft + ',0)')
        .call(d3.axisLeft(y).tickValues(ticks).tickSize(3).tickSizeOuter(0));
      axes.append('g').attr('class', 'trend-key-x').attr('transform', 'translate(0,' + plotBottom + ')')
        .call(d3.axisBottom(x).tickValues(firstIndex === lastIndex ? [start] : [start, end])
          .tickSize(3).tickSizeOuter(0).tickFormat(d3.utcFormat('%m-%d')));
      const line = trendLine(x, y);
      const visibleValues = district => district.values.slice(firstIndex, lastIndex + 1);
      tiles.append('path').attr('class', 'trend-line').attr('d', district => line(visibleValues(district)));
      tiles.each(function (district) {
        const values = visibleValues(district);
        const isolated = values.filter((point, index) => point.value !== undefined
          && values[index - 1]?.value === undefined && values[index + 1]?.value === undefined);
        d3.select(this).selectAll('circle').data(isolated).join('circle').attr('class', 'trend-point')
          .attr('r', 2).attr('cx', point => x(point.date)).attr('cy', point => y(point.value));
      });
      const marker = main.append('circle').attr('class', 'trend-hover-point').attr('r', 3.5)
        .attr('pointer-events', 'none').attr('visibility', 'hidden');
      let keyboardIndex = firstIndex;

      function show(district, index, pointer) {
        const {date, value} = district.values[index];
        const px = district.x + x(date);
        const py = district.y + (value === undefined ? (plotTop + plotBottom) / 2 : y(value));
        const reading = value === undefined ? '缺测' : valueText(value) + ' μg/m³';
        marker.attr('cx', px).attr('cy', py).attr('visibility', value === undefined ? 'hidden' : 'visible');
        readout.show(dateKey(date), [{label: district.name, value: reading}], px, py, false, pointer);
      }
      function hide() {
        marker.attr('visibility', 'hidden');
        readout.hide();
      }

      function focusReading(target, district) {
        const {date, value} = district.values[keyboardIndex];
        target.setAttribute('aria-label', district.name + ' ' + dateKey(date) + '，'
          + (value === undefined ? '缺测' : valueText(value) + '微克每立方米'));
        show(district, keyboardIndex);
      }
      tiles.append('rect').attr('class', 'trend-tile-hit')
        .attr('x', 1).attr('y', 1).attr('width', tileWidth - 2).attr('height', tileHeight - 2)
        .attr('rx', 4).attr('fill', 'transparent').attr('tabindex', 0).attr('role', 'img')
        .attr('aria-label', district => district.name + '日均趋势')
        .on('pointerenter pointermove', (event, district) => {
          if (event.pointerType === 'touch') return;
          const pointer = d3.pointer(event, main.node());
          const index = dayAt(x.invert(pointer[0] - district.x));
          show(district, Math.max(firstIndex, Math.min(lastIndex, index)), pointer);
        }).on('focus', (event, district) => focusReading(event.currentTarget, district))
        .on('pointerleave pointercancel blur', hide)
        .on('keydown', (event, district) => {
          const direction = {ArrowLeft: -1, ArrowRight: 1}[event.key];
          if (!direction) return;
          event.preventDefault();
          keyboardIndex = Math.max(firstIndex, Math.min(lastIndex, keyboardIndex + direction));
          focusReading(event.currentTarget, district);
        });
      if (redraw) root.pm25Motion.fade(main.node());
    }

    const controls = d3.select(controlsContainer).classed('pm25-timeline', true);
    const overviewWidth = 450;
    const overviewLeft = 13;
    const overviewRight = overviewWidth - 16;
    const overviewTop = 9;
    const overviewBottom = 62;
    const overview = controls.append('svg').attr('viewBox', '0 0 ' + overviewWidth + ' 90')
      .attr('role', 'img').attr('aria-label', '拖选日期范围的 PM2.5 概览');
    const overviewX = d3.scaleUtc().domain([origin, dayAfterLast]).range([overviewLeft, overviewRight]);
    const overviewY = d3.scaleLinear().range([overviewBottom, overviewTop]);
    overview.append('rect').attr('class', 'trend-overview-background').attr('x', overviewLeft).attr('y', overviewTop)
      .attr('width', overviewRight - overviewLeft).attr('height', overviewBottom - overviewTop);
    const overviewLine = overview.append('path').attr('class', 'trend-line');
    const overviewPoints = overview.append('g');
    const markX = date => overviewX(new Date(+date + dayMs / 2));
    const overviewAxisX = overviewX.copy().domain([new Date(+origin - dayMs / 2), new Date(+dayAfterLast - dayMs / 2)]);
    overview.append('g').attr('class', 'trend-axis').attr('transform', 'translate(0,' + overviewBottom + ')')
      .call(dateAxis(overviewAxisX, origin, dateAt(length - 1)));
    const brush = d3.brushX().extent([[overviewLeft, overviewTop], [overviewRight, overviewBottom]]).on('end', event => {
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
      if (!active || active.some((px, index) => Math.abs(px - ends[index]) > .01)) brushLayer.call(brush.move, ends);
    }

    const network = seriesFor(null);
    let lastDistrict;
    let lastRange;
    const unsubscribe = filters.subscribe(selection => {
      if (lastDistrict !== selection.districtId) {
        lastDistrict = selection.districtId;
        const points = lastDistrict === null ? network : seriesFor(lastDistrict);
        overviewY.domain([0, Math.max(10, d3.max(network, point => point.value) ?? 0, d3.max(points, point => point.value) ?? 0)]);
        overviewLine.datum(points).attr('d', trendLine(markX, overviewY));
        overviewPoints.selectAll('circle').data(points.filter((point, index) => point.value !== undefined
          && points[index - 1]?.value === undefined && points[index + 1]?.value === undefined))
          .join('circle').attr('class', 'trend-point').attr('r', 2)
          .attr('cx', point => markX(point.date)).attr('cy', point => overviewY(point.value));
      }
      const range = selection.startDate + '|' + selection.endDate;
      if (lastRange === range) return;
      lastRange = range;
      syncBrush(selection);
      drawMain(selection);
    });

    return () => {
      unsubscribe();
      readout.remove();
      panel.selectAll('*').remove();
      controls.selectAll('*').remove();
    };
  }

  root.mountPm25Timeline = createTimeline;
})(window);
