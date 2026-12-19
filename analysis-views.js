(function (root) {
  'use strict';

  const hourMs = 3600000;
  const threshold = 100;
  const minimumHours = 3;
  const reducedMotion = root.matchMedia?.('(prefers-reduced-motion: reduce)');
  const running = new WeakMap();
  const closing = new WeakMap();
  const motionEnabled = () => !reducedMotion?.matches;

  function play(node, frames, duration) {
    running.get(node)?.cancel();
    if (!motionEnabled() || !node.animate) return null;
    const animation = node.animate(frames, {duration, easing: 'cubic-bezier(.2,.7,.25,1)'});
    running.set(node, animation);
    function clear() {
      if (running.get(node) === animation) running.delete(node);
    }
    animation.finished.then(clear, clear);
    return animation;
  }

  function fade(node, duration = 220) {
    return play(node, [{opacity: .35}, {opacity: 1}], duration);
  }

  function disclose(node, open, {panels = [[node, 'translateY(-6px)']], animate = true, onHidden} = {}) {
    const wasHidden = node.hidden;
    closing.delete(node);
    if (open) node.hidden = false;
    node.inert = !open;
    const animations = panels.flatMap(([panel, offset]) => {
      if (!animate || !motionEnabled() || (!open && wasHidden)) {
        running.get(panel)?.cancel();
        return [];
      }
      const style = root.getComputedStyle(panel);
      const from = wasHidden ? {opacity: 0, transform: offset}
        : {opacity: style.opacity, transform: style.transform};
      const to = open ? {opacity: 1, transform: 'none'} : {opacity: 0, transform: offset};
      const animation = play(panel, [from, to], open ? 220 : 160);
      return animation ? [animation.finished] : [];
    });
    if (open) return;
    const hide = () => {
      if (closing.get(node) !== hide) return;
      closing.delete(node);
      node.hidden = true;
      onHidden?.();
    };
    closing.set(node, hide);
    if (animations.length) Promise.all(animations).then(hide, () => {});
    else hide();
  }

  function stationHours(hourly, stations) {
    const records = new Map(stations.map(({id}) => [id, []]));
    const rows = root.pm25HeatmapData.cleanHourly(hourly, stations.map(({id}) => id));
    for (const row of rows) {
      const time = Date.parse(row.date + 'T00:00:00Z') + row.hour * hourMs;
      if (Number.isFinite(time)) records.get(row.stationId).push({...row, time});
    }
    for (const values of records.values()) values.sort((a, b) => a.time - b.time);
    return records;
  }

  function inRange(rows, {startDate, endDate}) {
    return rows.filter(row => row.date >= startDate && row.date <= endDate);
  }

  function highPeriods(rows) {
    const periods = [];
    let current = null;
    function finish() {
      if (current && current.hours >= minimumHours) periods.push(current);
      current = null;
    }
    for (const row of rows) {
      if (current && row.time !== current.last + hourMs) finish();
      if (row.pm25 < threshold) {
        finish();
      } else if (current) {
        current.last = row.time;
        current.hours += 1;
        if (row.pm25 > current.peak.pm25) current.peak = row;
      } else {
        current = {start: row.time, last: row.time, hours: 1, peak: row};
      }
    }
    finish();
    return periods;
  }

  function hourlyChanges(rows) {
    const changes = new Map();
    for (let index = 1; index < rows.length; index++) {
      const before = rows[index - 1];
      const after = rows[index];
      if (after.time - before.time === hourMs) changes.set(after.time, after.pm25 - before.pm25);
    }
    return changes;
  }

  function synchronization(first, second) {
    const pairs = [];
    for (const [time, change] of first) {
      if (second.has(time)) pairs.push([change, second.get(time)]);
    }
    const count = pairs.length;
    if (count < 3) return {count, value: null};
    const meanA = d3.mean(pairs, pair => pair[0]);
    const meanB = d3.mean(pairs, pair => pair[1]);
    let cross = 0;
    let squaredA = 0;
    let squaredB = 0;
    for (const [a, b] of pairs) {
      cross += (a - meanA) * (b - meanB);
      squaredA += (a - meanA) ** 2;
      squaredB += (b - meanB) ** 2;
    }
    const denominator = Math.sqrt(squaredA * squaredB);
    return {count, value: denominator ? Math.max(-1, Math.min(1, cross / denominator)) : null};
  }

  function createHourlyAnalysis(hourly, stations) {
    const records = stationHours(hourly, stations);
    const readingsByHour = d3.rollup([...records.values()].flat(), rows => new Map(rows.map(row => [row.stationId, row.pm25])),
      row => row.date + '|' + row.hour);
    const widestGap = d3.max(readingsByHour.values(), readings => {
      const [min, max] = d3.extent(readings.values());
      return max - min;
    }) ?? 0;
    const formatDate = d3.utcFormat('%Y-%m-%d');
    const highHours = [...records].flatMap(([stationId, rows]) => highPeriods(rows).flatMap(period => {
      const readings = [];
      for (let time = period.start; time <= period.last; time += hourMs) {
        readings.push({stationId, date: formatDate(time), hour: new Date(time).getUTCHours(), peak: time === period.peak.time});
      }
      return readings;
    }));

    function visibleHighHours(state) {
      return inRange(highHours, state).filter(row => state.stationId === null || state.stationId === row.stationId);
    }

    return {
      highStationsByDate(state) {
        return d3.rollup(visibleHighHours({...state, stationId: null}), rows => new Set(rows.map(row => row.stationId)).size, row => row.date);
      },
      highGrid(state, mode) {
        return d3.group(visibleHighHours(state),
          row => (mode === 'month' ? row.date.slice(0, 7) : row.date) + '|' + row.hour);
      },
      pairCorrelation(first, second, state) {
        return synchronization(hourlyChanges(inRange(records.get(first) ?? [], state)),
          hourlyChanges(inRange(records.get(second) ?? [], state)));
      },
      pairGrid(first, second, dates) {
        return dates.flatMap(date => d3.range(24).map(hour => {
          const readings = readingsByHour.get(date + '|' + hour);
          const a = readings?.get(first) ?? null;
          const b = readings?.get(second) ?? null;
          return {date, hour, first: a, second: b, delta: a === null || b === null ? null : a - b};
        }));
      },
      differenceLimit: Math.max(25, Math.ceil(widestGap / 25) * 25),
      ruleText: '≥' + threshold + ' μg/m³且持续≥' + minimumHours + '小时',
      ruleDescription: '单站浓度连续至少' + minimumHours + '小时达到' + threshold + ' μg/m³为高值时段',
    };
  }

  function mapReadoutPosition(workspace, tip, candidates, avoid = []) {
    const view = workspace.ownerDocument.defaultView;
    const area = workspace.getBoundingClientRect();
    const {offsetWidth: width, offsetHeight: height} = tip;
    const gap = 8;
    const reserved = [...workspace.querySelectorAll('.map-zoom, .map-key, .workspace-header, .drawer-toggle')]
      .map(node => node.getBoundingClientRect()).concat(avoid).filter(rect => rect.width && rect.height);
    const overlaps = (x, y, rect) => x < rect.right + gap && x + width > rect.left - gap
      && y < rect.bottom + gap && y + height > rect.top - gap;
    const fits = ([x, y]) => x >= Math.max(0, area.left) + gap && y >= Math.max(0, area.top) + gap
      && x + width <= Math.min(area.right, view.innerWidth) - gap
      && y + height <= Math.min(area.bottom, view.innerHeight) - gap
      && !reserved.some(rect => overlaps(x, y, rect));

    const direct = candidates.find(fits);
    if (direct) return direct;

    const nearby = [];
    for (const [x, y] of candidates) {
      for (const rect of reserved.filter(rect => overlaps(x, y, rect))) {
        for (const position of [[x, rect.top - height - gap], [rect.left - width - gap, y],
          [rect.right + gap, y], [x, rect.bottom + gap]]) {
          if (fits(position)) nearby.push({position, distance: Math.hypot(position[0] - x, position[1] - y)});
        }
      }
    }
    return d3.least(nearby, item => item.distance)?.position;
  }

  function createChartReadout(chart, svg, className, {pinBesideChart = false} = {}) {
    const workspace = chart.closest('.map-workspace');
    const drawer = workspace?.querySelector('.analysis-drawer');
    const sheet = workspace?.querySelector('.analysis-panels');
    const view = chart.ownerDocument.defaultView;
    const tip = d3.select(workspace ?? chart).append('div').attr('class', className + ' chart-readout')
      .classed('chart-readout-floating', !!workspace).attr('role', 'tooltip').attr('hidden', true);
    let anchor = null;

    function hide() {
      anchor = null;
      tip.attr('hidden', true);
    }

    function place() {
      if (!anchor) return;
      const matrix = svg.getScreenCTM();
      if (!matrix || !chart.getClientRects().length) return tip.attr('hidden', true);
      const point = new view.DOMPoint(...(anchor.pointer ?? [anchor.x, anchor.y])).matrixTransform(matrix);
      const frame = chart.getBoundingClientRect();
      const sheetBox = sheet?.getBoundingClientRect();
      const clip = sheetBox?.height ? sheetBox : drawer?.getBoundingClientRect() ?? frame;
      if (point.y < Math.max(0, clip.top) || point.y > Math.min(view.innerHeight, clip.bottom)) return tip.attr('hidden', true);
      tip.attr('hidden', null);
      const gap = 12;
      const width = tip.node().offsetWidth;
      const height = tip.node().offsetHeight;
      if (!workspace) {
        const x = Math.max(0, Math.min(point.x - frame.left - width / 2, frame.width - width));
        tip.style('left', x + chart.scrollLeft + 'px').style('top', point.y - frame.top - height - gap + 'px');
        return;
      }
      function around({left, right, top, bottom}) {
        const x = Math.max(left + gap, Math.min(point.x - width / 2, right - width - gap));
        const y = Math.max(top + gap, Math.min(point.y - height / 2, bottom - height - gap));
        return [[point.x + gap, y], [point.x - width - gap, y],
          [x, point.y - height - gap], [x, point.y + gap]]
          .filter(([px, py]) => px >= left + gap && py >= top + gap
            && px + width <= right - gap && py + height <= bottom - gap);
      }
      const viewport = {left: 0, right: view.innerWidth, top: 0, bottom: view.innerHeight};
      if (pinBesideChart && anchor.pinned && !anchor.pointer) {
        const x = Math.max(gap, Math.min(point.x - width / 2, viewport.right - width - gap));
        const y = Math.max(gap, Math.min(point.y - height / 2, viewport.bottom - height - gap));
        const beside = sheetBox?.height ? [x, clip.top - height - gap] : [clip.left - width - gap, y];
        const position = mapReadoutPosition(workspace, tip.node(), [beside], [clip]);
        if (position) {
          tip.style('left', position[0] + 'px').style('top', position[1] + 'px');
          return;
        }
      }
      const visibleChart = {left: Math.max(0, frame.left, clip.left), right: Math.min(viewport.right, frame.right, clip.right),
        top: Math.max(0, frame.top, clip.top), bottom: Math.min(viewport.bottom, frame.bottom, clip.bottom)};
      const position = mapReadoutPosition(workspace, tip.node(), [...around(visibleChart), ...around(viewport)],
        [new view.DOMRect(point.x, point.y, 1, 1)]);
      if (!position) return tip.attr('hidden', true);
      tip.style('left', position[0] + 'px').style('top', position[1] + 'px');
    }

    function show(date, rows, x, y, pinned = false, pointer) {
      anchor = {x, y, pinned, pointer};
      tip.attr('hidden', null).attr('role', pinned ? 'status' : 'tooltip')
        .classed('is-pinned', pinned).html('');
      tip.append('time').text(date);
      tip.selectAll('.chart-readout-row').data(rows).join('div').attr('class', 'chart-readout-row').each(function (item) {
        const row = d3.select(this);
        if (item.label) row.append(item.bold ? 'strong' : 'span').text(item.label);
        row.append('span').text(item.value);
      });
      place();
    }

    view.addEventListener('scroll', place, true);
    view.addEventListener('resize', place);
    workspace?.addEventListener('map-layout', place);
    return {show, hide, remove() {
      view.removeEventListener('scroll', place, true);
      view.removeEventListener('resize', place);
      workspace?.removeEventListener('map-layout', place);
      tip.remove();
    }};
  }

  root.pm25AnalysisData = {createHourlyAnalysis, stationHours, highPeriods, hourlyChanges, synchronization,
    createChartReadout, mapReadoutPosition};
  root.pm25Motion = {enabled: motionEnabled, fade, disclose};
})(window);
