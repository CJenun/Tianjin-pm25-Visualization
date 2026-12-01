const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const d3 = require('../C-地图与页面整合/vendor/d3.v7.js');

const context = {window: {}, d3};
vm.runInNewContext(fs.readFileSync('heatmap.js', 'utf8'), context);
const {cleanHourly, aggregate, monthKeys, dayKeys, cellDetails} = context.window.pm25HeatmapData;
const rows = cleanHourly([
  {date: '2024-01-05', stationId: '1027A', hour: 8, pm25: 10},
  {date: '2024-01-05', stationId: '2922A', hour: 8, pm25: 30},
  {date: '2024-01-05', stationId: '1027A', hour: 8, pm25: 99},
  {date: '2024-01-06', stationId: '1027A', hour: 8, pm25: null},
  {date: '2024-02-01', stationId: '1027A', hour: 8, pm25: 50},
], ['1027A', '2922A']);
assert.equal(rows.length, 3);
const months = monthKeys('2024-01-05', '2024-02-01');
assert.equal(months.join(','), '2024-01,2024-02');
assert.equal(dayKeys('2024-01-31', '2024-02-02').join(','), '2024-01-31,2024-02-01,2024-02-02');
const all = aggregate(rows, {startDate: '2024-01-05', endDate: '2024-01-05', stationId: null}, months);
assert.equal(all.find(item => item.month === '2024-01' && item.hour === 8).value, 20);
assert.equal(all.find(item => item.month === '2024-01' && item.hour === 8).count, 2);
assert.equal(all.find(item => item.month === '2024-02' && item.hour === 8).count, 0);
const station = aggregate(rows, {startDate: '2024-01-05', endDate: '2024-02-01', stationId: '1027A'}, months);
assert.equal(station.find(item => item.month === '2024-01' && item.hour === 8).value, 10);
assert.equal(station.find(item => item.month === '2024-02' && item.hour === 8).value, 50);
const byDay = aggregate(rows, {startDate: '2024-01-05', endDate: '2024-02-01', stationId: null},
  dayKeys('2024-01-05', '2024-02-01'), 'day');
assert.equal(byDay.find(item => item.month === '2024-01-05' && item.hour === 8).value, 20);
assert.equal(byDay.find(item => item.month === '2024-02-01' && item.hour === 8).value, 50);
const details = cellDetails(rows, {startDate: '2024-01-05', endDate: '2024-01-05', stationId: null},
  '2024-01-05', 8, 'day');
assert.equal(details.count, 2);
assert.equal(details.mean, 20);
assert.equal(details.min, 10);
assert.equal(details.max, 30);
assert.equal(details.stations.length, 2);
console.log('heatmap aggregation passed');
