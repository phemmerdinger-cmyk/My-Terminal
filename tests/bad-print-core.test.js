"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const B = require("../bad-print-core.js");
const bar = (time, open, high, low, close) => ({ time, open, high, low, close });
const flat = (n, p = 729) => Array.from({ length: n }, (_, i) => bar(i, p, p + 0.2, p - 0.2, p + (i % 2) * 0.1));

test("false after-hours plunges lose their bad prices and keep the real ones (SPY, 2026-12-22)", () => {
  const a = flat(9); a[4] = bar(4, 690.851, 729.24, 690.851, 729.2); a[6] = bar(6, 729.02, 729.13, 690.851, 729.1);
  const r = B.cleanBars(a);
  assert.equal(r.length, 9); assert.equal(r[4].open, 729.2); assert.equal(r[4].low, 729.2); assert.equal(r[4].high, 729.24); assert.equal(r[6].low, 729.02);
});
test("a bad newest bar is held back until the next one confirms it, and a real jump then stays", () => {
  const a = [...flat(6), bar(6, 760, 761, 759, 760)];
  assert.equal(B.cleanBars(a).length, 6);
  const b = [...a, bar(7, 760, 761, 760, 760.5), bar(8, 760, 762, 760, 761)];
  const r = B.cleanBars(b); assert.equal(r.length, 9); assert.equal(r[6].close, 760); assert.ok(!r[6].fixed);
});
test("regular-session bars and naturally wild stocks are left alone", () => {
  const a = flat(9); a[4] = bar(4, 729, 729, 690, 729);
  assert.equal(B.cleanBars(a, { check: () => false })[4].low, 690);
  const w = Array.from({ length: 12 }, (_, i) => { const p = 10 * (1 + (i % 2) * 0.02); return bar(i, p, p * 1.02, p * 0.98, p); });
  assert.ok(B.cleanBars(w).every((x) => !x.fixed));
});
test("the newest quote skips one bad print but follows a confirmed move", () => {
  const p = (...x) => x.map((price, time) => ({ price, time }));
  assert.equal(B.lastGood(p(729, 729.1, 729, 692)).price, 729);
  assert.equal(B.lastGood(p(729, 729.1, 729, 760, 760.5)).price, 760.5);
  assert.equal(B.lastGood(p(50)).price, 50); assert.equal(B.lastGood([]), null);
});
test("live gate: single bad trades are dropped, a real move passes once three trades agree", () => {
  const g = B.createGate(); assert.ok(g.accept("SPY", 729, 0));
  assert.ok(!g.accept("SPY", 690.85, 1000)); assert.ok(g.accept("SPY", 729.1, 1500)); assert.ok(!g.accept("SPY", 690.85, 9000)); assert.ok(g.accept("SPY", 729, 9500));
  assert.ok(!g.accept("SPY", 690, 10000)); assert.ok(!g.accept("SPY", 690, 10100)); assert.ok(!g.accept("SPY", 690.2, 10200)); assert.ok(g.accept("SPY", 690.1, 12500));
  assert.ok(g.accept("QQQ", 500, 0)); assert.ok(g.accept("QQQ", 540, 31 * 60e3)); assert.equal(g.stats().dropped, 5);
});
test("a lone long wick on no reported volume is trimmed; one with volume stays", () => {
  const a = flat(12).map((b, i) => ({ ...b, open: b.open + (i % 3) * 0.1, high: b.high + 0.2 })); a[6] = { ...a[6], high: 731.6 };
  assert.ok(B.cleanBars(a)[6].high < 730.5); a[6].volume = 5000; assert.equal(B.cleanBars(a)[6].high, 731.6);
});
