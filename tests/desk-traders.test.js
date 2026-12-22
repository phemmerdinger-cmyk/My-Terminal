// Desk traders: nine extra paper traders (rules + books). All prices here are made up for the tests.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../desk-traders-core.js");
const { createDeskTraders, freshBook, value, trade, fillOpen, stepDay, planBook, summarize, guard } = require("../desk-traders-runner.js");

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const weekdays = (end, n) => { const out = [], d = new Date(end + "T12:00:00Z"); while (out.length < n) { if (d.getUTCDay() % 6) out.unshift(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() - 1); } return out; };
const DAY = "2026-12-22", NEXT = "2026-12-23";
const daily = (closes, end = DAY, range = 0.005) => weekdays(end, closes.length).map((day, i) => ({ day, open: closes[i], close: closes[i], high: closes[i] * (1 + range), low: closes[i] * (1 - range) }));
const ramp = (n, drift, start = 100) => Array.from({ length: n }, (_, i) => start * Math.exp(drift * i));
const T0 = Date.UTC(2026, 11, 22, 14, 30) / 1000; // 9:30 ET
const minutes = (closes, day = DAY, t0 = T0) => closes.map((c, i) => { const o = i ? closes[i - 1] : c; return { d: day, m: 570 + i, t: t0 + i * 60, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1000 }; });
const ctx = (x) => ({ day: DAY, positions: {}, weights: {}, adjusted: {}, bars: {}, ...x });

