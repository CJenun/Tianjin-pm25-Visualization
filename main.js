'use strict';

const sample = window.tianjinPm25;
const stations = sample.stations.map(station => ({...station, coordinates: window.tianjinStationLocations[station.id]}));
const filters = window.createPm25Filters({
  startDate: sample.domain[0], endDate: sample.domain[1], stationIds: stations.map(station => station.id),
});
const previewDates = d3.dispatch('change');
const chartSelections = d3.dispatch('select');
const {hourly, daily} = combineObservations(window.tianjinPm25Hourly || [], window.tianjinPm25Supplements || []);
const hourlyAnalysis = window.pm25AnalysisData.createHourlyAnalysis(hourly, stations);
let pair = [stations[0].id, '3327A'];
const pairEvents = d3.dispatch('change');
const pairSelection = {
  get: () => pair,
  set(first, second) {
    if (pair[0] === first && pair[1] === second) return;
    pair = [first, second];
    pairEvents.call('change', null, pair);
  },
  subscribe(name, listener) {
    pairEvents.on('change.' + name, listener);
    return () => pairEvents.on('change.' + name, null);
  },
};

function combineObservations(original, supplements) {
  const hourKey = row => [row.date, row.stationId, row.hour].join('|');
  const dayKey = row => [row.date, row.stationId].join('|');
  const stationIds = new Set(stations.map(station => station.id));
  const existing = new Set(original.map(hourKey));
  const updatedDays = new Set();
  const hourly = original.slice();
  const [start, end] = sample.domain;
  for (const row of supplements) {
    if (!row || !stationIds.has(row.stationId) || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
        || row.date < start || row.date > end || !Number.isInteger(row.hour) || row.hour < 0 || row.hour > 23
        || !Number.isFinite(row.pm25) || row.pm25 < 0 || existing.has(hourKey(row))) continue;
    hourly.push({date: row.date, stationId: row.stationId, hour: row.hour, pm25: row.pm25});
    existing.add(hourKey(row));
    updatedDays.add(dayKey(row));
  }
  if (!updatedDays.size) return {hourly, daily: sample.daily};
  const rebuilt = d3.groups(hourly.filter(row => updatedDays.has(dayKey(row))), dayKey)
    .map(([, rows]) => ({date: rows[0].date, stationId: rows[0].stationId, validHours: rows.length,
      pm25: rows.length >= 20 ? d3.mean(rows, row => row.pm25) : null}));
  const daily = sample.daily.filter(row => !updatedDays.has(dayKey(row))).concat(rebuilt);
  daily.sort((a, b) => d3.ascending(a.date, b.date) || d3.ascending(a.stationId, b.stationId));
  return {hourly, daily};
}

const workspace = document.querySelector('.map-workspace');
const drawer = document.querySelector('#map-analysis');
const drawerToggle = document.querySelector('#drawer-toggle');
const mobileLayout = matchMedia('(max-width: 980px)');
const motion = window.pm25Motion;
let drawerOpen;
let preview = null;
let fixedReading = null;
let lastReading = '';

function setDrawer(open, animate = true) {
  if (open === drawerOpen) return;
  drawerOpen = open;
  drawerToggle.setAttribute('aria-expanded', String(open));
  drawerToggle.textContent = open ? '收起图表' : '打开图表';
  workspace.classList.toggle('drawer-open', open);
  const layout = () => workspace.dispatchEvent(new Event('map-layout'));
  const panels = mobileLayout.matches ? [[drawer, 'translateY(14px)']]
    : [[drawer.querySelector('.hourly-drawer'), 'translateX(-12px)'], [drawer.querySelector('.analysis-drawer'), 'translateX(12px)']];
  motion.disclose(drawer, open, {panels, animate, onHidden: layout});
  if (open) layout();
}

function openView(view) {
  if (!drawerOpen) setDrawer(true);
  const section = document.querySelector('#view-' + view);
  section?.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: motion.enabled() ? 'smooth' : 'instant'});
  section?.querySelector('h3').focus({preventScroll: true});
}

drawerToggle.addEventListener('click', () => setDrawer(!drawerOpen));
mobileLayout.addEventListener('change', ({matches}) => setDrawer(!matches, false));
setDrawer(!mobileLayout.matches, false);
const mapHeader = document.querySelector('.workspace-header');
new ResizeObserver(([entry]) => {
  const offset = mapHeader.offsetTop + (entry.borderBoxSize?.[0].blockSize ?? mapHeader.offsetHeight) + 12;
  workspace.style.setProperty('--hourly-top', Math.ceil(offset) + 'px');
}).observe(mapHeader);

function showReading() {
  const active = preview || fixedReading;
  const reading = [active?.date, active?.hour, Number.isInteger(fixedReading?.hour)];
  if (reading.join('|') === lastReading) return;
  lastReading = reading.join('|');
  previewDates.call('change', null, ...reading);
}

