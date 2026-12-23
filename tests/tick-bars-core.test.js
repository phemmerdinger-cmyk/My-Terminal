// Ten-second candles and levels. All prices here are made up for the tests.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const B = require("../public/tick-bars-core.js");
const T0 = 1_797_000_000_000;

test("ten-second bars: open, high, low, close and volume come from the trades, gaps stay empty", () => {
  const b = B.create(), add = (s, p, v = 1) => B.add(b, { p, t: T0 + s * 1000, v }, T0 + s * 1000);
  add(0, 100); add(4, 101, 5); add(9, 99.5); add(12, 100.2); add(45, 100.4);
  const v = B.view(b);
  assert.deepEqual(v.map((x) => x.time - T0 / 1000), [0, 10, 40], "no bar is invented for a quiet slot");
  assert.deepEqual([v[0].open, v[0].high, v[0].low, v[0].close, v[0].volume], [100, 101, 99.5, 99.5, 7]);
  assert.equal(B.view(b, v[2].time).length, 1);
});
test("ten-second bars: late, stale and lone bad prints don't distort them, a real jump does get through", () => {
  const b = B.create(), at = (s) => T0 + s * 1000;
  B.add(b, { p: 100, t: at(5), v: 1 }, at(5)); B.add(b, { p: 100.5, t: at(1), v: 1 }, at(6));
  assert.equal(b.bars[0].open, 100.5); assert.equal(b.bars[0].close, 100, "an out-of-order trade never becomes the close");
  assert.equal(B.add(b, { p: 100, t: at(5) - 200_000 }, at(5)), false); assert.equal(B.add(b, { p: 100, t: at(60) }, at(5)), false);
  assert.equal(B.add(b, { p: 110, t: at(7), v: 1 }, at(7)), false, "one odd print waits");
  assert.equal(B.add(b, { p: 100.1, t: at(8), v: 1 }, at(8)), true); assert.equal(b.bars[0].high, 100.5);
  B.add(b, { p: 110, t: at(11), v: 1 }, at(11)); assert.equal(B.add(b, { p: 110.1, t: at(12), v: 1 }, at(12)), true);
});
test("merge replaces the bar that was still forming", () => {
  const a = [{ time: 10, close: 1 }, { time: 20, close: 2 }]; assert.deepEqual(B.merge(a, [{ time: 20, close: 3 }, { time: 30, close: 4 }]).map((x) => x.close), [1, 3, 4]); assert.equal(B.merge(a, []), a);
});
const wave = (n, f) => Array.from({ length: n }, (_, i) => { const p = f(i); return { time: i * 60, open: p, close: p, high: p + 0.02, low: p - 0.02 }; });
test("resistance: repeated highs merge into one level above the price, support below it", () => {
  const c = wave(100, (i) => 100 + Math.sin(i / 6)), l = B.levels(c, { price: 100 });
  assert.equal(l.resistance.length, 1); assert.ok(Math.abs(l.resistance[0].price - 101.02) < 0.05); assert.ok(l.resistance[0].touches >= 2);
  assert.ok(Math.abs(l.support[0].price - 98.98) < 0.05);
  assert.deepEqual(B.levels(c, { price: 103 }).resistance, [], "nothing overhead once price is above every high");
});
test("resistance: needs later bars to confirm a high, and enough bars", () => {
  const c = wave(40, (i) => 100 + i * 0.1); assert.deepEqual(B.levels(c).resistance, [], "a straight rise has no turning point");
  assert.deepEqual(B.levels(c.slice(0, 5)).resistance, []); assert.deepEqual(B.levels([]).resistance, []);
});
test("ordinary candles: a live trade moves the newest candle or starts the next on the chart's own grid", () => {
  const c = [{ time: 1800, open: 1, high: 2, low: 1, close: 1.5, volume: 9 }]; assert.equal(B.applyTick(c, { p: 3, t: 1900e3 }, 3600).high, 3); assert.equal(c[0].volume, 9); assert.equal(c.length, 1);
  assert.equal(B.applyTick(c, { p: 4, t: 5500e3 }, 3600).time, 5400); assert.equal(c.length, 2); assert.equal(B.applyTick(c, { p: 4, t: 100e3 }, 3600), null);
});
