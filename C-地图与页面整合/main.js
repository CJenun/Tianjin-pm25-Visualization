'use strict';

const sample = window.tianjinPm25;
const stations = sample.stations.map(station => ({...station, coordinates: window.tianjinStationLocations[station.id]}));
const filters = window.createPm25Filters({
  startDate: sample.domain[0], endDate: sample.domain[1], stationIds: stations.map(station => station.id),
});
const dayCount = Math.round((Date.parse(`${sample.domain[1]}T00:00:00Z`) - Date.parse(`${sample.domain[0]}T00:00:00Z`)) / 86400000) + 1;
const hourlyCount = window.tianjinPm25Hourly?.length || 0;
document.querySelector('.hero-figure > strong').textContent = hourlyCount.toLocaleString('zh-CN');
const heroCounts = document.querySelectorAll('.hero-figure-meta b');
heroCounts[0].textContent = String(stations.length).padStart(2, '0');
heroCounts[1].textContent = String(dayCount).padStart(2, '0');
document.querySelector('.hero-figure').setAttribute('aria-label', `当前样本包含${stations.length}个站点、${dayCount}天、${hourlyCount}条小时记录`);

window.mountTianjinStationMap(document.querySelector('#station-map'), {
  filters, stations, daily: sample.daily, boundary: window.tianjinBoundary,
});
window.mountPm25Timeline(document.querySelector('#timeline'), {
  filters, stations, daily: sample.daily, controlsContainer: document.querySelector('#date-controls'), chartHeight: 428,
});
window.mountPm25Heatmap(document.querySelector('#heatmap'), {
  filters, stations, hourly: window.tianjinPm25Hourly || [], compact: true,
});
window.mountPm25Dashboard(document.querySelector('#summary'), {
  filters, stations, daily: sample.daily, hourly: window.tianjinPm25Hourly || [],
});
window.mountPm25Comparison(document.querySelector('#comparison'), {filters, stations, daily: sample.daily});
const stationSelect = document.querySelector('#station-select');
for (const station of stations) stationSelect.add(new Option(station.name, station.id));
stationSelect.addEventListener('change', () => filters.setStation(stationSelect.value || null));
filters.subscribe(({stationId}) => { stationSelect.value = stationId || ''; });
const quickButtons = [...document.querySelectorAll('.quick-ranges [data-range]')];
for (const button of quickButtons) {
  const [start, end] = button.dataset.range.split(',');
  if (start < sample.domain[0] || end > sample.domain[1]) {
    button.hidden = true;
  } else {
    button.addEventListener('click', () => filters.setDateRange(start, end));
  }
}
const previous = document.querySelector('#range-prev');
const next = document.querySelector('#range-next');
function shiftDate(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}
function shiftRange(days) {
  const state = filters.getState();
  const start = shiftDate(state.startDate, days);
  const end = shiftDate(state.endDate, days);
  if (start >= sample.domain[0] && end <= sample.domain[1]) filters.setDateRange(start, end);
}
previous.addEventListener('click', () => shiftRange(-1));
next.addEventListener('click', () => shiftRange(1));
const exportButton = document.querySelector('#export-hourly');
filters.subscribe(state => {
  previous.disabled = state.startDate <= sample.domain[0];
  next.disabled = state.endDate >= sample.domain[1];
  for (const button of quickButtons) {
    const [start, end] = button.dataset.range.split(',');
    button.setAttribute('aria-pressed', start === state.startDate && end === state.endDate);
  }
  exportButton.disabled = !(window.tianjinPm25Hourly || []).some(row => row.date >= state.startDate
    && row.date <= state.endDate && (state.stationId === null || row.stationId === state.stationId));
});
exportButton.addEventListener('click', () => {
  const state = filters.getState();
  const names = new Map(stations.map(station => [station.id, station.name]));
  const rows = (window.tianjinPm25Hourly || []).filter(row => row.date >= state.startDate
    && row.date <= state.endDate && (state.stationId === null || row.stationId === state.stationId));
  const csv = ['date,stationId,stationName,hour,pm25_ug_m3', ...rows.map(row =>
    `${row.date},${row.stationId},${names.get(row.stationId)},${row.hour},${row.pm25}`)].join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], {type: 'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `tianjin_pm25_${state.startDate}_${state.endDate}_${state.stationId || 'all'}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
document.querySelector('#reset').addEventListener('click', () => filters.reset());
