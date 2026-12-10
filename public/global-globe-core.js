/* Orthographic projection shared by the geographic globe and its market markers. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MDGlobalGlobeCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const radians = Math.PI / 180;
  const degrees = 180 / Math.PI;

  function view(latitude, longitude) {
    const lat = latitude * radians, lon = longitude * radians;
    const a = Math.sin(lat), b = Math.cos(lat), c = Math.sin(lon), d = Math.cos(lon);
    return { east: [-c, d, 0], north: [-a * d, -a * c, b], front: [b * d, b * c, a] };
  }

  function project(latitude, longitude, basis) {
    const lat = latitude * radians, lon = longitude * radians;
    const v = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
    const dot = (axis) => v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
    return { x: dot(basis.east), y: -dot(basis.north), z: dot(basis.front) };
  }

  function coordinates(x, y, z, { east, north, front }, result = []) {
    const worldX = east[0] * x - north[0] * y + front[0] * z;
    const worldY = east[1] * x - north[1] * y + front[1] * z;
    const worldZ = east[2] * x - north[2] * y + front[2] * z;
    result[0] = Math.asin(Math.max(-1, Math.min(1, worldZ))) * degrees;
    result[1] = Math.atan2(worldY, worldX) * degrees;
    return result;
  }

  function pan(latitude, longitude, deltaLatitude, deltaLongitude) {
    return [
      Math.max(-80, Math.min(80, latitude + deltaLatitude)),
      (((longitude + deltaLongitude + 180) % 360) + 360) % 360 - 180,
    ];
  }

  function rasterOffset(latitude, longitude, width, height) {
    const x = Math.max(0, Math.min(width - 1, Math.floor((longitude + 180) / 360 * width)));
    const y = Math.max(0, Math.min(height - 1, Math.floor((90 - latitude) / 180 * height)));
    return (y * width + x) * 4;
  }

  function countryAt(x, y, basis, raster) {
    const depth = 1 - x * x - y * y;
    if (!raster || depth < 0) return 0;
    const [lat, lon] = coordinates(x, y, Math.sqrt(depth), basis);
    return raster.data[rasterOffset(lat, lon, raster.width, raster.height)];
  }

  function countryMatches(country, query) {
    const normalize = (text) => String(text || "").normalize("NFD").replace(/\p{Mark}/gu, "").toLowerCase().trim();
    const match = normalize(query);
    return normalize(country.code) === match
      || [country.name, country.capital].some((text) => normalize(text).includes(match));
  }

  return { view, project, coordinates, pan, rasterOffset, countryAt, countryMatches };
});
