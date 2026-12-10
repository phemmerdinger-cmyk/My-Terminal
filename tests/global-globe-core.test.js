const { test } = require("node:test");
const assert = require("node:assert/strict");
const globe = require("../public/global-globe-core");

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≈ ${expected}`);

test("the selected location projects to the center and its antipode is behind the globe", () => {
  const basis = globe.view(35.68, 139.65);
  const tokyo = globe.project(35.68, 139.65, basis);
  near(tokyo.x, 0);
  near(tokyo.y, 0);
  near(tokyo.z, 1);
  near(globe.project(-35.68, 139.65 - 180, basis).z, -1);
});

test("globe texture sampling and market markers use the same coordinates", () => {
  const basis = globe.view(22, -35);
  for (const target of [[40.71, -74.01], [51.51, -0.13], [-23.55, -46.63]]) {
    const p = globe.project(...target, basis);
    assert.ok(p.z > 0);
    const coordinates = globe.coordinates(p.x, p.y, p.z, basis);
    near(coordinates[0], target[0]);
    near(coordinates[1], target[1]);
  }
});

test("rotation wraps the antimeridian and keeps the poles usable", () => {
  assert.deepEqual(globe.pan(75, 175, 20, 15), [80, -170]);
  assert.deepEqual(globe.pan(-75, -175, -20, -15), [-80, 170]);
});

test("country picking reads the front surface and ignores taps outside the sphere", () => {
  const raster = { width: 4, height: 2, data: new Uint8Array(4 * 2 * 4) };
  raster.data[globe.rasterOffset(0, 0, 4, 2)] = 42;
  const basis = globe.view(0, 0);
  assert.equal(globe.countryAt(0, 0, basis, raster), 42);
  assert.equal(globe.countryAt(1, 1, basis, raster), 0);
});

test("the directory has unique locations, valid zones, and sourced data only", () => {
  const { countries } = require("../public/global-countries.json");
  assert.equal(countries.length, 250);
  assert.equal(new Set(countries.map((entry) => entry.id)).size, countries.length);
  assert.equal(new Set(countries.map((entry) => entry.code)).size, countries.length);
  const country = (code) => countries.find((entry) => entry.code === code);
  assert.equal(country("US").market.symbol, "^GSPC");
  assert.equal(country("PE").market.type, "etf");
  assert.ok(country("TZ").metrics.gdp[0] > 0);
  assert.equal(country("AQ").metrics, undefined);
  for (const entry of countries) {
    assert.ok(Math.abs(entry.lat) <= 90 && Math.abs(entry.lon) <= 180);
    if (entry.zone) new Intl.DateTimeFormat("en", { timeZone: entry.zone });
    if (entry.market) assert.match(entry.market.symbol, /^[A-Z0-9.^=-]{1,12}$/);
    for (const [value, year] of Object.values(entry.metrics || {})) {
      assert.ok(Number.isFinite(value) && Number.isInteger(year) && year >= 1960);
    }
  }
});

test("country search matches accents, codes, and capital cities", () => {
  const country = { code: "AX", name: "Åland Islands", capital: "Mariehamn" };
  assert.equal(globe.countryMatches(country, "aland"), true);
  assert.equal(globe.countryMatches(country, "ax"), true);
  assert.equal(globe.countryMatches(country, "Mariehamn"), true);
  assert.equal(globe.countryMatches(country, "denmark"), false);
});
