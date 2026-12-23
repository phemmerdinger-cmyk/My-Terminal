"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), SC = require("../public/screen-core.js"), PF = require("../public/pf-tools-core.js"), O = require("../options-depth-core.js");
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
test("screener: trend figures, missing data never passes, sector-relative value", () => {
  const up = Array.from({ length: 260 }, (_, i) => 100 + i), t = SC.trend(up); near(t.hi, 0); assert.ok(t.v200 > 0 && t.r6 > 0); assert.equal(t.rsi, 100); assert.equal(SC.trend([1, 2, 3]).v200, null);
  const rows = SC.finish([{ s: "A", n: "A", sector: "X", ...t, fpe: 10, pe: 9 }, { s: "B", n: "B", sector: "X", fpe: 20, pe: 20 }, { s: "C", n: "C", sector: "X", fpe: 30, pe: 30 }]);
  near(rows[0].cheap, -0.5); assert.deepEqual(SC.run(rows, { preset: "value" }).map((r) => r.s), ["A"]); assert.deepEqual(SC.run(rows, { preset: "trend" }).map((r) => r.s), ["A"]); assert.equal(SC.run(rows, { preset: "all", maxPe: 25 }).length, 2);
  const v = SC.valueOf({ regularMarketPrice: 5, epsTrailingTwelveMonths: -1, epsForward: 2, dividendYield: 2.5 }); assert.equal(v.grow, null, "growth from a loss means nothing"); near(v.div, 0.025);
  const now = 1e12; assert.equal(SC.run([{ s: "E", n: "E", earn: now + 3 * 864e5 }], { preset: "all", avoid: 7 }, now).length, 0);
});
test("risk drivers add up to 100% and name the holding that moves most", () => {
  const n = 80, a = Array.from({ length: n }, (_, i) => Math.sin(i) * 0.03), b = Array.from({ length: n }, (_, i) => Math.cos(i * 1.7) * 0.004), d = PF.drivers({ A: 200, B: 800, NEW: 50 }, { A: a, B: b, NEW: [0.1] }, b);
  near(d.rows.reduce((x, r) => x + r.risk, 0), 1); assert.equal(d.rows[0].s, "A"); assert.ok(d.rows[0].risk > 0.6 && d.rows[0].w === 0.2); assert.deepEqual(d.left, ["NEW"]); near(d.rows[1].beta, 1); assert.equal(PF.drivers({ A: 1 }, { A: [0.1] }), null);
});
test("rebalancing sells the highest-cost shares first and refuses bad inputs", () => {
  const h = [{ symbol: "A", shares: 5, price: 100, cost: 50, added: 1 }, { symbol: "A", shares: 5, price: 100, cost: 90, added: 2 }, { symbol: "B", shares: 10, price: 50, cost: 40, added: 1 }];
  const r = PF.rebalance({ holdings: h, targets: { A: 40, B: 60 }, termOf: (t) => (t === 1 ? "long" : "short") }), A = r.rows.find((x) => x.s === "A"), B = r.rows.find((x) => x.s === "B");
  near(A.trade, -4); near(B.trade, 8); near(r.gain.short, 40); near(r.gain.long, 0); near(r.cashAfter, 0);
  assert.match(PF.rebalance({ holdings: h, targets: { A: 70, B: 60 } }).error, /130/); assert.match(PF.rebalance({ holdings: [{ symbol: "Z", shares: 1 }, h[0]], targets: {} }).error, /Z/); assert.equal(PF.rebalance({ holdings: h, targets: { A: 66, B: 34 } }).rows.every((x) => !x.trade), true, "small drift is left alone");
});
test("the return explanation adds up exactly", () => { const e = PF.explain([{ s: "A", value: 60, ret: 0.2, sectorRet: 0.12, div: 0.01 }, { s: "B", value: 40, ret: -0.05, sectorRet: null }, { s: "C", value: 5, ret: null }], 0.1); near(e.market + e.sector + e.pick + e.div, e.total); near(e.total, 0.6 * 0.21 - 0.4 * 0.05); near(e.market, 0.1); assert.deepEqual(e.left, ["C"]); });
test("expected move comes from the at-the-money pair", () => {
  const o = (strike, bid, ask, iv, last) => ({ strike, bid, ask, iv, last, volume: 10 }), r = O.read({ underlyingPrice: 101, expiry: "2026-12-31", calls: [o(100, 3, 3.4, 0.3), o(110, 1, 1.2, 0.3)], puts: [o(100, 2, 2.2, 0.34), o(110, 9, 10, 0.3)] });
  near(r.move, 5.3); near(r.iv, 0.32); assert.equal(r.live, true); assert.equal(O.read({ underlyingPrice: 101, calls: [o(100, 0, 0, 0.3, 0)], puts: [o(100, 0, 0, 0.3, 0)] }), null); assert.equal(O.read({ underlyingPrice: 101, calls: [o(100, 0, 0, 0.3, 2)], puts: [o(100, 0, 0, 0.3, 1)] }).live, false);
  assert.equal(O.rank([{ iv: 0.2 }], 0.3).rank, null); near(O.rank(Array.from({ length: 20 }, (_, i) => ({ iv: i / 100 })), 0.1).rank, 0.5);
});
test("quarterly change compares with the same quarter a year before", () => {
  const q = (start, end, val, filed) => ({ start, end, val, filed, form: "10-Q" }), i = (end, val, filed) => ({ end, val, filed, form: "10-Q" });
  const r = O.quarter({ "us-gaap": { Revenues: { units: { USD: [q("2025-07-01", "2025-09-30", 100, "2025-10-30"), q("2026-07-01", "2026-09-30", 110, "2026-10-30"), q("2026-01-01", "2026-09-30", 300, "2026-10-30")] } }, NetIncomeLoss: { units: { USD: [q("2025-07-01", "2025-09-30", 5, "2025-10-30"), q("2026-07-01", "2026-09-30", -2, "2026-10-30")] } }, AccountsReceivableNetCurrent: { units: { USD: [i("2025-09-30", 50, "2025-10-30"), i("2026-09-30", 80, "2026-10-30")] } } } });
  assert.equal(r.end, "2026-09-30"); near(r.rows[0].change, 0.1); assert.ok(r.flags.some((f) => /owed by customers grew 50%/.test(f))); assert.ok(r.flags.some((f) => /profit to a loss/.test(f))); assert.equal(O.quarter({}), null);
});
test("Fed dates use the last day, across months", () => { const h = '2026 FOMC Meetings <div class="fomc-meeting__month x"><strong>January</strong></div><div class="fomc-meeting__date y">27-28*</div><div class="fomc-meeting__month x"><strong>Apr/May</strong></div><div class="fomc-meeting__date y">30-1</div><div class="fomc-meeting__month x"><strong>August</strong></div><div class="fomc-meeting__date y">22 (notation vote)</div>'; assert.deepEqual(O.fedDates(h), [{ date: "2026-01-28", forecasts: true }, { date: "2026-05-01", forecasts: false }]); });
