"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), D = require("../dividend-core.js"), C = require("../public/cost-core.js"), R = require("../public/replay-core.js"), MYT = require("../my-trader-core.js");
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`), T = (s) => Date.parse(s);
test("a dividend goes to whoever held the evening before, once, and shorts pay it", () => {
  const divs = { KO: [{ day: "2026-12-10", amount: 0.5 }], T: [{ day: "2026-12-10", amount: 0.3 }], NEW: [{ day: "2026-12-10", amount: 1 }] };
  const a = { divs, since: T("2026-12-01T15:00Z"), today: "2026-12-11", held: { KO: 60, T: -100, NEW: 5 }, trades: [{ t: T("2026-12-10T15:00Z"), side: "BUY", sym: "NEW", shares: 5 }, { t: T("2026-12-10T14:35Z"), side: "SELL", sym: "KO", shares: 40 }] };
  const due = D.due(a); assert.deepEqual(due.map((x) => [x.sym, x.shares, x.amount]), [["KO", 100, 50], ["T", -100, -30]]);
  const b = D.book({ cash: 10 }, due); near(b.cash, 30); near(b.divTotal, 20); assert.equal(D.due({ ...a, booked: b.divs }).length, 0);
  assert.equal(D.due({ ...a, today: "2026-12-09" }).length, 0); assert.equal(D.due({ ...a, since: T("2026-12-10T10:00Z") }).length, 0, "nothing from before the account began");
  assert.ok(D.usStock("BRK-B") && !D.usStock("BTC-USD") && !D.usStock("ES=F") && !D.usStock("SAP.DE"));
});
test("the S&P 500 with dividends: a level before the payment is lowered, later ones are not", () => {
  const spy = [{ day: "2026-12-18", y: 0.01 }], a = D.adjust(spy, { spx0: 100, sinceDay: "2026-12-02", points: [{ d: "2026-12-17", v: 1, spx: 200 }, { d: "2026-12-18", v: 1, s: 200 }] });
  near(a.spx0, 99); near(a.points[0].spx, 198); near(a.points[1].s, 200); assert.equal(D.adjust(spy, { spx0: 100, sinceDay: "2026-12-18" }).spx0, 100);
});
test("costs: a huge stock is cheap, a tiny one is dear, nights and big orders cost more", () => {
  const spy = C.rate({ price: 700, adv: 4e10, vol: 0.01 }), tiny = C.rate({ price: 4, adv: 4e5, vol: 0.05 }); assert.ok(spy < 0.0002 && tiny > 0.002, `${spy} ${tiny}`);
  assert.ok(C.rate({ price: 700, adv: 4e10, session: "night" }) > spy * 4); assert.ok(C.rate({ price: 4, adv: 4e5, vol: 0.05, dollars: 5000 }) > tiny); assert.equal(C.rate({}), C.DEFAULT); assert.ok(C.tooBig(10000, 4e5) && !C.tooBig(10000, null));
});
test("practice orders use the stock's own cost, refuse oversize ones and wait for the next trade", () => {
  const now = 1e12, q = { price: 100, marketTime: now - 20000, liq: { cls: "stock", sym: "ABC", adv: 1e6, vol: 0.03, session: "regular" } }, st = MYT.fresh(now);
  const thin = { ...q, liq: { ...q.liq, adv: 2e4 } };
  assert.match(MYT.place(st, { side: "BUY", sym: "ABC", amount: 25000 }, { now, open: true, quote: thin }).error, /bigger than that/);
  assert.match(MYT.place(st, { side: "BUY", sym: "ABC", amount: 25000 }, { now, open: false, quote: thin }).error, /bigger than that/); assert.match(MYT.place(st, { side: "SHORT", sym: "ABC", shares: 1 }, { now, open: true, quote: { ...q, liq: { ...q.liq, adv: 1e5 } } }).error, /lend/);
  const w = MYT.place(st, { side: "BUY", sym: "ABC", shares: 10 }, { now, open: true, quote: q, within: 5000 }); assert.equal(w.filled, false); assert.match(w.why, /next trade/);
  assert.equal(MYT.due(st, () => 100, () => true, () => now - 1), null); assert.equal(MYT.due(st, () => 100, () => true, () => now + 1), "ABC");
  const [r] = MYT.work(st, { ABC: { ...q, marketTime: now + 1000 } }, { now: now + 1500, open: true }); near(r.result.price, +(100 * (1 + C.rate({ ...q.liq, price: 100, dollars: 1000 }))).toFixed(2));
});
test("overnight: limit orders only, inside the 20% band, and stops wait for 4 AM", () => {
  assert.deepEqual(MYT.nightBand(100, 110), { low: 80, high: 132 }); assert.deepEqual(MYT.nightBand(5), { low: 2, high: 8 }); assert.equal(MYT.nightBand(null), null);
  const now = 1e12, day = { price: 100, marketTime: now, liq: { cls: "stock", sym: "ABC", adv: 1e10, vol: 0.02, session: "regular" } }, night = (price, t = now) => ({ price, marketTime: t, liq: { ...day.liq, session: "night", night: MYT.nightBand(100) } });
  const st = MYT.fresh(now), buy = (o, q) => MYT.place(st, { side: "BUY", sym: "ABC", amount: 1000, ...o }, { now, open: true, quote: q });
  const m = buy({}, night(100)); assert.equal(m.filled, false); assert.match(m.why, /limit orders only/);
  assert.equal(MYT.work(st, { ABC: night(100, now + 1000) }, { now: now + 2000, open: true }).length, 0, "the market order keeps waiting");
  assert.equal(MYT.work(st, { ABC: { ...day, marketTime: now + 3000 } }, { now: now + 4000, open: true }).length, 1, "and fills when the night is over");
  assert.match(buy({ type: "limit", trigger: 130 }, night(100)).error, /between 80 and 120/);
  assert.equal(buy({ type: "limit", trigger: 101 }, night(100)).filled, true); assert.equal(buy({ type: "limit", trigger: 119 }, night(125)).filled, false);
  st.pending = []; st.positions.ABC.stop = 95; st.positions.ABC.target = 110;
  assert.equal(MYT.work(st, { ABC: night(94, now + 5000) }, { now: now + 6000, open: true }).length, 0, "no stop overnight");
  assert.equal(MYT.work(st, { ABC: night(130, now + 5000) }, { now: now + 6000, open: true }).length, 0, "nothing outside the band");
  const [t] = MYT.work(st, { ABC: night(111, now + 7000) }, { now: now + 8000, open: true }); assert.equal(t.order.bracket, "target");
});
const bar = (time, open, high, low, close) => ({ time, open, high, low, close, volume: 1 });
test("replay: fills at the next open, stop before target, gaps fill at the open", () => {
  const g = R.create({ bars: [bar(1, 10, 10, 10, 10), bar(2, 11, 11, 11, 11), bar(3, 11, 20, 5, 12), bar(4, 12, 12, 12, 12)], start: 1, equity: 1000, cost: 0 });
  assert.equal(R.order(g, { side: "BUY", shares: 10, stop: 9, target: 15 }), null); R.step(g); near(g.pos.entry, 11); R.step(g); assert.equal(g.trades[0].why, "Stop loss"); near(g.trades[0].pnl, -20); near(g.trades[0].R, -1); near(R.value(g), 980);
  assert.match(R.setLevels(g, { stop: 1 }), /no open/);
  const s = R.create({ bars: [bar(1, 10, 10, 10, 10), bar(2, 10, 10, 10, 10), bar(3, 14, 15, 13, 14), bar(4, 14, 14, 14, 14)], start: 1, equity: 1000, cost: 0 });
  assert.match(R.order(s, { side: "SHORT", shares: 10, stop: 9 }), /above/); R.order(s, { side: "SHORT", shares: 10, stop: 12 }); R.step(s); assert.match(R.setLevels(s, { stop: 9 }), /above/); assert.equal(R.setLevels(s, { stop: 11, target: 8 }), null); R.step(s); near(s.trades[0].exit, 14); near(s.trades[0].pnl, -40);
});
test("replay: a limit waits for its price, the day's end closes the trade", () => {
  const g = R.create({ bars: [bar(1, 10, 10, 10, 10), bar(2, 10, 10, 9.5, 10), bar(3, 10, 10, 8, 9), bar(4, 9, 11, 9, 11)], start: 1, equity: 1000, cost: 0 }); R.order(g, { side: "BUY", shares: 10, limit: 9 }); R.step(g); assert.equal(g.pos, null); R.step(g); near(g.pos.entry, 9); R.step(g); assert.equal(R.step(g), false);
  assert.equal(g.trades[0].why, "The day ended"); const r = R.report(g); near(r.pnl, 20); near(r.hold, 0.1); assert.equal(r.noStop, 1); assert.equal(R.order(g, { side: "BUY", shares: 1 }), "The day is over.");
});
