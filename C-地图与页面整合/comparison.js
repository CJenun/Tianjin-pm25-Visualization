(function (root) {
  'use strict';

  const parseDate = d3.utcParse('%Y-%m-%d');
  const dateKey = d3.utcFormat('%Y-%m-%d');
  const valueText = d3.format('.1f');
  const colors = ['#157d88', '#e18a58'];

  function compareStations(daily, firstId, secondId, state) {
    const valid = new Map();
    for (const row of daily) {
      if (row.date < state.startDate || row.date > state.endDate
          || ![firstId, secondId].includes(row.stationId)
          || !Number.isInteger(row.validHours) || row.validHours < 20 || row.validHours > 24
          || !Number.isFinite(row.pm25) || row.pm25 < 0) continue;
      valid.set(`${row.date}|${row.stationId}`, row.pm25);
    }
    const dates = d3.utcDay.range(parseDate(state.startDate), d3.utcDay.offset(parseDate(state.endDate), 1));
    const series = dates.map(date => {
      const day = dateKey(date);
      return {date: day, first: valid.get(`${day}|${firstId}`) ?? null,
        second: valid.get(`${day}|${secondId}`) ?? null};
    });
    const common = series.filter(row => row.first !== null && row.second !== null);
    const firstMean = d3.mean(common, row => row.first) ?? null;
    const secondMean = d3.mean(common, row => row.second) ?? null;
    return {series, commonDays: common.length, firstMean, secondMean,
      difference: firstMean === null ? null : firstMean - secondMean};
  }

  function mountComparison(container, {filters, stations, daily}) {
    const panel = d3.select(container).classed('pm25-comparison', true);
    const names = new Map(stations.map(station => [station.id, station.name]));
    const controls = panel.append('div').attr('class', 'comparison-controls');
    function stationSelect(label) {
      const field = controls.append('label').text(label);
      const select = field.append('select').node();
      for (const station of stations) select.add(new Option(station.name, station.id));
      return select;
    }
    const firstSelect = stationSelect('站点 A');
    const secondSelect = stationSelect('站点 B');
    firstSelect.value = stations[0].id;
    secondSelect.value = stations[stations.length - 1].id;
    const swap = controls.append('button').attr('type', 'button').attr('aria-label', '交换两个站点').text('交换站点');
    const metrics = panel.append('div').attr('class', 'comparison-metrics');
    const legend = panel.append('div').attr('class', 'comparison-legend');
    const chart = panel.append('div').attr('class', 'comparison-chart');
    const chartHeight = 548;
    const svg = chart.append('svg').attr('viewBox', `0 0 920 ${chartHeight}`).attr('role', 'group')
      .attr('aria-label', '两个监测站的逐日日均浓度对比图');
    const empty = panel.append('p').attr('class', 'comparison-empty');

    function distinct() {
      if (firstSelect.value === secondSelect.value) {
        secondSelect.value = stations.find(station => station.id !== firstSelect.value)?.id || firstSelect.value;
      }
    }

    function render(state) {
      distinct();
      const firstId = firstSelect.value;
      const secondId = secondSelect.value;
      const data = compareStations(daily, firstId, secondId, state);
      const firstName = names.get(firstId);
      const secondName = names.get(secondId);
      const cards = [
        {label: `${firstName} · 平均日均`, value: data.firstMean},
        {label: `${secondName} · 平均日均`, value: data.secondMean},
        {label: 'A − B · 平均差', value: data.difference},
      ];
      metrics.selectAll('div').data(cards).join('div').html('')
        .each(function (item) {
          const box = d3.select(this);
          box.append('span').text(item.label);
          box.append('strong').text(item.value === null ? '—' : `${item.value > 0 && item.label.startsWith('A − B') ? '+' : ''}${valueText(item.value)} μg/m³`);
        });
      legend.selectAll('span').data([{name: firstName, color: colors[0]}, {name: secondName, color: colors[1]}])
        .join('span').html('').each(function (item) {
          const element = d3.select(this);
          element.append('i').style('background', item.color);
          element.append('b').text(item.name);
        });
      svg.selectAll('*').remove();
      empty.attr('hidden', data.commonDays ? true : null).text('所选日期无共同有效数据。');
      if (!data.commonDays) return;
      const dates = data.series.map(row => parseDate(row.date));
      const left = 52, right = 890, top = 18, bottom = chartHeight - 39;
      const start = dates[0], end = dates[dates.length - 1];
      const x = d3.scaleUtc().domain(+start === +end
        ? [new Date(+start - 43200000), new Date(+end + 43200000)] : [start, end]).range([left, right]);
      const max = d3.max(data.series, row => Math.max(row.first ?? 0, row.second ?? 0)) ?? 0;
      const y = d3.scaleLinear().domain([0, Math.max(10, max)]).nice().range([bottom, top]);
      svg.append('g').attr('class', 'comparison-grid').attr('transform', `translate(${left},0)`)
        .call(d3.axisLeft(y).ticks(5).tickSize(left - right));
      svg.append('g').attr('class', 'comparison-axis').attr('transform', `translate(0,${bottom})`)
        .call(d3.axisBottom(x).ticks(Math.min(dates.length, 7)).tickFormat(d3.utcFormat('%m-%d')).tickSizeOuter(0));
      const line = d3.line().defined(point => point.value !== null)
        .x(point => x(parseDate(point.date))).y(point => y(point.value));
      for (const [index, key] of ['first', 'second'].entries()) {
        const series = data.series.map(row => ({date: row.date, value: row[key]}));
        svg.append('path').datum(series).attr('class', 'comparison-line').attr('stroke', colors[index]).attr('d', line);
        const points = svg.append('g').selectAll('circle').data(series.filter(point => point.value !== null)).join('circle')
          .attr('class', 'comparison-point').attr('fill', colors[index]).attr('cx', point => x(parseDate(point.date)))
          .attr('cy', point => y(point.value)).attr('r', 5).attr('tabindex', 0)
          .attr('aria-label', point => `${index === 0 ? firstName : secondName}，${point.date}，${valueText(point.value)}微克每立方米`);
        points.append('title').text(point => `${point.date} · ${index === 0 ? firstName : secondName} · ${valueText(point.value)} μg/m³`);
      }
    }

    firstSelect.addEventListener('change', () => render(filters.getState()));
    secondSelect.addEventListener('change', () => render(filters.getState()));
    swap.on('click', () => {
      const first = firstSelect.value;
      firstSelect.value = secondSelect.value;
      secondSelect.value = first;
      render(filters.getState());
    });
    let lastGlobalStation = null;
    return filters.subscribe(state => {
      if (state.stationId !== null && state.stationId !== lastGlobalStation) firstSelect.value = state.stationId;
      lastGlobalStation = state.stationId;
      render(state);
    });
  }

  root.pm25ComparisonData = {compareStations};
  root.mountPm25Comparison = mountComparison;
})(window);
