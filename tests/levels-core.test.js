"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), L = require("../public/levels-core.js");
// a price that swings between about 98 and 102, one bar an hour
const wave = Array.from({ length: 120 }, (_, i) => { const m = 100 + 2 * Math.sin(i / 5); return { time: i * 3600, open: m, close: m, high: m + 0.1, low: m - 0.1, volume: 1000 }; });

test("levels sit where price really turned, with the number of turns", () => {
  const z = L.zones({ sets: [{ bars: wave, weight: 1, name: "1H" }], price: 100, unit: 0.4 });
  assert.ok(Math.abs(z.above[0].price - 102.1) < 0.1); assert.ok(Math.abs(z.below[0].price - 97.9) < 0.1);
  assert.ok(z.above[0].touches >= 3 && z.above[0].strength >= 2); assert.ok(z.above[0].pct > 0 && z.below[0].pct < 0);
});
test("a broken resistance becomes support", () => {
  const z = L.zones({ sets: [{ bars: wave }], price: 103, unit: 0.4 });
  assert.equal(z.above.length, 0); assert.ok(Math.abs(z.below[0].price - 102.1) < 0.1);
});
test("named prices show by name; the same turn on two charts counts once; nothing without a price", () => {
  const z = L.zones({ sets: [{ bars: wave }, { bars: wave }], marks: [{ price: 102.1, name: "Yesterday's high" }], price: 100, unit: 0.4 });
  assert.deepEqual(z.above[0].names, ["Yesterday's high"]);
  assert.equal(z.above[0].touches, L.zones({ sets: [{ bars: wave }], price: 100, unit: 0.4 }).above[0].touches);
  assert.deepEqual(L.zones({ sets: [], price: null }).above, []);
});
test("crossing needs to clear the zone; volume by price finds the busiest price", () => {
  const z = { above: [{ price: 102, lo: 101.9, hi: 102.2 }], below: [{ price: 98, lo: 97.8, hi: 98.1 }] };
  assert.equal(L.crossed(101, 102.1, z), null); assert.equal(L.crossed(101, 102.3, z).up, true); assert.equal(L.crossed(98.5, 97.7, z).up, false);
  const bars = Array.from({ length: 20 }, (_, i) => ({ time: i, open: 10, close: 10, low: 9.9 + (i === 0 ? -1 : 0), high: 10.1 + (i === 1 ? 1 : 0), volume: 100 }));
  assert.ok(Math.abs(L.profile(bars, 20).busiest - 10) < 0.15); assert.equal(L.profile([]), null);
});
test("suggested stop goes past the level behind the trade and the target pays at least 1.5 times the risk", () => {
  const z = { above: [{ price: 100.5, lo: 100.4, hi: 100.6 }, { price: 104, lo: 103.8, hi: 104.1 }], below: [{ price: 99, lo: 98.9, hi: 99.1 }] };
  const p = L.plan({ dir: "long", price: 100, zones: z, unit: 1 }); assert.equal(p.stop, 98.65); assert.equal(p.target, 103.8); assert.ok(p.rr >= 1.5);
  const s = L.plan({ dir: "short", price: 100, zones: { above: [], below: [] }, unit: 1 }); assert.equal(s.stop, 101.5); assert.equal(s.target, 97);
});
test("order book: orders are binned around the middle and the biggest walls found; pressure needs enough trades", () => {
  const d = L.depth([["99.9", "1"], ["99.5", "50"], ["90", "999"]], [["100.1", "1"], ["101", "80"]]);
  assert.equal(d.mid, 100); assert.ok(Math.abs(d.sellWall.price - 101) < 0.06); assert.ok(Math.abs(d.buyWall.price - 99.5) < 0.06); assert.ok(d.buyUsd < 6000);
  assert.equal(L.pressure([{ p: 1, t: 1 }, { p: 2, t: 2 }]), null);
  const up = Array.from({ length: 10 }, (_, i) => ({ p: 100 + i, t: i, v: 1 })); assert.equal(L.pressure(up).buy, 1);
});
