(function (root) {
  'use strict';

  const format = d3.format('.1f');
  const DAY = 86400000;

  function summarize(hourly, daily, state, districtIds) {
    const ids = state.districtId === null ? districtIds : [state.districtId];
    const selected = new Set(ids);
    const hours = hourly.filter(row => selected.has(row.districtId)
      && row.date >= state.startDate && row.date <= state.endDate);
    const days = daily.filter(row => selected.has(row.districtId)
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

  function mountDashboard(container, {filters, districts, daily, hourly}) {
    const districtIds = districts.map(district => district.id);
    const clean = root.pm25HeatmapData.cleanHourly(hourly, districtIds);
    const panel = d3.select(container).classed('pm25-summary', true);
    const metrics = panel.append('div').attr('class', 'summary-metrics');
    const empty = {text: '—'};
    const concentration = value => value === null ? empty : {text: format(value), title: format(value) + ' μg/m³'};
    const definitions = [
      {label: '平均值', values: data => [concentration(data.mean)]},
      {prefix: '均值', label: '最高日期', values: data => data.peakDay
        ? [{text: data.peakDay.date.slice(5), title: data.peakDay.date}, concentration(data.peakDay.value)] : [empty]},
      {prefix: '均值', label: '最高小时', values: data => data.peakHour
        ? [{text: `${String(data.peakHour.hour).padStart(2, '0')}:00`}, concentration(data.peakHour.value)] : [empty]},
    ];
    const items = metrics.selectAll('div').data(definitions).join('div').attr('class', 'summary-metric');
    const headings = items.append('h3').attr('aria-label', item => (item.prefix ?? '') + item.label);
    headings.filter(item => item.prefix).append('span').attr('class', 'summary-metric-prefix').text(item => item.prefix);
    headings.append('span').text(item => item.label);
    const values = items.append('div').attr('class', 'summary-metric-values');
    return filters.subscribe(state => {
      const redraw = values.select('strong').size() > 0;
      const data = summarize(clean, daily, state, districtIds);
      values.selectAll('strong').data(item => item.values(data)).join('strong')
        .text(value => value.text).attr('title', value => value.title ?? null);
      if (redraw) root.pm25Motion.fade(metrics.node());
    });
  }

  root.pm25SummaryData = {summarize};
  root.mountPm25Dashboard = mountDashboard;
})(window);
