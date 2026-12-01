(function (root) {
  'use strict';

  const format = d3.format('.1f');
  const DAY = 86400000;

  function summarize(hourly, daily, state, stationIds) {
    const ids = state.stationId === null ? stationIds : [state.stationId];
    const selected = new Set(ids);
    const hours = hourly.filter(row => selected.has(row.stationId)
      && row.date >= state.startDate && row.date <= state.endDate);
    const days = daily.filter(row => selected.has(row.stationId)
      && row.date >= state.startDate && row.date <= state.endDate
      && Number.isInteger(row.validHours) && row.validHours >= 20 && row.validHours <= 24
      && Number.isFinite(row.pm25) && row.pm25 >= 0);
    const dailyMeans = d3.rollups(days, rows => d3.mean(rows, row => row.pm25), row => row.date)
      .map(([date, value]) => ({date, value}))
      .sort((a, b) => b.value - a.value || a.date.localeCompare(b.date));
    const hourlyMeans = d3.rollups(hours, rows => d3.mean(rows, row => row.pm25), row => row.hour)
      .map(([hour, value]) => ({hour, value}))
      .sort((a, b) => b.value - a.value || a.hour - b.hour);
    const first = Date.parse(`${state.startDate}T00:00:00Z`);
    const last = Date.parse(`${state.endDate}T00:00:00Z`);
    const expected = (Math.round((last - first) / DAY) + 1) * ids.length * 24;
    return {
      mean: d3.mean(hours, row => row.pm25) ?? null,
      peakDay: dailyMeans[0] ?? null,
      lowDay: dailyMeans[dailyMeans.length - 1] ?? null,
      peakHour: hourlyMeans[0] ?? null,
      observed: hours.length,
      expected,
      validDays: days.length,
    };
  }

  function mountDashboard(container, {filters, stations, daily, hourly}) {
    const stationIds = stations.map(station => station.id);
    const clean = root.pm25HeatmapData.cleanHourly(hourly, stationIds);
    const panel = d3.select(container).classed('pm25-summary', true);
    const metrics = panel.append('div').attr('class', 'summary-metrics');
    const definitions = [
      {label: '逐小时记录均值', value: data => data.mean === null ? '—' : `${format(data.mean)} μg/m³`},
      {label: '最高日均日期', value: data => data.peakDay ? `${format(data.peakDay.value)} μg/m³` : '—', detail: data => data.peakDay?.date ?? '无有效日均值'},
      {label: '均值最高的小时', value: data => data.peakHour ? `${String(data.peakHour.hour).padStart(2, '0')}:00` : '—', detail: data => data.peakHour ? `${format(data.peakHour.value)} μg/m³` : '无有效小时记录'},
      {label: '数据覆盖', value: data => `${data.observed}/${data.expected}`, detail: () => '有效小时数/应有小时数'},
    ];
    const items = metrics.selectAll('div').data(definitions).join('div').attr('class', 'summary-metric');
    items.append('h3').text(item => item.label);
    items.append('strong');
    items.filter(item => item.detail).append('small');
    return filters.subscribe(state => {
      const data = summarize(clean, daily, state, stationIds);
      items.select('strong').text(item => item.value(data));
      items.select('small').text(item => item.detail(data));
    });
  }

  root.pm25SummaryData = {summarize};
  root.mountPm25Dashboard = mountDashboard;
})(window);
