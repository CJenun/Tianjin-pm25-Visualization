(function (root) {
  'use strict';

  const width = 420;
  const height = 520;
  const minHours = 20;
  const missingColor = '#bdbdbd';
  const number = d3.format('.1f');
  const labelLeft = new Set(['3326A', '3327A']);
  const labelY = new Map([['2922A', 9]]);
  const districtLabelOffsets = [[0, 0], [0, 18], [0, -18], [-22, 0], [22, 0], [-22, 18], [22, 18],
    [-22, -18], [22, -18], [0, 36], [0, -36], [-30, 30], [30, 30]];

  function normalizeBoundary(feature) {
    const {geometry} = feature;
    const multi = geometry.type === 'MultiPolygon';
    const polygons = multi ? geometry.coordinates : [geometry.coordinates];
    function orient(ring, index) {
      let area = 0;
      for (let i = 1; i < ring.length; i++) {
        area += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
      }
      const clockwise = area < 0;
      return clockwise === (index === 0) ? ring : ring.slice().reverse();
    }
    const converted = polygons.map(rings => rings.map(orient));
    return {...feature, geometry: {...geometry, coordinates: multi ? converted : converted[0]}};
  }

  function summaries(stations, validRows, startDate, endDate) {
    const period = validRows.filter(row => row.date >= startDate && row.date <= endDate);
    const byStation = d3.group(period, row => row.stationId);
    const byDate = d3.rollup(period, rows => new Set(rows.map(row => row.stationId)).size, row => row.date);
    const available = stations.filter(station => byStation.has(station.id));
    const common = new Set([...byDate].filter(([, count]) => count === available.length).map(([date]) => date));
    return stations.map(station => {
      const rows = (byStation.get(station.id) ?? []).filter(row => common.has(row.date));
      return {...station, value: d3.mean(rows, row => row.pm25) ?? null, days: rows.length};
    });
  }

  function mountStationMap(container, {filters, stations, daily, boundary}) {
    const ids = new Set(stations.map(station => station.id));
    const validRows = daily.filter(row => ids.has(row.stationId) && row.validHours >= minHours && row.validHours <= 24
      && Number.isFinite(row.pm25) && row.pm25 >= 0);
    const max = d3.scaleLinear().domain([0, Math.max(10, d3.max(validRows, row => row.pm25) ?? 0)]).nice(4).domain()[1];
    const color = d3.scaleSequential(t => d3.interpolateBlues(.30 + t * .66)).domain([0, max]).clamp(true);
    const districts = boundary.features.map(normalizeBoundary);
    const projection = d3.geoMercator().fitExtent([[36, 18], [width - 36, height - 18]], {
      type: 'FeatureCollection', features: districts,
    });
    const districtPath = d3.geoPath(projection);
    const districtNames = districts.map(feature => ({
      feature,
      name: feature.properties.fullname,
      center: projection(feature.properties.centroid ?? feature.properties.center),
      area: districtPath.area(feature),
    })).sort((a, b) => b.area - a.area);

    const panel = d3.select(container).classed('tianjin-map', true);
    const frame = panel.append('div').attr('class', 'map-frame');
    const svg = frame.append('svg').attr('viewBox', `0 0 ${width} ${height}`).attr('role', 'group')
      .attr('aria-label', '天津监测站点与行政区地图，选择站点以更新图表');
    const shape = svg.append('g');
    shape.selectAll('path').data(districts).join('path')
      .attr('class', 'map-area').attr('d', districtPath)
      .append('title').text(feature => feature.properties.fullname);
    const districtLabels = svg.append('g').attr('aria-hidden', 'true').attr('pointer-events', 'none')
      .selectAll('text').data(districtNames).join('text').attr('class', 'map-district-label')
      .attr('text-anchor', 'middle').attr('dominant-baseline', 'central').text(item => item.name);
    const points = svg.append('g');
    const buttons = frame.append('div').attr('class', 'map-zoom').attr('aria-label', '地图缩放');
    const tip = frame.append('div').attr('class', 'map-tip').attr('role', 'tooltip').attr('hidden', true);
    const tipName = tip.append('strong');
    const tipDetail = tip.append('span');
    const key = panel.append('div').attr('class', 'map-key').attr('aria-label', '地图图例');
    key.append('span').text('平均日均浓度');
    key.append('span').text('0');
    key.append('i').attr('class', 'map-gradient').style('background', `linear-gradient(to right, ${color(0)}, ${color(max / 2)}, ${color(max)})`);
    key.append('span').text(`${max}μg/m³`);
    key.append('i').attr('class', 'map-missing');
    key.append('span').text('无可比数据');
    const ranking = panel.append('div').attr('class', 'map-ranking');
    ranking.append('h3').text('同期站点均值排行 · μg/m³');
    const rankingList = ranking.append('ol').attr('aria-label', '站点平均日均浓度排行');

    let transform = d3.zoomIdentity;
    function updatePositions() {
      const occupied = [];
      points.selectAll('.map-station').attr('transform', item => {
        const [x, y] = transform.apply(projection(item.coordinates));
        const labelWidth = 18 + item.name.length * 15;
        occupied.push(labelLeft.has(item.id)
          ? [x - labelWidth, y - 15, x + 12, y + 15]
          : [x - 12, y - 15, x + labelWidth, y + 19]);
        return `translate(${x},${y})`;
      });
      districtLabels.each(function (item) {
        const [x, y] = transform.apply(item.center);
        const halfWidth = item.name.length * 7 + 3;
        for (const [dx, dy] of districtLabelOffsets) {
          const cx = x + dx;
          const cy = y + dy;
          const box = [cx - halfWidth, cy - 9, cx + halfWidth, cy + 9];
          if (box[0] < 0 || box[1] < 0 || box[2] > width || box[3] > height
              || occupied.some(([left, top, right, bottom]) => box[0] < right && box[2] > left
                && box[1] < bottom && box[3] > top)) continue;
          const location = projection.invert(transform.invert([cx, cy]));
          if (!d3.geoContains(item.feature, location)) continue;
          occupied.push(box);
          this.removeAttribute('display');
          this.setAttribute('transform', `translate(${cx},${cy})`);
          return;
        }
        this.setAttribute('display', 'none');
      });
    }

    function hideTip() {
      tip.attr('hidden', true);
    }

    function showTip(event, item) {
      tipName.text(item.name);
      tipDetail.text(item.value === null ? '所选日期无可比数据' : `平均浓度${number(item.value)}μg/m³ · ${item.days}个有效日`);
      tip.attr('hidden', null);
      const box = frame.node().getBoundingClientRect();
      const mark = event.currentTarget.getBoundingClientRect();
      const left = (event.clientX ?? mark.left + mark.width / 2) - box.left;
      const top = (event.clientY ?? mark.top) - box.top;
      tip.style('left', `${Math.max(0, Math.min(left + 10, box.width - tip.node().offsetWidth))}px`)
        .style('top', `${Math.max(0, top - 10 - tip.node().offsetHeight)}px`);
    }

    const zoom = d3.zoom().extent([[0, 0], [width, height]]).scaleExtent([1, 5])
      .translateExtent([[0, 0], [width, height]])
      .filter(event => event.type === 'wheel' ? event.ctrlKey : !event.button)
      .on('zoom', event => {
        transform = event.transform;
        shape.attr('transform', transform);
        updatePositions();
        hideTip();
      });
    svg.call(zoom);
    buttons.append('button').attr('type', 'button').attr('aria-label', '放大地图').text('+')
      .on('click', () => svg.call(zoom.scaleBy, 1.5));
    buttons.append('button').attr('type', 'button').attr('aria-label', '缩小地图').text('−')
      .on('click', () => svg.call(zoom.scaleBy, 1 / 1.5));
    buttons.append('button').attr('type', 'button').text('复位地图')
      .on('click', () => svg.call(zoom.transform, d3.zoomIdentity));

    function choose(item) {
      const selected = filters.getState().stationId;
      filters.setStation(selected === item.id ? null : item.id);
    }

    const unsubscribe = filters.subscribe(selection => {
      const data = summaries(stations, validRows, selection.startDate, selection.endDate);
      const ordered = [...data].sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.name.localeCompare(b.name, 'zh-CN'));
      const rankingRows = rankingList.selectAll('li').data(ordered, item => item.id).join(enter => {
        const row = enter.append('li');
        const button = row.append('button').attr('type', 'button');
        button.append('span').attr('class', 'rank-name');
        button.append('strong').attr('class', 'rank-value');
        return row;
      }).order();
      rankingRows.select('button').attr('aria-pressed', item => item.id === selection.stationId)
        .attr('aria-label', item => item.value === null ? `${item.name}，无可比数据` : `${item.name}，平均${number(item.value)}微克每立方米`)
        .on('click', (_, item) => choose(item));
      rankingRows.select('.rank-name').text(item => item.name);
      rankingRows.select('.rank-value').text(item => item.value === null ? '—' : number(item.value));
      hideTip();
      const visible = data.filter(item => item.coordinates?.length === 2 && item.coordinates.every(Number.isFinite));
      const mapPoints = points.selectAll('.map-station').data(visible, item => item.id).join(enter => {
        const mark = enter.append('g').attr('class', 'map-station').attr('tabindex', 0).attr('role', 'button');
        mark.append('circle').attr('r', 16).attr('fill', 'transparent');
        mark.append('line').attr('class', 'map-leader');
        mark.append('circle').attr('class', 'map-dot').attr('r', 6.5);
        mark.append('text').attr('class', 'map-label').attr('dominant-baseline', 'central');
        return mark;
      });
      mapPoints.attr('data-station', item => item.id).attr('data-value', item => item.value)
        .attr('aria-pressed', item => item.id === selection.stationId)
        .attr('aria-label', item => item.value === null ? `${item.name}，无可比数据` : `${item.name}，${number(item.value)}微克每立方米`)
        .on('click', (_, item) => choose(item))
        .on('keydown', (event, item) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            choose(item);
          }
        })
        .on('pointerenter pointermove focus', showTip).on('pointerleave blur', hideTip);
      mapPoints.select('.map-dot').attr('fill', item => item.value === null ? missingColor : color(item.value));
      mapPoints.select('.map-leader').attr('x1', item => labelLeft.has(item.id) ? -7 : 7)
        .attr('x2', item => labelLeft.has(item.id) ? -11 : 11)
        .attr('y2', item => labelY.get(item.id) ?? 0);
      mapPoints.select('.map-label').attr('x', item => labelLeft.has(item.id) ? -14 : 14)
        .attr('y', item => labelY.get(item.id) ?? 0)
        .attr('text-anchor', item => labelLeft.has(item.id) ? 'end' : 'start').text(item => item.name);
      updatePositions();
    });

    return () => {
      unsubscribe();
      panel.selectAll('*').remove();
    };
  }

  root.mountTianjinStationMap = mountStationMap;
})(window);
