"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const H = require("../desk-traders-hours.js"), P = require("../premarket-core.js"), S = require("../hq-screens-core.js"), SM = require("../strategy-menu-core.js"), QTC = require("../quant-trader.js"), DTC = require("../daytrade-core.js");
const { createDeskRisk } = require("../desk-risk.js");
const day = "2026-12-22", at = (min, close = 960) => H.phaseAt({ day, min, trading: true, close });

test("every minute from 9 PM to 8 PM belongs to one session, and 8-9 PM to none", () => {
  for (const [min, id] of [[-180, "night"], [239, "night"], [240, "pre"], [569, "pre"], [570, "regular"], [959, "regular"], [960, "post"], [1199, "post"]]) assert.equal(at(min).id, id);
  assert.equal(at(1200), null); assert.equal(H.phaseAt({ day, min: 600, trading: false, close: 960 }), null);
  assert.equal(at(800, 780).id, "post"); assert.equal(at(1020, 780), null, "a 1 PM close ends at 5 PM");
  assert.equal(at(600).extra, 0); assert.ok(at(0).extra > at(300).extra);
});

test("outside 9:30-4 the price is that session's newest real trade, or the old quote with its old time", () => {
  const now = 1e12, q = { price: 100, prevClose: 98, marketTime: now - 3600e3, postMarket: { price: 103, marketTime: now - 200e3 }, preMarket: { price: 90, marketTime: now - 9e6 } };
  const x = H.sessionQuote(q, at(1000), { now, tick: { p: 104, t: now - 5e3 } });
  assert.equal(x.price, 104); assert.equal(x.marketTime, now - 5e3); assert.equal(x.regularPrice, 100); assert.ok(Math.abs(x.changePct - (104 / 98 - 1) * 100) < 1e-9);
  assert.equal(H.sessionQuote(q, at(1000), { now, tick: { p: 104, t: now + 5e3 } }).price, 103, "a print from the future is ignored");
  assert.equal(H.sessionQuote({ price: 100, marketTime: 5 }, at(0), { now }).marketTime, 5, "no overnight print: nothing invented");
  assert.equal(H.sessionQuote(q, at(700), { now }), q, "the regular session is untouched");
  assert.equal(H.withinLimit("BUY", 101.5, 100), false); assert.equal(H.withinLimit("BUY", 90, 100), true); assert.equal(H.withinLimit("SELL", 98.5, 100), false);
});

test("the opening-range rule reads each session's own first minutes and is flat before it ends", () => {
  for (const [min, from] of [[-175, -180], [245, 240], [965, 960]]) {
    const xs = H.asDaySession(at(min)), t0 = 1_800_000_000 - (1_800_000_000 % 60);
    const raw = Array.from({ length: 5 }, (_, i) => ({ t: t0 + i * 60, d: day, m: from + i, o: 100 + i * 0.1, h: 100.2 + i * 0.1, l: 99.9 + i * 0.1, c: 100.1 + i * 0.1, v: 0 }));
    const bars = xs.bars([{ ...raw[0], t: t0 - 60, m: from - 1 }, ...raw]);
    assert.equal(bars.length, 5); assert.equal(bars[0].m, 570); assert.ok(xs.close <= DTC.CLOSE);
    const idea = SM.dayIdea("orb5", "SPY", bars, { day, now: (t0 + 5 * 60 + 5) * 1000, close: xs.close });
    assert.equal(idea.dir, "long"); assert.ok(from + (bars.at(-1).m - 570) + 1 + idea.hold < at(min).to, "out before the session ends");
  }
});

test("quant fills outside the regular session pay the extra spread", () => {
  const o = [{ side: "BUY", sym: "SPY", shares: 10, to: 0.1 }], a = QTC.fillOrders({ cash: 30000, positions: {} }, o, { SPY: 100 }, 1, "x"), b = QTC.fillOrders({ cash: 30000, positions: {} }, o, { SPY: 100 }, 1, "x", 0.0008);
  assert.ok(Math.abs((a.cash - b.cash) - 0.8) < 1e-6);
});

test("the risk desk works outside regular hours: SPY must be fresh, holdings use their last real trade, a dead SPY blocks", async () => {
  let time = 1e12, spyAge = 0;
  const clock = () => ({ day, min: 300, close: 960, trading: true, open: true, ext: true }), make = () => createDeskRisk({ store: { get: async () => null, set: async () => {} }, now: () => time, clock, sessionOf: () => ({ day, min: 300 }), previousDay: () => "2026-12-21", loadBooks: async () => {},
    books: () => [{ bot: "swing", cash: 29000, lots: [{ sym: "XYZ", sign: 1, shares: 10, risk: () => 5 }] }, { bot: "day", cash: 30000, lots: [] }, { bot: "quant", cash: 30000, lots: [] }],
    quotes: async (l) => Object.fromEntries(l.map((s) => [s, { price: s === "^VIX" ? 16 : 100, changePct: 0, marketTime: time - (s === "SPY" ? spyAge : 14 * 3600e3) }])),
    closes: async () => new Map(Array.from({ length: 62 }, (_, i) => [String(i).padStart(3, "0"), 100 + i + (i % 2)])) });
  const order = { bot: "swing", sym: "AAPL", sign: 1, shares: 5, price: 100, riskPerShare: 8 };
  const a = make(); await a.prepare(["AAPL"]); assert.ok(a.reserve(order).shares > 0, a.view().error || "blocked");
  spyAge = 10 * 60e3; const b = make(); await b.prepare(["AAPL"]); assert.equal(b.reserve(order).shares, 0);
});