function previewReading(source, date, hour) {
  if (date) preview = {source, date, hour};
  else if (preview?.source === source) preview = null;
  showReading();
}

function selectReading(source, date, hour) {
  if (date) {
    fixedReading = {source, date, hour};
    chartSelections.call('select', null, source);
  } else if (fixedReading?.source === source) {
    fixedReading = null;
  }
  showReading();
}

const trendSeriesLabel = document.querySelector('#trend-series-label');
const drawerStation = document.querySelector('#drawer-station');
filters.subscribe(({stationId, startDate, endDate}) => {
  if (fixedReading && (fixedReading.date < startDate || fixedReading.date > endDate)) fixedReading = null;
  if (preview && (preview.date < startDate || preview.date > endDate)) preview = null;
  showReading();
  const name = stations.find(station => station.id === stationId)?.name;
  trendSeriesLabel.textContent = name ?? '全站平均';
  drawerStation.textContent = name ?? '全部站点';
});

window.mountTianjinStationMap(document.querySelector('#station-map'), {
  filters, stations, daily, hourly, boundary: window.tianjinBoundary, cityBoundary: window.tianjinCityBoundary,
  roads: window.tianjinLocalRoads, previewDates,
  clearHour() {
    if (!Number.isInteger(fixedReading?.hour)) return;
    fixedReading = null;
    preview = null;
    chartSelections.call('select', null, null);
    showReading();
  },
  chooseComparison(stationId, slot) {
    if (!stationId) return;
    const [first, second] = pairSelection.get();
    if (slot === 0) pairSelection.set(stationId, second === stationId ? first : second);
    else pairSelection.set(first === stationId ? second : first, stationId);
    openView('comparison');
  },
});
window.mountPm25Timeline(document.querySelector('#timeline'), {
  filters, stations, daily, controlsContainer: document.querySelector('#date-controls'), chartWidth: 500, chartHeight: 282,
  highStationsByDate: hourlyAnalysis.highStationsByDate, highRule: hourlyAnalysis.ruleText,
  onPreviewDate: date => previewReading('trend', date), onSelectDate: date => selectReading('trend', date), chartSelections,
});
window.mountPm25Heatmap(document.querySelector('#heatmap'), {
  filters, stations, hourly, compact: true, vertical: true, previewDates, hourlyAnalysis,
  controlsContainer: document.querySelector('#heatmap-controls'), detailContainer: document.querySelector('#hour-detail'),
  onHourPreview: (date, hour) => previewReading('heatmap', date, hour),
  onHourSelect: (date, hour) => selectReading('heatmap', date, hour), chartSelections,
});
window.mountPm25Dashboard(document.querySelector('#summary'), {filters, stations, daily, hourly});
window.mountPm25Comparison(document.querySelector('#comparison'), {
  filters, stations, daily, pairSelection, hourlyAnalysis, chartWidth: 500, chartHeight: 350,
  controlsContainer: document.querySelector('#comparison-controls'),
  onPreviewDate: (date, hour) => previewReading('comparison', date, hour),
  onSelectDate: (date, hour) => selectReading('comparison', date, hour), chartSelections,
});

const dateToggle = document.querySelector('#date-toggle');
const dateControls = document.querySelector('#date-controls');
const previous = document.querySelector('#range-prev');
const next = document.querySelector('#range-next');
let dateControlsOpen = false;
function setDateControls(open) {
  dateControlsOpen = open;
  dateToggle.setAttribute('aria-expanded', String(open));
  motion.disclose(dateControls, open);
}
dateToggle.addEventListener('click', () => setDateControls(!dateControlsOpen));
function shiftDate(date, days) {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}
function shiftRange(days) {
  const state = filters.getState();
  const start = shiftDate(state.startDate, days);
  const end = shiftDate(state.endDate, days);
  if (start >= sample.domain[0] && end <= sample.domain[1]) filters.setDateRange(start, end);
}
previous.addEventListener('click', () => shiftRange(-1));
next.addEventListener('click', () => shiftRange(1));
filters.subscribe(state => {
  previous.disabled = state.startDate <= sample.domain[0];
  next.disabled = state.endDate >= sample.domain[1];
  const end = state.endDate.slice(0, 4) === state.startDate.slice(0, 4) ? state.endDate.slice(5) : state.endDate;
  dateToggle.textContent = state.startDate === state.endDate ? state.startDate : state.startDate + ' 至 ' + end;
  dateToggle.setAttribute('aria-label', '日期范围 ' + dateToggle.textContent);
});
workspace.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (event.defaultPrevented) return;
  if (dateControlsOpen) {
    setDateControls(false);
    dateToggle.focus();
  } else if (filters.getState().stationId) {
    filters.setStation(null);
  } else if (drawerOpen) {
    setDrawer(false);
    drawerToggle.focus();
  }
});
