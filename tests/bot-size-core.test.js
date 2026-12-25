"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), B = require("../bot-size-core.js");
test("a new bot trades half size and says what it takes to grow", () => { const s = B.size({ closed: 3, ret: 0.1, bench: 0 }); assert.equal(s.x, 0.5); assert.match(s.why, /3 of 20/); });
test("it grows only when ahead of the S&P and making money", () => {
  assert.equal(B.size({ closed: 20, ret: 0.03, bench: 0.01 }).x, 0.75); assert.equal(B.size({ closed: 40, ret: 0.03, bench: 0.01 }).x, 1);
  assert.equal(B.size({ closed: 60, ret: 0.01, bench: 0.02 }).x, 0.25); const s = B.size({ closed: 60, ret: -0.01, bench: -0.03 }); assert.equal(s.x, 0.25); assert.match(s.why, /losing money/); });
test("the S&P is held at the bot's own size each day", () => {
  assert.ok(Math.abs(B.benchmark([{ s: 110, x: 0.5 }, { s: 121, x: 1 }], 100) - (1.05 * 1.1 - 1)) < 1e-12);
  assert.ok(Math.abs(B.benchmark([{ s: 110 }], 100) - 0.1) < 1e-12); assert.equal(B.benchmark([], 100), 0); assert.ok(Math.abs(B.benchmark([{ spx: 90, x: 0.5 }], 100) + 0.05) < 1e-12); });

test("a cut-back size still buys one share of a fund that costs more than the order", () => {
  assert.equal(B.wholeShares({ full: 2, factor: 0.25 }), 1); // SPY at $730: 2 shares at full size, half a share at a quarter
  assert.equal(B.wholeShares({ full: 8, factor: 0.5 }), 4); assert.equal(B.wholeShares({ full: 8, factor: 0.5, cap: 2.9 }), 2);
  for (const x of [{ full: 0, factor: 1 }, { full: 2, factor: 0 }, { full: 2, factor: 1, cap: 0.8 }, { full: NaN, factor: 1 }]) assert.equal(B.wholeShares(x), 0); });
test("a one-share order survives a slightly worse fill, but not one over the risk limit", () => {
  const o = { limited: 9, approved: 1, plannedRisk: 3, maxRisk: 15 };
  assert.equal(B.fillShares({ ...o, perShare: 3.05 }), 1); assert.equal(B.fillShares({ ...o, perShare: 15.01 }), 0); assert.equal(B.fillShares({ ...o, limited: 0.9, perShare: 2 }), 0);
  assert.equal(B.fillShares({ ...o, approved: 4, plannedRisk: 12, perShare: 4 }), 3); assert.equal(B.fillShares({ ...o, approved: 4, plannedRisk: 12, perShare: NaN }), 0); });
