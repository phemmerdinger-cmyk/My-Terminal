"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), A = require("../alerts-core.js");
const now = 1e12, base = { now, day: "2026-12-22", min: 700, next: "2026-12-23" }, q = (price, prev = price, at = now) => ({ price, prev, at });
test("a price alert fires once, and not on an old price", () => {
  const st = A.sync(A.fresh(), { alerts: [{ id: 1, symbol: "NVDA", dir: "above", price: 100 }] });
  assert.equal(A.check(st, { ...base, quotes: { NVDA: q(101, 101, now - 3600e3) } }).length, 0);
  const m = A.check(st, { ...base, quotes: { NVDA: q(101) } }); assert.equal(m.length, 1); assert.match(m[0].title, /rose above 100/);
  A.sync(st, { alerts: [{ id: 1, symbol: "NVDA", dir: "above", price: 100 }] }); assert.equal(A.check(st, { ...base, quotes: { NVDA: q(102) } }).length, 0, "the browser hasn't seen the hit yet, still no repeat");
});
test("stops alert, orders you just clicked don't, history is not replayed", () => {
  const st = A.fresh(), old = { id: 4, t: now, placedAt: now, side: "BUY", sym: "SPY", price: 10 };
  assert.equal(A.check(st, { ...base, trades: [old] }).length, 0);
  const m = A.check(st, { ...base, trades: [{ id: 6, t: now, placedAt: now, side: "SELL", sym: "SPY", price: 9, pnl: -12.5, auto: "Stop loss: price 9 reached" }, { id: 5, t: now, placedAt: now, side: "BUY", sym: "SPY", price: 10 }, old] });
  assert.equal(m.length, 1); assert.equal(m[0].title, "Stop loss hit: SELL SPY"); assert.match(m[0].body, /lost \$12\.50/);
});
test("moves and news only for holdings and watchlist, once a day, never in quiet hours", () => {
  const st = A.sync(A.fresh(), { held: ["NVDA"], watch: ["AMD", "bad sym!"] }), quotes = { NVDA: q(94, 100), AMD: q(101, 100), TSLA: q(50, 100) }, news = [{ id: "a", title: "NVDA cuts guidance", sym: "NVDA", tone: -2, time: now }, { id: "b", title: "x", sym: "TSLA", tone: 2, time: now }];
  assert.deepEqual(st.watch, ["AMD"]); assert.equal(A.check(st, { ...base, min: 1400, quotes, news }).length, 0);
  assert.deepEqual(A.check(st, { ...base, quotes, news }).map((x) => x.kind), ["moves", "news"]); assert.equal(A.check(st, { ...base, quotes, news }).length, 0);
  assert.equal(A.check(st, { ...base, day: "2026-12-23", quotes }).length, 1, "a new day may alert again");
});
test("earnings the afternoon before, and switched-off kinds stay silent", () => {
  const st = A.sync(A.fresh(), { held: ["NKE"] }), e = [{ symbol: "NKE", date: "2026-12-23", hour: "amc" }];
  assert.equal(A.check(st, { ...base, earnings: e }).length, 0); assert.match(A.check(st, { ...base, min: 950, earnings: e })[0].body, /After the market closes/);
  const off = A.sync(A.fresh(), { held: ["NKE"], prefs: { earnings: false } }); assert.equal(A.check(off, { ...base, min: 950, earnings: e }).length, 0);
});