test("four styles per desk: three new traders each, all with a source and a caveat", () => {
  for (const d of R.DESKS) assert.equal(R.TRADERS.filter((t) => t.desk === d).length, 3);
  assert.equal(new Set(R.TRADERS.map((t) => t.id)).size, 9);
  for (const t of R.TRADERS) { assert.match(t.url, /^https:\/\//); assert.ok(t.published && t.caveat && t.rules.length && t.cost > 0); }
});

test("double 7s: buys a 7-day low in an uptrend, sells a 7-day high, ignores a downtrend", () => {
  const up = ramp(260, 0.002), dip = [...up.slice(0, -1), up.at(-9)], down = ramp(260, -0.002);
  const p = R.planDaily("swing-double7", ctx({ bars: { SPY: daily(dip), QQQ: daily(down) } }));
  assert.deepEqual(p.orders.map((o) => [o.sym, o.weight]), [["SPY", 0.5]]);
  const s = R.planDaily("swing-double7", ctx({ positions: { SPY: {} }, bars: { SPY: daily(up), QQQ: daily(down) } }));
  assert.deepEqual(s.orders.map((o) => [o.sym, o.weight]), [["SPY", 0]]);
  assert.match(R.planDaily("swing-double7", ctx({ bars: { SPY: daily(up) } })).wait, /QQQ/);
});

test("weak-close reversal: needs the stretched drop AND the weak close", () => {
  const b = daily(ramp(320, 0.002)), l = b.at(-1), p = b.at(-2).close;
  Object.assign(l, { open: p, high: p, low: p * 0.94, close: p * 0.945 });
  assert.equal(R.planDaily("swing-ibs", ctx({ bars: { QQQ: b } })).orders.length, 1);
  l.low = p * 0.90; // same close, now in the upper part of the range
  assert.equal(R.planDaily("swing-ibs", ctx({ bars: { QQQ: b } })).orders.length, 0);
  assert.equal(R.planDaily("swing-ibs", ctx({ positions: { QQQ: {} }, bars: { QQQ: daily(ramp(320, 0.02)) } })).orders[0].weight, 0);
});

test("all-time-high breakout: 10 slots, respects older highs, trailing stop never falls", () => {
  const bars = Object.fromEntries(R.LARGE_CAPS.map((s, i) => [s, daily(ramp(200, 0.001 + i * 1e-5))])), first = bars.AAPL[0].day;
  const highs = Object.fromEntries(R.LARGE_CAPS.map((s) => [s, { high: 1, through: first }]));
  highs.LIN = { high: 9999, through: first }; delete highs.PLD;
  const p = R.planDaily("swing-ath", ctx({ bars, highs }));
  assert.equal(p.orders.length, 10);
  assert.ok(!p.orders.some((o) => o.sym === "LIN" || o.sym === "PLD"), "an older, higher high or an unknown one is not a breakout");
  const held = R.planDaily("swing-ath", ctx({ bars, highs, positions: { AAPL: { day: DAY, stop: 1e6 } } }));
  assert.equal(held.stops.AAPL.stop, 1e6);
  assert.ok(held.orders.some((o) => o.sym === "AAPL" && o.weight === 0));
});

const adjusted = (drifts) => Object.fromEntries(Object.entries(drifts).map(([s, d]) => [s, daily(ramp(420, d)).map((b) => ({ day: b.day, close: b.close }))]));
test("hybrid allocation: TIP decides offense or defense; negative picks become the safe fund", () => {
  const base = { SPY: 0.001, IWM: 0.0008, VWO: 0.0006, VEA: -0.001, VNQ: -0.001, DBC: -0.001, IEF: -0.0002, TLT: -0.001, BIL: 0.0001, TIP: 0.0002 };
  const on = R.planDaily("quant-haa", ctx({ first: true, adjusted: adjusted(base) }));
  assert.deepEqual(Object.fromEntries(on.orders.map((o) => [o.sym, o.weight])), { SPY: 0.25, IWM: 0.25, VWO: 0.25, BIL: 0.25 });
  const off = R.planDaily("quant-haa", ctx({ monthEnd: true, positions: { SPY: {} }, adjusted: adjusted({ ...base, TIP: -0.0002 }) }));
  assert.deepEqual(Object.fromEntries(off.orders.map((o) => [o.sym, o.weight])), { SPY: 0, BIL: 1 });
  assert.deepEqual(R.planDaily("quant-haa", ctx({})).orders, [], "holds between month-ends");
});

test("bold allocation: one falling warning signal moves everything to defense", () => {
  const d = { SPY: 0.001, VWO: 0.0005, VEA: 0.0005, BND: 0.0002, QQQ: 0.0015, TIP: 0.0003, DBC: -0.001, BIL: 0.0001, IEF: 0.0002, TLT: -0.001, LQD: 0.00005 };
  assert.deepEqual(R.planDaily("quant-baa", ctx({ first: true, adjusted: adjusted(d) })).orders.map((o) => [o.sym, o.weight]), [["QQQ", 1]]);
  const def = R.planDaily("quant-baa", ctx({ first: true, adjusted: adjusted({ ...d, VWO: -0.0005 }) }));
  assert.deepEqual(def.orders.map((o) => o.sym).sort(), ["BND", "IEF", "TIP"]);
});

test("sector trend: holds only sectors in an uptrend, never above 100%, the rest in T-bills", () => {
  const wig = (n, d) => Array.from({ length: n }, (_, i) => 100 * Math.exp(d * i + 0.004 * Math.sin(i * 1.7)));
  const bars = Object.fromEntries(R.SECTORS.map((s, i) => [s, daily(wig(300, i < 3 ? 0.002 : -0.002))]));
  const p = R.planDaily("quant-sectors", ctx({ bars })), w = Object.fromEntries(p.orders.map((o) => [o.sym, o.weight]));
  assert.deepEqual(Object.keys(w).sort(), ["BIL", "XLF", "XLK", "XLV"]);
  near(Object.values(w).reduce((a, b) => a + b, 0), 1);
  assert.equal(R.planDaily("quant-sectors", ctx({ bars, weights: w, positions: w })).orders.length, 0, "no churn when weights are unchanged");
});

const dayCtx = (minute, x = {}) => ({ day: DAY, close: 960, minute, history30: {}, prevClose: {}, ...x });
test("VWAP trend: side of the VWAP every five minutes, flat before the close", () => {
  assert.equal(R.planDay("day-vwap", dayCtx({ QQQ: minutes(ramp(10, 0.001)) })).target.QQQ, 1);
  assert.equal(R.planDay("day-vwap", dayCtx({ QQQ: minutes(ramp(10, -0.001)) })).target.QQQ, -1);
  assert.equal(R.planDay("day-vwap", dayCtx({ QQQ: minutes(ramp(11, 0.001)) })), null);
  assert.deepEqual(R.planDay("day-vwap", dayCtx({ QQQ: minutes(ramp(386, 0.0001)) })).target, {});
  assert.ok(R.planDay("day-vwap", dayCtx({ QQQ: minutes(ramp(30, 0.001)).filter((b) => b.m < 575 || b.m > 590) })).skip, "gappy bars make no decision");
});

const half = (n) => weekdays("2026-12-21", n).flatMap((d, k) => Array.from({ length: 13 }, (_, i) => ({ d, m: 570 + 30 * i, o: 100, c: (i === 12 ? 100 : 100.5) + (k % 2 ? 0.4 : 0) })));
test("noise band: trades only outside the normal range, size capped at 4×", () => {
  const up = R.planDay("day-noise", dayCtx({ SPY: minutes(ramp(30, 0.001)) }, { history30: { SPY: half(20) } }));
  assert.ok(up.target.SPY > 1 && up.target.SPY <= 4);
  assert.deepEqual(R.planDay("day-noise", dayCtx({ SPY: minutes(ramp(30, 0.00005)) }, { history30: { SPY: half(20) } })).target, {});
  assert.ok(R.planDay("day-noise", dayCtx({ SPY: minutes(ramp(30, 0.001)) }, { history30: { SPY: half(6) } })).skip);
});

test("last half-hour: decides once, 30 minutes before the close, in the first half-hour's direction", () => {
  const m = { SPY: minutes(ramp(360, 0.0001)), IWM: minutes(ramp(360, -0.0001)), IYR: minutes(ramp(360, 0.0001)) }, prevClose = { SPY: 100, IWM: 100 };
  const d = R.planDay("day-lasthalf", dayCtx(m, { prevClose }));
  near(d.target.SPY, 1 / 3); near(d.target.IWM, -1 / 3); assert.equal(d.target.IYR, undefined, "no prior close → no trade");
  assert.equal(R.planDay("day-lasthalf", dayCtx({ ...m, SPY: m.SPY.slice(0, 300), IWM: m.IWM.slice(0, 300), IYR: m.IYR.slice(0, 300) }, { prevClose })), null);
});

test("ledger: value only changes by P&L and costs, for longs, shorts and reversals", () => {
  const b = freshBook(), o = { cost: 0.001, at: 1, day: DAY, why: "t" };
  trade(b, "X", 100, 100, o); near(value(b), 30000 - 10);
  trade(b, "X", -100, 110, o); // sell 100 (+1000), then short 100
  near(value(b), 30000 - 10 + 1000 - 11 - 11);
  assert.deepEqual(b.trades.map((t) => t.side), ["SHORT", "SELL", "BUY"]);
  trade(b, "X", 0, 100, o); near(value(b), 30000 + 2000 - 10 - 22 - 10);
  near(b.won - b.lost + b.costs, 2000, 1e-6 + b.costs); assert.equal(b.closed, 2); assert.equal(b.wins, 2); assert.deepEqual(b.positions, {});
  near(b.won, value(b) - 30000);
});

test("opening fills: sells fund buys, a missing price is never guessed", () => {
  const t = R.byId("quant-haa"), b = freshBook(); trade(b, "SPY", 300, 100, { cost: 0, at: 1, day: "2026-12-01", why: "t" });
  b.pending = [{ sym: "BIL", weight: 1, openDay: DAY, why: "in" }, { sym: "SPY", weight: 0, openDay: DAY, why: "out" }];
  fillOpen(b, t, { day: DAY, min: 571, opens: { BIL: 90 }, at: 2, next: NEXT });
  assert.ok(!b.positions.BIL, "waits for the sale");
  fillOpen(b, t, { day: DAY, min: 572, opens: { BIL: 90, SPY: 101 }, at: 3, next: NEXT });
  assert.ok(b.positions.BIL && !b.positions.SPY && b.cash > -0.01);
  const s = freshBook(); s.pending = [{ sym: "SPY", weight: 0.5, openDay: DAY, why: "in" }];
  fillOpen(s, R.byId("swing-double7"), { day: DAY, min: 585, opens: {}, at: 4, next: NEXT });
  assert.equal(s.pending.length, 0); assert.match(s.error, /lapsed/); assert.equal(s.fills, 0);
});

test("day trader: fills after the decision, never on the bar it decided on, and ends the day flat", () => {
  const t = R.byId("day-vwap"), b = freshBook(), mem = new Map(), all = minutes(ramp(390, 0.0001));
  let first = null;
  for (let i = 1; i <= 392; i++) {
    const now = (T0 + i * 60) * 1000 + 20_000;
    stepDay(b, t, { ...dayCtx({ QQQ: all.filter((x) => (x.t + 60) * 1000 <= now) }), min: 570 + i, now }, mem);
    if (!first && b.trades.length) first = { ...b.trades[0] };
  }
  assert.equal(first.side, "BUY"); assert.equal(first.t, all[6].t * 1000, "decided at 9:35:20, filled at the 9:36 open");
  assert.deepEqual(b.positions, {}); assert.equal(b.pending.length, 0);
  assert.ok(b.trades[0].t < (T0 + 390 * 60) * 1000); assert.ok(b.cash > START);
});
const START = R.START;

test("day trader: a price gap lapses an entry, and an overnight leftover is closed at the next real price", () => {
  const t = R.byId("day-vwap"), b = freshBook(); b.pending = [{ sym: "QQQ", weight: 1, why: "x", decidedAt: T0 * 1000, day: DAY }];
  stepDay(b, t, { ...dayCtx({ QQQ: [] }), min: 580, now: (T0 + 600) * 1000 }, new Map());
  assert.equal(b.pending.length, 0); assert.equal(b.fills, 0);
  trade(b, "QQQ", 10, 100, { cost: 0, at: 1, day: "2026-12-21", why: "t" });
  const bars = minutes([100, 101, 102, 103]);
  stepDay(b, t, { ...dayCtx({ QQQ: bars.slice(0, 1) }), min: 571, now: (T0 + 65) * 1000 }, new Map());
  stepDay(b, t, { ...dayCtx({ QQQ: bars.slice(0, 3) }), min: 573, now: (T0 + 185) * 1000 }, new Map());
  assert.deepEqual(b.positions, {});
});

test("monthly rebalance: once at the start, then at month-end, and a missed month-end is caught up", () => {
  const t = R.byId("quant-haa"), b = freshBook(), plan = (day, next) => { const adj = Object.fromEntries(t.symbols.map((s) => [s, daily(ramp(420, 0.0005), day).map((x) => ({ day: x.day, close: x.close }))])); b.pending = []; assert.equal(planBook(b, t, { day, next, bars: {}, adjusted: adj, highs: {}, at: 1 }), null); return b.pending.length; };
  assert.ok(plan("2026-12-21", "2026-12-22") > 0); assert.equal(plan("2026-12-22", "2026-12-23"), 0);
  assert.ok(plan("2027-01-05", "2027-01-06") > 0, "Dec 31 was missed"); assert.equal(plan("2027-01-06", "2027-01-07"), 0);
  assert.ok(plan("2027-01-29", "2027-02-01") > 0);
});

test("status: profitable, losing or waiting, against the S&P over the same dates", () => {
  const s = summarize({ id: "x", name: "X", value: 30300, start: 30000, spx0: 100, spx: 102, trades: 3, closed: 2, wins: 1 });
  assert.equal(s.status, "profit"); near(s.lead, -0.01); assert.equal(s.winRate, 0.5);
  assert.equal(summarize({ value: 29000, start: 30000, trades: 1 }).status, "loss");
  assert.equal(summarize({ value: 30000, start: 30000, trades: 0 }).status, "waiting");
});

test("runner: plans after the close, fills at the next open, survives a failed save, keeps the main trader's record", async () => {
  let saved = null, fail = false, clk = { day: "2026-12-21", min: 985, trading: true, close: 960 }, bars = {};
  const main = { id: "swing", name: "Swing Trader", value: 31234, start: 30000, spx0: 100, spx: 101, trades: 9, closed: 4, wins: 3, info: { style: "RSI(2) pullback" } };
  const make = () => createDeskTraders({ store: { get: async (k) => (k === "books" && saved ? JSON.parse(saved) : null), set: async (_, v) => { if (fail) throw new Error("down"); saved = JSON.stringify(v); } }, clock: () => clk, now: () => T0 * 1000,
    nextSession: () => DAY, prevSession: () => "2026-12-21", minuteBars: async (s) => bars[s] || [], halfHours: async () => [], longHigh: async () => ({ high: 1e9, through: "2026-12-21" }),
    daily: async (s, day) => { const b = daily(ramp(420, 0.001), day); if (s === "SPY") Object.assign(b.at(-1), { close: b.at(-9).close, low: b.at(-9).low }); return { bars: b, adjusted: b.map((x) => ({ day: x.day, close: x.close })) }; },
    quotes: async (syms) => Object.fromEntries(syms.map((s) => [s, 100])), mainTraders: async () => ({ swing: main }) });
  const r = make(); await r.tick();
  assert.deepEqual(JSON.parse(saved).books["swing-double7"].pending.map((o) => [o.sym, o.openDay]), [["SPY", DAY]]);
  clk = { day: DAY, min: 571, trading: true, close: 960 }; bars.SPY = minutes([100]);
  fail = true; await r.tick(); assert.equal(JSON.parse(saved).books["swing-double7"].fills, 0);
  fail = false; await r.tick();
  assert.equal(JSON.parse(saved).books["swing-double7"].fills, 1, "filled once, after the store recovered");
  const v = await make().view("swing"); // a restarted server reads the same books
  assert.equal(v.traders.length, 4); assert.equal(v.traders[0].value, 31234); assert.equal(v.traders[0].main, true);
  assert.equal(v.traders[1].positions[0].sym, "SPY"); assert.equal(v.counts.started, 2);
  await assert.rejects(make().view("nope"));
});

test("loss guards: half size at -10%, quarter at -20%, and a day trader stops after losing 3%", () => {
  const b = freshBook(); assert.equal(guard(b), 1); b.cash = 26900; assert.equal(guard(b), 0.5); b.cash = 23900; assert.equal(guard(b), 0.25);
  const t = R.byId("day-vwap"), d = freshBook(), mem = new Map(), all = minutes([...ramp(12, 0.001), ...ramp(12, -0.012, 101)]);
  for (let i = 1; i <= 24; i++) { const now = (T0 + i * 60) * 1000 + 20_000; stepDay(d, t, { ...dayCtx({ QQQ: all.slice(0, i) }), min: 570 + i, now }, mem); }
  assert.equal(d.today.stopped, true); assert.deepEqual(d.positions, {}); assert.match(d.note, /done until tomorrow/);
});

test("replay: same rules, no look-ahead, and it says so when history is missing", async () => {
  const { replay } = require("../desk-traders-replay.js"), api = { freshBook, value, planBook, fillOpen }, t = R.byId("swing-double7");
  const wave = (n) => Array.from({ length: n }, (_, i) => 100 * Math.exp(0.0006 * i + 0.03 * Math.sin(i / 5))), n = 700;
  const mk = (c) => ({ bars: { SPY: daily(c), QQQ: daily(c) }, adjusted: { SPY: daily(c), QQQ: daily(c) }, spx: daily(c) });
  const a = await replay(t.id, mk(wave(n)), api); assert.equal(a.ok, true); assert.ok(a.trades > 5 && Number.isFinite(a.annual) && a.drop <= 0);
  const cut = weekdays(DAY, n)[500], full = mk(wave(n)), upto = (x) => x.filter((b) => b.day <= cut);
  const early = { bars: { SPY: upto(full.bars.SPY), QQQ: upto(full.bars.QQQ) }, adjusted: {}, spx: upto(full.spx) }, crash = wave(n).map((v, i) => (i > 500 ? v * 0.3 : v)), log = [];
  const spy = { ...api, fillOpen: (b, x, c) => { api.fillOpen(b, x, c); log.push(b.fills); } };
  await replay(t.id, early, spy); const first = log.splice(0); await replay(t.id, mk(crash), spy);
  assert.deepEqual(log.slice(0, first.length), first, "what happens later never changes an earlier trade");
  assert.equal((await replay(t.id, { bars: {}, adjusted: {}, spx: [] }, api)).ok, false);
});
