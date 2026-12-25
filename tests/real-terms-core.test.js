"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), R = require("../real-terms-core.js"), D = require("../dividend-core.js"), C = require("../public/cost-core.js"), MYT = require("../my-trader-core.js");
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`), T = (s) => Date.parse(s), D1 = 864e5;
test("short list: fee, shares, class shares; a cut-off file is refused", () => {
  const code = (i) => "A" + String.fromCharCode(65 + (i % 26), 65 + (Math.floor(i / 26) % 26), 65 + (Math.floor(i / 676) % 26)), rows = Array.from({ length: 3100 }, (_, i) => `${code(i)}|USD|X|1|X|0|1.5|100|F|`), text = ["#BOF|x", "BRK B|USD|B|1|X|3.88|0.2500|>10000000|F|", ...rows, "#EOF|1"].join("\n");
  const m = R.parseBorrow(text); near(m.get("BRK-B").fee, 0.0025); assert.equal(m.get("BRK-B").shares, 1e7); assert.throws(() => R.parseBorrow(text.replace("#EOF|1", "")), /incomplete/);
});
test("a real bid and ask is used only when it makes sense", () => {
  near(R.halfSpread({ bid: 99.9, ask: 100.1 }, 100), 0.001); assert.equal(R.halfSpread({ bid: 2.85, ask: 280 }, 3), null); assert.equal(R.halfSpread({ bid: 0, ask: 0 }, 700), null); assert.equal(R.halfSpread({ bid: 90, ask: 90.1 }, 100), null);
  near(C.rate({ price: 100, adv: 1e9, half: 0.001 }), 0.001); assert.ok(C.rate({ price: 100, adv: 1e6, vol: 0.02, half: 0.001, dollars: 1e4 }) > 0.001);
});
test("splits: shares, prices and waiting orders change together, once, when the price does", () => {
  assert.deepEqual([R.ratioOf("10 : 1"), R.ratioOf("1:20"), R.ratioOf("5.0%"), R.ratioOf("x")], [10, 0.05, 1.05, null]); assert.equal(R.parseSplitCalendar({ data: { rows: [{ symbol: "SES", ratio: "1 : 20", executionDate: "12/9/2026" }] } })[0].day, "2026-12-09");
  const now = T("2026-12-10T12:00Z"), s = { NV: { day: "2026-12-10", factor: 10, ref: 1200 } }, mk = () => ({ positions: { NV: { shares: 3, cost: 1000, stop: 900, at: T("2026-12-01") } }, pending: [{ sym: "NV", shares: 3, trigger: 1500, at: T("2026-12-02") }], trades: [] }), b = mk();
  assert.equal(R.applySplits(b, s, () => 1190, { now }).length, 0, "old price still showing"); assert.equal(R.applySplits(b, s, () => 119, { now }).length, 1); assert.deepEqual([b.positions.NV.shares, b.positions.NV.cost, b.positions.NV.stop, b.pending[0].shares, b.pending[0].trigger], [30, 100, 90, 30, 150]);
  assert.equal(R.applySplits(b, s, () => 119, { now }).length, 0, "once"); const c = mk(); c.positions.NV.at = now; c.pending = []; assert.equal(R.applySplits(c, s, () => 119, { now }).length, 0, "bought after it"); assert.equal(R.applySplits(mk(), s, () => 119, { now: T("2026-12-09T12:00Z") }).length, 0);
  // a dividend just before the split still finds the right number of (new) shares: 2 held then, 1 bought later
  { const x = mk(); R.applySplits(x, s, () => 119, { now }); R.applySplits(x, { NV: { ...s.NV, factor: 9, sure: true } }, () => 119, { now }); near(x.positions.NV.shares, 27); near(x.positions.NV.cost, 1000 / 9); assert.equal(x.splits.length, 1); }
  near(D.heldAt({ NV: 30 }, [{ side: "BUY", sym: "NV", shares: 1, t: T("2026-12-05") }], T("2026-12-04"), b.splits).NV, 20);
});
test("interest: nothing on the first $10,000, scaled for a small account, charged on borrowed cash", () => {
  const b = { cash: 30000 }; assert.equal(R.interest(b, { day: "2026-12-01", ffr: 0.0414, nav: 30000 }), 0); near(R.interest(b, { day: "2026-12-11", ffr: 0.0414, nav: 30000 }), +(20000 * 0.0364 * 0.3 * 10 / 360).toFixed(2)); assert.equal(R.interest(b, { day: "2026-12-11", ffr: 0.0414, nav: 30000 }), 0);
  assert.equal(R.interest(b, { day: "2026-12-12", ffr: NaN, nav: 30000 }), 0); assert.equal(b.interestDay, "2026-12-11", "an unknown rate is paid later"); const m = { cash: -10000, interestDay: "2026-12-01" }; assert.ok(R.interest(m, { day: "2026-12-02", ffr: 0.04, nav: 1 }) < 0);
});
test("taxes: short and long gains, losses, wash sales", () => {
  const r = R.ratesFor(22); near(r.short, 0.305); near(r.long, 0.2); const t0 = T("2025-02-03T15:00Z"), tr = (d, side, shares, pnl) => ({ t: t0 + d * D1, side, sym: "ABC", shares, ...(pnl != null ? { pnl } : {}) });
  const g = (l) => R.gains({ trades: l.slice().reverse() }); near(g([tr(0, "BUY", 10), tr(5, "SELL", 10, 100)]).years["2025"].short, 100); near(g([tr(0, "BUY", 10), tr(400, "SELL", 10, 100)]).years["2026"].long, 100);
  const w = g([tr(0, "BUY", 10), tr(5, "SELL", 10, -100), tr(10, "BUY", 10)]); near(w.years["2025"].short, 0); near(w.washed, 100); const w2 = g([tr(0, "BUY", 10), tr(5, "SELL", 10, -100), tr(10, "BUY", 10), tr(60, "SELL", 10, 150)]); near(w2.years["2025"].short, 50); near(w2.washed, 0);
  near(g([tr(0, "BUY", 10), tr(5, "SELL", 10, -100), tr(50, "BUY", 10)]).years["2025"].short, -100); near(R.owed({ 2025: { short: -100, long: 0 }, 2026: { short: 300, long: 0 } }, {}, r), 61);
  const a = R.afterTax({ trades: [tr(5, "SELL", 10, 1000), tr(0, "BUY", 10)], realized: 1000, start: 30000, value: 32000, since: t0, spxRet: 0.1, divs: [], interestBy: {} }, r, t0 + 20 * D1); near(a.owed, 305); near(a.ifSold, 610); near(a.spxRet, 0.1 * 0.695);
});
test("leverage: multiplies each day, minus the cost of borrowing", () => {
  const f = () => 0.045, a = R.levered({ start: 100, points: [{ d: "2026-12-01", v: 110 }, { d: "2026-12-02", v: 99 }], value: 99, sinceDay: "2026-12-01", today: "2026-12-02", ffr: f }); const fee = 0.5 * 0.06 / 360;
  near(a.ret, 1.15 * (1 - 0.15 - fee) - 1); near(a.worst, -0.15 - fee); near(a.plainWorst, -0.1); assert.ok(R.levered({ start: 100, points: [], value: 100, sinceDay: "2026-11-01", today: "2026-12-01", ffr: f }).ret < 0);
});
test("My Trader: a big order fills in pieces and stays one trade; no shares to borrow means no short", () => {
  let now = T("2026-12-22T16:00Z"); const q = () => ({ price: 10, marketTime: now, liq: { cls: "stock", sym: "ABC", adv: 1e6, vol: 0.03, session: "regular", flow: 20000 } }), st = MYT.fresh(now);
  const r = MYT.place(st, { side: "BUY", sym: "ABC", shares: 500, stop: 9 }, { now, open: true, quote: q() }); assert.ok(r.ok && r.filled); near(st.positions.ABC.shares, 200); near(st.pending[0].shares, 300); assert.equal(st.positions.ABC.stop, 9);
  now += 20e3; MYT.work(st, { ABC: q() }, { now, open: true }); near(st.positions.ABC.shares, 200, 1e-6); now += 45e3; MYT.work(st, { ABC: q() }, { now, open: true }); now += 65e3; MYT.work(st, { ABC: q() }, { now, open: true });
  near(st.positions.ABC.shares, 500); assert.equal(st.pending.length, 0); assert.equal(st.trades.length, 1); near(st.trades[0].shares, 500); assert.equal(st.trades[0].parts, 3);
  const drop = () => ({ ...q(), price: 8.9 }); now += 65e3; MYT.work(st, { ABC: drop() }, { now, open: true }); assert.ok(st.positions.ABC.shares < 500 && st.positions.ABC.shares > 200); now += 65e3; MYT.work(st, { ABC: q() }, { now, open: true }); now += 65e3; MYT.work(st, { ABC: q() }, { now, open: true });
  assert.equal(st.positions.ABC, undefined, "a stop that has started keeps selling"); assert.equal(st.trades.length, 2); assert.match(st.trades[0].auto, /^Stop loss/);
  const none = q(); none.liq.borrow = { fee: null, shares: 0 }; assert.match(MYT.place(st, { side: "SHORT", sym: "ABC", shares: 5 }, { now, open: true, quote: none }).error, /no shares/i); const some = q(); some.liq.borrow = { fee: 0.42, shares: 1e5 }; MYT.place(st, { side: "SHORT", sym: "ABC", shares: 5 }, { now, open: true, quote: some }); near(st.positions.ABC.borrowYr, 0.42);
});

require("node:test")("the New York Fed's rate list becomes daily rates, oldest first", () => {
  const E = require("../real-terms-core.js").effrRows, eq = require("node:assert/strict").deepEqual;
  eq(E({ refRates: [{ effectiveDate: "2026-12-23", type: "EFFR", percentRate: 4 }, { effectiveDate: "2026-12-22", type: "EFFR", percentRate: 5 }, { effectiveDate: "2026-12-21", type: "EFFR" }, { effectiveDate: "2026-12-21", type: "OBFR", percentRate: 4 }] }), [{ d: "2026-12-22", r: 0.05 }, { d: "2026-12-23", r: 0.04 }]);
  eq(E(null), []); eq(E({}), []);
});
