(function (root) {
  'use strict';

  function normalizeBoundary(feature) {
    const {geometry} = feature;
    const multi = geometry.type === 'MultiPolygon';
    const polygons = multi ? geometry.coordinates : [geometry.coordinates];
    const coordinates = polygons.map(rings => rings.map((ring, index) => {
      const clockwise = ring.slice(1).reduce((area, point, i) =>
        area + ring[i][0] * point[1] - point[0] * ring[i][1], 0) < 0;
      return clockwise === (index === 0) ? ring : ring.slice().reverse();
    }));
    return {...feature, geometry: {...geometry, coordinates: multi ? coordinates : coordinates[0]}};
  }

  function createDistrictData({boundary, cityBoundary, sample, locations, observations, supplements}) {
    const [startDate, endDate] = sample.domain;
    const stations = sample.stations.map(({id}) => ({id, coordinates: locations[id]}))
      .filter(station => station.coordinates?.every(Number.isFinite));
    const stationIds = new Set(stations.map(({id}) => id));
    const districts = boundary.features.map(normalizeBoundary).map(feature => ({
      id: String(feature.properties.code),
      name: feature.properties.fullname,
      coordinates: feature.properties.centroid ?? feature.properties.center,
      feature,
    }));

    const sources = new Map(districts.map(district => {
      const local = stations.filter(station => d3.geoContains(district.feature, station.coordinates));
      const nearby = stations.map(station => ({
        id: station.id,
        distance: Math.max(d3.geoDistance(district.coordinates, station.coordinates), 1e-8),
      })).sort((first, second) => first.distance - second.distance);
      return [district.id, {local, nearby}];
    }));

    const byHour = new Map();
    for (const row of [...observations, ...supplements]) {
      if (!row || !stationIds.has(row.stationId) || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
          || row.date < startDate || row.date > endDate || !Number.isInteger(row.hour) || row.hour < 0 || row.hour > 23
          || !Number.isFinite(row.pm25) || row.pm25 < 0) continue;
      const key = row.date + '|' + row.hour;
      if (!byHour.has(key)) byHour.set(key, {date: row.date, hour: row.hour, readings: new Map()});
      const {readings} = byHour.get(key);
      if (!readings.has(row.stationId)) readings.set(row.stationId, row.pm25);
    }

    const hourly = [];
    for (const {date, hour, readings} of byHour.values()) {
      for (const {id: districtId} of districts) {
        const {local, nearby} = sources.get(districtId);
        let pm25 = d3.mean(local, station => readings.get(station.id));
        const estimated = pm25 === undefined;
        if (estimated) {
          const nearest = nearby.filter(station => readings.has(station.id)).slice(0, 3);
          const totalWeight = d3.sum(nearest, station => 1 / station.distance ** 2);
          if (!totalWeight) continue;
          pm25 = d3.sum(nearest, station => readings.get(station.id) / station.distance ** 2) / totalWeight;
        }
        hourly.push({districtId, date, hour, pm25, estimated});
      }
    }
    const daily = d3.groups(hourly, row => row.districtId, row => row.date).flatMap(([districtId, days]) =>
      days.map(([date, rows]) => ({
        districtId, date, validHours: rows.length,
        pm25: rows.length >= 20 ? d3.mean(rows, row => row.pm25) : null,
      })));
    return {districts, hourly, daily, cityBoundary: normalizeBoundary(cityBoundary)};
  }

  root.createPm25DistrictData = createDistrictData;
})(window);
