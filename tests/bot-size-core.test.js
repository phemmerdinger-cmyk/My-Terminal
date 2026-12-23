"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), B = require("../bot-size-core.js");
test("a new bot trades half size and says what it takes to grow", () => { const s = B.size({ closed: 3, ret: 0.1, bench: 0 }); assert.equal(s.x, 0.5); assert.match(s.why, /3 of 20/); });
test("it grows only when ahead of the S&P and making money", () => {
  assert.equal(B.size({ closed: 20, ret: 0.03, bench: 0.01 }).x, 0.75); assert.equal(B.size({ closed: 40, ret: 0.03, bench: 0.01 }).x, 1);
  assert.equal(B.size({ closed: 60, ret: 0.01, bench: 0.02 }).x, 0.25); const s = B.size({ closed: 60, ret: -0.01, bench: -0.03 }); assert.equal(s.x, 0.25); assert.match(s.why, /losing money/); });
test("the S&P is held at the bot's own size each day", () => {
  assert.ok(Math.abs(B.benchmark([{ s: 110, x: 0.5 }, { s: 121, x: 1 }], 100) - (1.05 * 1.1 - 1)) < 1e-12);
  assert.ok(Math.abs(B.benchmark([{ s: 110 }], 100) - 0.1) < 1e-12); assert.equal(B.benchmark([], 100), 0); assert.ok(Math.abs(B.benchmark([{ spx: 90, x: 0.5 }], 100) + 0.05) < 1e-12); });
