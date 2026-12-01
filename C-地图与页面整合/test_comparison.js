const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const d3 = require('./vendor/d3.v7.js');

const context = {window: {}, d3};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'comparison.js'), 'utf8'), context);
const {compareStations} = context.window.pm25ComparisonData;
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, 'sample-data.js'), 'utf8').split('=', 2)[1].trim().replace(/;$/, ''));
const all = compareStations(sample.daily, '1027A', '3327A',
  {startDate: '2024-01-05', endDate: '2024-01-14'});
assert.equal(all.commonDays, 10);
assert.equal(all.series.length, 10);
assert.ok(all.secondMean > all.firstMean);
assert.ok(Math.abs(all.difference - (all.firstMean - all.secondMean)) < 1e-12);

const sparse = compareStations([
  {date: '2024-01-05', stationId: 'A', validHours: 24, pm25: 10},
  {date: '2024-01-05', stationId: 'B', validHours: 24, pm25: 30},
  {date: '2024-01-06', stationId: 'A', validHours: 24, pm25: 20},
  {date: '2024-01-06', stationId: 'B', validHours: 19, pm25: 40},
], 'A', 'B', {startDate: '2024-01-05', endDate: '2024-01-06'});
assert.equal(sparse.commonDays, 1);
assert.equal(sparse.firstMean, 10);
assert.equal(sparse.secondMean, 30);
assert.equal(sparse.difference, -20);
console.log('station comparison passed');
