const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const d3 = require('./vendor/d3.v7.js');

const context = vm.createContext({window: {}, d3});
for (const filename of [
  'sample-data.js', 'station-locations.js', 'hourly-data.js', '缺测补录.js', 'tianjin-boundary.js', 'district-data.js',
]) {
  const code = fs.readFileSync(path.join(__dirname, filename), 'utf8');
  vm.runInContext(code, context, {filename});
}

const source = context.window;
const {districts, hourly, daily, cityBoundary} = source.createPm25DistrictData({
  boundary: source.tianjinBoundary, cityBoundary: source.tianjinCityBoundary, sample: source.tianjinPm25,
  locations: source.tianjinStationLocations, observations: source.tianjinPm25Hourly,
  supplements: source.tianjinPm25Supplements,
});
const rows = items => '[\n' + items.map(item => '    ' + JSON.stringify(item)).join(',\n') + '\n  ]';
const districtSample = [
  'window.tianjinDistrictSample = {',
  '  domain: ' + JSON.stringify(source.tianjinPm25.domain) + ',',
  '  districts: ' + rows(districts) + ',',
  '  hourly: ' + rows(hourly) + ',',
  '  daily: ' + rows(daily) + ',',
  '  cityBoundary: ' + JSON.stringify(cityBoundary),
  '};',
  '',
].join('\n');
fs.writeFileSync(path.join(__dirname, 'district-sample.js'), districtSample);
