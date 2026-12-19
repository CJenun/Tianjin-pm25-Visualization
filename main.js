'use strict';

const {domain, districts, hourly, daily, cityBoundary} = window.tianjinDistrictSample;
const filters = window.createPm25Filters({
  startDate: domain[0], endDate: domain[1], districtIds: districts.map(district => district.id),
});
const previewDates = d3.dispatch('change');
const chartSelections = d3.dispatch('select');
const hourlyAnalysis = window.pm25AnalysisData.createHourlyAnalysis(hourly, districts);
let pair = ['120101', '120118'];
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

const drawerDistrict = document.querySelector('#drawer-district');
filters.subscribe(({districtId, startDate, endDate}) => {
  if (fixedReading && (fixedReading.date < startDate || fixedReading.date > endDate)) fixedReading = null;
  if (preview && (preview.date < startDate || preview.date > endDate)) preview = null;
  showReading();
  const name = districts.find(district => district.id === districtId)?.name;
  drawerDistrict.textContent = name ?? '全市各区';
});

window.mountTianjinDistrictMap(document.querySelector('#district-map'), {
  filters, districts, daily, hourly, cityBoundary,
  roads: window.tianjinLocalRoads, previewDates,
  clearHour() {
    if (!Number.isInteger(fixedReading?.hour)) return;
    fixedReading = null;
    preview = null;
    chartSelections.call('select', null, null);
    showReading();
  },
  chooseComparison(districtId, slot) {
    if (!districtId) return;
    const [first, second] = pairSelection.get();
    if (slot === 0) pairSelection.set(districtId, second === districtId ? first : second);
    else pairSelection.set(first === districtId ? second : first, districtId);
    openView('comparison');
  },
});
window.mountPm25Timeline(document.querySelector('#timeline'), {
  filters, districts, daily, controlsContainer: document.querySelector('#date-controls'),
});
window.mountPm25Heatmap(document.querySelector('#heatmap'), {
  filters, districts, hourly,
});
window.mountPm25Dashboard(document.querySelector('#summary'), {filters, districts, daily, hourly});
window.mountPm25Comparison(document.querySelector('#comparison'), {
  filters, districts, daily, pairSelection, hourlyAnalysis, chartWidth: 500, chartHeight: 350,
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
  if (start >= domain[0] && end <= domain[1]) filters.setDateRange(start, end);
}
previous.addEventListener('click', () => shiftRange(-1));
next.addEventListener('click', () => shiftRange(1));
filters.subscribe(state => {
  previous.disabled = state.startDate <= domain[0];
  next.disabled = state.endDate >= domain[1];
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
  } else if (filters.getState().districtId) {
    filters.setDistrict(null);
  } else if (drawerOpen) {
    setDrawer(false);
    drawerToggle.focus();
  }
});