test("the pre-market desk covers after-hours to 8 PM and the overnight session with real overnight prints", () => {
  assert.equal(P.phase({ wd: "Sun", min: 1300, nightFor: day }), "night"); assert.equal(P.phase({ wd: "Sun", min: 1300 }), "off");
  assert.equal(P.row("A", { price: 100, overnight: { price: 110, marketTime: 1e6 } }, 1e6, "night").gapPct, 10);
});

test("HQ screens show what the bot read, and are empty when it recorded nothing", () => {
  const list = [{ sym: "AAA", px: 10, last: 10, m200: 9, rsi2: 5, setup: true }, { sym: "BBB", px: 20, last: 20, m200: 25, rsi2: 50, exitSignal: true }];
  const t = S.swingTable({ list, held: ["BBB"] }); assert.equal(t.rows[0][0].text, "BBB"); assert.equal(t.rows[0][4].text, "SELL"); assert.equal(t.rows[1][4].text, "BUY");
  assert.equal(S.swingTable({}).rows.length, 0); assert.equal(S.chart("A", "x", [1]), null); assert.deepEqual(S.log(null), []);
  const b = (m) => ({ m, o: 1, h: 2, l: 1, c: 1.5 }), st = (bars, x = {}) => S.dayTable({ bars: { SPY: bars }, ...x }).rows[0][4].text;
  assert.equal(st([]), "no data"); assert.equal(st([b(570), b(571)]), "range…"); assert.equal(st([570, 571, 572, 573, 574].map(b)), "deciding"); assert.equal(st([574, 600].map(b)), "no trade"); assert.equal(st([b(600)], { tried: { SPY: "long" } }), "done");
  const q = S.quantTable({ decision: { d: day, ranked: [{ s: "GLD", m12: 0.2 }], target: { GLD: 0.3 } }, orders: [{ sym: "GLD", side: "BUY" }] }); assert.deepEqual(q.rows[0].map((x) => x.text), ["GLD", "+20.0%", "30%", "BUY"]);
});

test("a finished day's blank close is filled with that day's official price, and nothing else is", () => {
  const M = require("../market-data-core.js"), dayOf = (s) => new Date(s * 1000).toISOString().slice(0, 10), open = Date.parse("2026-12-22T14:30:00Z") / 1000, end = open + 390 * 60;
  const r = (x = {}, close = null) => ({ timestamp: [open - 86400, open], indicators: { quote: [{ close: [727, close] }] }, meta: { regularMarketPrice: 728.7, regularMarketTime: end, currentTradingPeriod: { regular: { start: open, end } }, ...x } });
  const last = (v, now) => M.fillLastClose(v, dayOf, now).indicators.quote[0].close[1];
  assert.equal(last(r(), end + 60), 728.7);
  assert.equal(last(r({ currentTradingPeriod: { regular: { start: open + 86400, end: end + 86400 } } }), end + 40000), 728.7, "next morning");
  const a = r(); a.indicators.adjclose = [{ adjclose: [726, null] }]; last(a, end + 60); assert.deepEqual(a.indicators.adjclose[0].adjclose, [726, 728.7]);
  assert.equal(last(r({ regularMarketTime: end - 3600 }), end - 3500), null, "session still running");
  assert.equal(last(r({ regularMarketTime: end - 86400 }), end + 60), null, "quote from another day");
  assert.equal(last(r({}, 730), end + 60), 730, "a published close is never replaced");
});

test("a previous close from the wrong day is corrected from the source's own percent change", () => {
  const { prevCloseOf } = require("../market-data-core.js");
  assert.ok(Math.abs(prevCloseOf({ regularMarketPrice: 7318.07, chartPreviousClose: 7301.33, regularMarketChangePercent: -0.423 }) - 7349.16) < 0.05);
  assert.equal(prevCloseOf({ regularMarketPrice: 728.7, chartPreviousClose: 731.48, regularMarketChangePercent: -0.38 }), 731.48, "agrees: left alone");
  assert.equal(prevCloseOf({ regularMarketPrice: 10, chartPreviousClose: 9 }), 9);
});
