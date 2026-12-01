const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const d3 = require('./vendor/d3.v7.js');

const context = {window: {}, d3};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'heatmap.js'), 'utf8'), context);
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'dashboard.js'), 'utf8'), context);
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, 'sample-data.js'), 'utf8').split('=', 2)[1].trim().replace(/;$/, ''));
const hourly = JSON.parse(fs.readFileSync(path.join(__dirname, 'hourly-data.js'), 'utf8').split('=', 2)[1].trim().replace(/;$/, ''));
const ids = sample.stations.map(station => station.id);
const {summarize} = context.window.pm25SummaryData;
const all = summarize(hourly, sample.daily,
  {startDate: '2024-01-05', endDate: '2024-01-14', stationId: null}, ids);
assert.equal(all.observed, 1200);
assert.equal(all.expected, 1200);
assert.equal(all.validDays, 50);
assert.ok(Math.abs(all.mean - 55.19416666666667) < 1e-9);
assert.equal(all.peakDay.date, '2024-01-12');
assert.ok(Math.abs(all.peakDay.value - 138.5) < 0.1);
assert.equal(all.lowDay.date, '2024-01-14');
assert.equal(all.peakHour.hour, 0);
assert.equal(all.peakHour.value, 71.9);

const single = summarize(hourly, sample.daily,
  {startDate: '2024-01-11', endDate: '2024-01-12', stationId: '1027A'}, ids);
assert.equal(single.observed, 48);
assert.equal(single.expected, 48);
assert.equal(single.validDays, 2);
assert.equal(single.peakDay.date, '2024-01-12');

const missing = summarize([], [],
  {startDate: '2024-01-05', endDate: '2024-01-05', stationId: null}, ids);
assert.equal(missing.mean, null);
assert.equal(missing.peakDay, null);
assert.equal(missing.lowDay, null);
assert.equal(missing.peakHour, null);
assert.equal(missing.observed, 0);
assert.equal(missing.expected, 120);
console.log('dashboard summary passed');
