(function (root) {
  'use strict';

  const number = d3.format('.1f');
  const unit = 'μg/m³';
  const missingColor = '#acb4b6';
  const worldSize = 512;
  const maxZoom = 19;
  const styleUrl = 'https://tiles.openfreemap.org/styles/liberty';

  function normalizeBoundary(feature) {
    const {geometry} = feature;
    const multi = geometry.type === 'MultiPolygon';
    const polygons = multi ? geometry.coordinates : [geometry.coordinates];
    const coordinates = polygons.map(rings => rings.map((ring, index) => {
      const clockwise = ring.slice(1).reduce((area, p, i) => area + ring[i][0] * p[1] - p[0] * ring[i][1], 0) < 0;
      return clockwise === (index === 0) ? ring : ring.slice().reverse();
    }));
    return {...feature, geometry: {...geometry, coordinates: multi ? coordinates : coordinates[0]}};
  }

  function dailyAverages(validRows, startDate, endDate) {
    const period = validRows.filter(row => row.date >= startDate && row.date <= endDate);
    const byStation = d3.group(period, row => row.stationId);
    const byDate = d3.rollup(period, rows => new Set(rows.map(row => row.stationId)).size, row => row.date);
    const common = new Set([...byDate].filter(([, count]) => count === byStation.size).map(([date]) => date));
    return new Map([...byStation].map(([id, rows]) => [id, d3.mean(rows.filter(row => common.has(row.date)), row => row.pm25)]));
  }

  function mountStationMap(container, {filters, stations, daily, hourly, boundary, cityBoundary, previewDates, chooseComparison, clearHour, roads = []}) {
    const validRows = daily.filter(row => Number.isInteger(row.validHours) && row.validHours >= 20 && row.validHours <= 24
      && Number.isFinite(row.pm25) && row.pm25 >= 0);
    const hourlyValues = new Map(hourly.map(row => [[row.stationId, row.date, row.hour].join('|'), row.pm25]));
    const maximum = Math.max(50, Math.ceil((d3.max(hourly, row => row.pm25) ?? 0) / 50) * 50);
    const purple = d3.interpolateRgbBasis(['#f4eaff', '#cf9df5', '#9a52d1', '#681fa0', '#431064']);
    const color = d3.scaleSequential(t => purple(t ** .63)).domain([0, maximum]).clamp(true);
    const projection = d3.geoMercator().precision(.1);
    const path = d3.geoPath(projection);
    const districts = boundary.features.map(normalizeBoundary);
    const collection = {type: 'FeatureCollection', features: districts};
    const city = normalizeBoundary(cityBoundary);
    const panel = d3.select(container).classed('tianjin-map', true);
    const workspace = container.closest('.map-workspace');
    const panels = workspace.querySelector('.analysis-panels');
    const hourlyDrawer = workspace.querySelector('.hourly-drawer');
    const rightDrawer = workspace.querySelector('.analysis-drawer');
    const frame = panel.append('div').attr('class', 'map-frame');
    const basemap = frame.append('div').attr('class', 'street-basemap').attr('aria-hidden', 'true');
    const svg = frame.append('svg').attr('class', 'map-overlay').attr('role', 'group').attr('tabindex', 0)
      .attr('aria-label', '天津站点地图，滚轮或加减键缩放，拖动或方向键移动');
    const defs = svg.append('defs');
    const cityClip = defs.append('clipPath').attr('id', 'tianjin-station-glows').append('path').datum(city);
    const glows = defs.selectAll('radialGradient').data(stations).join('radialGradient')
      .attr('id', item => 'station-glow-' + item.id);
    glows.selectAll('stop').data([[0, .54], [.28, .40], [.61, .18], [1, 0]]).join('stop')
      .attr('offset', stop => stop[0]).attr('stop-opacity', stop => stop[1]).attr('stop-color', 'currentColor');
    const boundaryLayer = svg.append('g').attr('class', 'map-districts');
    const shapes = boundaryLayer.selectAll('path').data(districts).join('path').attr('class', 'map-area');
    const localRoads = svg.append('g').attr('class', 'local-road-layer').attr('aria-hidden', 'true');
    const roadGroups = d3.groups(roads, road => road[0]);
    const roadPaths = localRoads.selectAll('path').data(roadGroups).join('path')
      .attr('class', ([type]) => 'local-road road-' + type);
    const localLabels = svg.append('g').attr('class', 'local-road-labels').attr('aria-hidden', 'true');
    const halos = svg.append('g').attr('class', 'map-halos').attr('clip-path', 'url(#tianjin-station-glows)')
      .attr('aria-hidden', 'true').selectAll('circle').data(stations).join('circle')
      .attr('fill', item => 'url(#station-glow-' + item.id + ')');
    const cityOutline = svg.append('path').datum(city).attr('class', 'map-city-outline').attr('aria-hidden', 'true');
    const districtLabels = svg.append('g').attr('class', 'map-district-labels').attr('aria-hidden', 'true')
      .selectAll('text').data([...districts].sort((a, b) => d3.geoArea(b) - d3.geoArea(a))).join('text').attr('class', 'map-district-label')
      .attr('text-anchor', 'middle').attr('dominant-baseline', 'central').text(item => item.properties.fullname);
    const points = svg.append('g');
    const markers = points.selectAll('.map-station').data(stations).join('g').attr('class', 'map-station')
      .attr('tabindex', 0).attr('role', 'button').attr('data-station', station => station.id);
    markers.append('circle').attr('r', 17).attr('fill', 'transparent');
    markers.append('line').attr('class', 'station-leader');
    markers.append('circle').attr('class', 'map-dot').attr('r', 8);
    const badges = markers.append('g').attr('class', 'station-badge');
    badges.append('rect').attr('width', 101).attr('height', 32).attr('rx', 16);
    badges.append('text').attr('class', 'map-label').attr('x', 11).attr('y', 16)
      .attr('dominant-baseline', 'central').text(item => item.name);
    badges.append('text').attr('class', 'map-value').attr('x', 90).attr('y', 16)
      .attr('text-anchor', 'end').attr('dominant-baseline', 'central');

    const motion = root.pm25Motion;
    const popup = frame.append('div').attr('class', 'station-popup').attr('role', 'group').attr('hidden', true).property('inert', true);
    let dismissedStation = null;
    let popupStation = null;
    popup.selectAll('button').data(['对比A', '对比B']).join('button')
      .attr('type', 'button').text(label => label)
      .on('click', (_, label) => {
        dismissedStation = filters.getState().stationId;
        hidePopup();
        chooseComparison(dismissedStation, label === '对比A' ? 0 : 1);
      });
    const toolbar = frame.append('div').attr('class', 'map-zoom').attr('aria-label', '地图视野');
    const zoomIn = toolbar.append('button').attr('type', 'button').attr('class', 'map-zoom-in').attr('aria-label', '放大地图');
    const zoomOut = toolbar.append('button').attr('type', 'button').attr('class', 'map-zoom-out').attr('aria-label', '缩小地图');
    const reset = toolbar.append('button').attr('type', 'button').attr('class', 'map-zoom-reset')
      .attr('aria-label', '复位地图').attr('title', '复位地图');
    const legend = frame.append('div').attr('class', 'map-key').attr('aria-label', '地图浓度图例');
    const reading = legend.append('strong').attr('class', 'map-preview-date');
    const scale = legend.append('div').attr('class', 'map-key-scale');
    scale.append('span').text('0');
    const swatches = d3.range(9).map(index => color(maximum * index / 8));
    scale.append('i').attr('class', 'map-gradient').style('background', 'linear-gradient(90deg,' + swatches.join(',') + ')');
    scale.append('span').text(maximum + ' ' + unit);
    const clear = legend.append('button').attr('type', 'button').attr('class', 'map-clear-hour').attr('hidden', true).text('退出小时查看');
    clear.on('click', clearHour);
    const attribution = frame.append('div').attr('class', 'map-attribution');
    const streetAttribution = attribution.append('span').attr('hidden', true);
    streetAttribution.append('a').attr('href', 'https://openfreemap.org/').attr('target', '_blank').attr('rel', 'noopener').text('OpenFreeMap');
    streetAttribution.append('span').text(' © ');
    streetAttribution.append('a').attr('href', 'https://openmaptiles.org/').attr('target', '_blank').attr('rel', 'noopener').text('OpenMapTiles');
    streetAttribution.append('span').text('　');
    attribution.append('a').attr('href', 'https://www.openstreetmap.org/copyright').attr('target', '_blank').attr('rel', 'noopener').text('© OpenStreetMap');
    attribution.append('span').text('　');
    attribution.append('a').attr('href', 'https://geojson.cn/data/atlas/china').attr('target', '_blank').attr('rel', 'noopener').text('区界 GeoJSON.CN');
    const notice = frame.append('span').attr('class', 'street-availability').attr('role', 'status').attr('hidden', true);

    let base;
    let online = false;
    let width = 0;
    let height = 0;
    let zoomBase = 0;
    let transform = d3.zoomIdentity;
    let atHome = true;
    let preview = {date: null, hour: null, pinned: false};
    let mapValues = new Map();
    let projectedRoads = [];
    let focus = [0, 0];
    let requestedScale;

    function viewport() {
      if (panels.hidden) return {left: 0, right: width, bottom: height};
      if (panels.offsetWidth > width * .7) return {left: 0, right: width, bottom: panels.offsetTop - 12};
      return {left: hourlyDrawer.offsetLeft + hourlyDrawer.offsetWidth + 13,
        right: rightDrawer.offsetLeft - 13, bottom: height};
    }

    function toZoom(scale) {
      return Math.log2(scale * 2 * Math.PI / worldSize);
    }

    function syncBasemap() {
      base?.jumpTo({
        center: projection.invert(transform.invert([width / 2, height / 2])),
        zoom: zoomBase + Math.log2(transform.k),
      });
    }

    function updateNotice() {
      const [longitude, latitude] = projection.invert(transform.invert(focus));
      const insideRoadArea = roads.length && longitude >= 116.92 && longitude <= 117.43 && latitude >= 38.88 && latitude <= 39.20;
      const show = !online && zoomBase + Math.log2(transform.k) >= 13;
      notice.attr('hidden', show ? null : true)
        .text(insideRoadArea ? '本地街道' : '街道底图需联网');
    }

    function drawRoadLabels(k) {
      if (online || k < 14) {
        localLabels.selectAll('text').remove();
        return;
      }
      const used = new Set();
      const occupied = new Set();
      const labels = [];
      for (const {name, points: coordinates} of projectedRoads) {
        if (!name || used.has(name)) continue;
        const [x, y] = transform.apply(coordinates[Math.floor(coordinates.length / 2)]);
        if (x < 45 || x > width - 45 || y < 25 || y > height - 20) continue;
        const key = Math.floor(x / 115) + '|' + Math.floor(y / 48);
        if (occupied.has(key)) continue;
        occupied.add(key);
        used.add(name);
        labels.push({name, x, y});
      }
      localLabels.selectAll('text').data(labels, item => item.name).join('text')
        .attr('x', item => item.x).attr('y', item => item.y).text(item => item.name);
    }

    function hidePopup() {
      if (!popupStation) return;
      popupStation = null;
      motion.disclose(popup.node(), false);
    }

    function positionPopup() {
      const selected = stations.find(item => item.id === filters.getState().stationId);
      if (!selected || !popupStation) return;
      const [x, y] = transform.apply(projection(selected.coordinates));
      const limits = viewport();
      const popupWidth = popup.node().offsetWidth;
      const popupHeight = popup.node().offsetHeight;
      if (x < limits.left || x > limits.right || y < 0 || y > limits.bottom) {
        popup.classed('is-offscreen', true);
        return;
      }
      popup.classed('is-offscreen', false);
      const header = workspace.querySelector('.workspace-header').getBoundingClientRect();
      const top = x < header.right ? header.bottom + 10 : 12;
      const px = Math.max(limits.left + 6, Math.min(x - popupWidth / 2, limits.right - popupWidth - 6));
      const py = Math.max(12, Math.min(y - popupHeight - 18 >= top ? y - popupHeight - 18 : y + 22, limits.bottom - popupHeight - 12));
      popup.style('left', px + 'px').style('top', py + 'px');
    }

    function positionLayers() {
      const level = zoomBase + Math.log2(transform.k);
      panel.attr('data-zoom', level.toFixed(2)).classed('map-street-level', level >= 13.5);
      boundaryLayer.attr('transform', transform);
      localRoads.attr('transform', transform);
      cityOutline.attr('transform', transform);
      cityClip.attr('transform', transform);
      drawRoadLabels(level >= 14 ? transform.k : 0);
      updateNotice();
      const {left: mapLeft, right, bottom} = viewport();
      const positions = new Map(stations.map(item => [item.id, transform.apply(projection(item.coordinates))]));
      const baseRadius = width <= 980 ? 66 : 112;
      const visibleSpan = Math.min(right - mapLeft, bottom);
      const radiusLimit = Math.max(baseRadius, visibleSpan * .8);
      const radius = Math.min(baseRadius * transform.k, radiusLimit);
      halos.attr('cx', item => positions.get(item.id)[0]).attr('cy', item => positions.get(item.id)[1]).attr('r', radius);
      const occupied = [...positions.values()].map(([x, y]) => [x - 9, y - 9, 18, 18]);
      const offsets = [-16, -52, 20, -88, 56, -124, 92]
        .flatMap(y => [[12, y], [-113, y], [-50, y]]);
      markers.each(function (station) {
        const [x, y] = positions.get(station.id);
        const marker = d3.select(this).attr('transform', 'translate(' + [x, y] + ')');
        const visible = x >= mapLeft && x <= right && y >= 0 && y <= bottom;
        const fits = ([dx, dy]) => {
          const left = x + dx;
          const top = y + dy;
          return left >= mapLeft + 5 && left + 101 <= right - 5 && top >= 5 && top + 32 <= bottom - 5
            && occupied.every(([ox, oy, ow, oh]) => left + 104 < ox || left > ox + ow || top + 35 < oy || top > oy + oh);
        };
        const offset = visible ? offsets.find(fits) : null;
        marker.select('.station-badge').attr('display', offset ? null : 'none');
        marker.select('.station-leader').attr('display', offset ? null : 'none');
        if (!offset) return;
        const [dx, dy] = offset;
        occupied.push([x + dx - 2, y + dy - 2, 105, 36]);
        marker.select('.station-badge').attr('transform', 'translate(' + offset + ')');
        marker.select('.station-leader').attr('x2', Math.max(dx, Math.min(0, dx + 101)))
          .attr('y2', Math.max(dy, Math.min(0, dy + 32)));
      });
      districtLabels.each(function (item) {
        const [x, y] = transform.apply(projection(item.properties.centroid ?? item.properties.center));
        const half = 5 + item.properties.fullname.length * 6;
        const overlaps = occupied.some(([ox, oy, ow, oh]) => x + half > ox && x - half < ox + ow && y + 9 > oy && y - 9 < oy + oh);
        if (level >= 12.5 || overlaps) {
          this.setAttribute('display', 'none');
        } else {
          occupied.push([x - half, y - 9, half * 2, 18]);
          this.removeAttribute('display');
          this.setAttribute('transform', 'translate(' + [x, y] + ')');
        }
      });
      positionPopup();
      zoomIn.property('disabled', level >= maxZoom - .01);
      zoomOut.property('disabled', transform.k <= .001 + zoom.scaleExtent()[0]);
      syncBasemap();
    }

    const zoom = d3.zoom().duration(motion.enabled() ? 280 : 0).filter(event => !event.button).on('zoom', event => {
      if (event.sourceEvent) atHome = false;
      transform = event.transform;
      positionLayers();
    });
    svg.call(zoom);

    function centerAt(coordinates, level) {
      const [px, py] = projection(coordinates);
      const [min, max] = zoom.scaleExtent();
      const k = Math.max(min, Math.min(2 ** (level - zoomBase), max));
      svg.call(zoom.transform, d3.zoomIdentity.translate(focus[0] - px * k, focus[1] - py * k).scale(k));
    }

    function resize() {
      const [w, h] = [frame.node().clientWidth, frame.node().clientHeight];
      if (!w || !h) return;
      const previous = width && projection.invert(transform.invert(focus));
      const level = zoomBase + Math.log2(transform.k);
      svg.interrupt();
      width = w;
      height = h;
      const bounds = viewport();
      const top = bounds.bottom < height * .73 ? 86 : 105;
      const bottom = Math.max(top + 120, bounds.bottom - 55);
      focus = [(bounds.left + bounds.right) / 2, (top + bottom) / 2];
      svg.attr('viewBox', [0, 0, width, height].join(' '));
      projection.fitExtent([[bounds.left + 18, top], [bounds.right - 18, bottom]], collection);
      zoomBase = toZoom(projection.scale());
      zoom.extent([[0, 0], [width, height]]).scaleExtent([.65, 2 ** Math.max(1, maxZoom - zoomBase)]);
      shapes.attr('d', path);
      cityOutline.attr('d', path);
      cityClip.attr('d', path);
      projectedRoads = roads.map(([type, name, coordinates]) => ({type, name, points: coordinates.map(projection)}));
      const groups = new Map(d3.groups(projectedRoads, road => road.type));
      roadPaths.attr('d', ([type]) => groups.get(type).map(road =>
        'M' + road.points.map(point => point.map(value => value.toFixed(2)).join(',')).join('L')).join(''));
      base?.resize();
      if (atHome || !previous) svg.call(zoom.transform, d3.zoomIdentity);
      else centerAt(previous, level);
    }

    function animateCamera(action, ...args) {
      svg.interrupt();
      if (!motion.enabled()) {
        svg.call(action, ...args);
        return null;
      }
      return svg.transition().duration(280).ease(d3.easeCubicOut).call(action, ...args);
    }

    function changeZoom(factor) {
      atHome = false;
      const [min, max] = zoom.scaleExtent();
      const target = Math.max(min, Math.min(max, (requestedScale ?? transform.k) * factor));
      const transition = animateCamera(zoom.scaleTo, target, focus);
      if (transition) {
        requestedScale = target;
        transition.on('end.target interrupt.target cancel.target', () => { requestedScale = undefined; });
      }
    }

    zoomIn.on('click', () => changeZoom(2));
    zoomOut.on('click', () => changeZoom(.5));
    reset.on('click', () => {
      atHome = true;
      animateCamera(zoom.transform, d3.zoomIdentity, focus);
    });
    svg.on('keydown.map', event => {
      if (event.target !== svg.node()) return;
      const moves = {ArrowLeft: [45, 0], ArrowRight: [-45, 0], ArrowUp: [0, 45], ArrowDown: [0, -45]};
      if (event.key === '+' || event.key === '=') changeZoom(2);
      else if (event.key === '-') changeZoom(.5);
      else if (moves[event.key]) {
        atHome = false;
        animateCamera(zoom.translateBy, ...moves[event.key].map(value => value / transform.k));
      } else return;
      event.preventDefault();
    });

    function choose(item) {
      const selection = filters.getState();
      if (selection.stationId === item.id && dismissedStation === item.id) {
        dismissedStation = null;
        render(selection);
        return;
      }
      dismissedStation = null;
      filters.setStation(selection.stationId === item.id ? null : item.id);
    }

    markers.on('click', (_, item) => choose(item)).on('keydown', (event, item) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      choose(item);
    });

    function render(selection) {
      const date = preview.date ?? (selection.startDate === selection.endDate ? selection.startDate : null);
      const hourlyMode = date !== null && Number.isInteger(preview.hour);
      mapValues = hourlyMode ? new Map(stations.map(item => [item.id, hourlyValues.get([item.id, date, preview.hour].join('|'))]))
        : dailyAverages(validRows, date ?? selection.startDate, date ?? selection.endDate);
      const label = hourlyMode ? date.slice(5) + ' ' + String(preview.hour).padStart(2, '0') + ':00 小时浓度'
        : date ? date.slice(5) + ' 日均浓度' : '区间平均日均浓度';
      reading.text(label);
      clear.attr('hidden', preview.pinned ? null : true);
      const readingColor = item => mapValues.get(item.id) == null ? missingColor : color(mapValues.get(item.id));
      glows.attr('color', readingColor);
      halos.attr('visibility', item => mapValues.get(item.id) == null ? 'hidden' : null);
      markers.attr('aria-pressed', item => item.id === selection.stationId)
        .attr('data-value', item => mapValues.get(item.id) ?? null)
        .attr('aria-label', item => item.name + '，' + (mapValues.get(item.id) == null ? '缺测' : number(mapValues.get(item.id)) + '微克每立方米'));
      markers.select('.map-dot').attr('fill', readingColor);
      badges.select('.map-value').text(item => mapValues.get(item.id) == null ? '—' : number(mapValues.get(item.id)));

      const selected = stations.find(item => item.id === selection.stationId);
      if (!selected) dismissedStation = null;
      const showPopup = selected && selected.id !== dismissedStation;
      if (!showPopup) {
        hidePopup();
        return;
      }
      popup.attr('aria-label', selected.name + '对比选项');
      if (popupStation !== selected.id) {
        const switching = popupStation !== null;
        popupStation = selected.id;
        if (switching) motion.fade(popup.node(), 160);
        else motion.disclose(popup.node(), true);
      }
      positionPopup();
    }

    const observer = new ResizeObserver(resize);
    observer.observe(frame.node());
    workspace.addEventListener('map-layout', resize);
    filters.subscribe(render);
    previewDates.on('change.map', (date, hour, pinned) => {
      preview = {date, hour, pinned};
      render(filters.getState());
    });

    function startBasemap(style) {
      if (!root.maplibregl) return;
      try {
        base = new root.maplibregl.Map({
          container: basemap.node(), style, interactive: false, attributionControl: false,
          fadeDuration: 0, renderWorldCopies: false,
          center: [117.2, 39.12], zoom: 8, maxZoom,
        });
        base.on('idle', () => {
          if (online || !base.getSource('openmaptiles')
              || !base.querySourceFeatures('openmaptiles', {sourceLayer: 'transportation'}).length) return;
          online = true;
          panel.classed('has-streets', true);
          streetAttribution.attr('hidden', null);
          notice.attr('hidden', true);
          drawRoadLabels(0);
        });
        base.on('error', () => {});
        if (width) syncBasemap();
      } catch {
        base = null;
      }
    }

    fetch(styleUrl, {signal: AbortSignal.timeout(8000)})
      .then(response => {
        if (!response.ok) throw new Error('Street map unavailable');
        return response.json();
      })
      .then(startBasemap).catch(() => {});
    resize();
  }

  root.mountTianjinStationMap = mountStationMap;
})(window);
