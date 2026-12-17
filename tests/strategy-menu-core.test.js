// Trader strategy menu (2026-12-03): three published strategies per trader, switched from Trade Desk.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const SM = require("../strategy-menu-core.js");
const QT = require("../quant-trader.js");
const DTC = require("../daytrade-core.js");
const DP = require("../day-pullback-core.js");
const XB = require("../extra-bots-core.js");

test("each trader has three strategies; defaults are the published ones", () => {
  for (const b of SM.BOTS) assert.equal(SM.MENU[b].length, 3);
  assert.deepEqual(SM.normalize(null), { swing: { key: "rsi2", since: null, prev: null }, day: { key: "orb5", since: null, prev: null }, quant: { key: "tsmom", since: null, prev: null } });
  assert.equal(SM.normalize({ day: { key: "nope" } }).day.key, "orb5");
});

test("pick switches one trader, rejects unknown keys, and the view marks the active one", () => {
  const r = SM.pick(null, "day", "vwap", 5);
  assert.equal(r.ok && r.changed, true);
  assert.deepEqual(r.picks.day, { key: "vwap", since: 5, prev: "orb5" });
  assert.equal(r.picks.swing.key, "rsi2");
  assert.equal(SM.pick(r.picks, "day", "vwap").changed, false);
  assert.equal(SM.pick(r.picks, "day", "tsmom").ok, false);
  assert.equal(SM.pick(r.picks, "nobody", "rsi2").ok, false);
  const v = SM.view(r.picks).day;
  assert.equal(v.active, "vwap");
  assert.deepEqual(v.options.filter((o) => o.active).map((o) => o.key), ["vwap"]);
});

test("swing: each strategy's buy and sell rule", () => {
  const base = { last: 100, m200: 90, m5: 102, full200: true };
  assert.equal(SM.swingSignal("rsi2", { ...base, rsi2: 5 }).setup, true);
  assert.equal(SM.swingSignal("rsi2", { ...base, rsi2: 5, last: 85 }).setup, false, "below the 200-day");
  assert.equal(SM.swingSignal("double7", { ...base, lo7: 100, hi7: 108 }).setup, true);
  assert.equal(SM.swingSignal("double7", { ...base, lo7: 98, hi7: 108 }).setup, false);
  assert.equal(SM.swingSignal("double7", { ...base, lo7: 95, hi7: 100 }).exitSignal, true);
  assert.equal(SM.swingSignal("cumrsi", { ...base, rsi2: 15, rsi2Prev: 12 }).setup, true);
  assert.equal(SM.swingSignal("cumrsi", { ...base, rsi2: 25, rsi2Prev: 12 }).setup, false);
  assert.equal(SM.swingSignal("cumrsi", { ...base, rsi2: 70, rsi2Prev: 50 }).exitSignal, true);
  const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i) * 3);
  const x = SM.swingInputs(closes, XB.rsi);
  assert.equal(x.lo7, Math.min(...closes.slice(-7))); assert.equal(x.hi7, Math.max(...closes.slice(-7)));
  assert.ok(x.rsi2Prev >= 0 && x.rsi2Prev <= 100);
});

// minute bars from 9:30 ET
function session(day, t0, closes, vol = 1000) {
  return closes.map((c, i) => { const o = i ? closes[i - 1] : closes[0] - 0.1; return { d: day, m: DTC.OPEN + i, t: t0 + i * 60, o, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, c, v: vol }; });
}
const day = "2026-12-03", t0 = 1_800_000_000 - (1_800_000_000 % 60);
const rising = (n) => Array.from({ length: n }, (_, i) => 500 + i * 0.1);
const nowAfter = (bars) => (bars.at(-1).t + 61) * 1000;

test("day: orb5 decides at 9:35, orb15 at 9:45, vwap at 10:00; nothing outside its window", () => {
  for (const [key, n] of [["orb5", 5], ["orb15", 15], ["vwap", 30]]) {
    const bars = session(day, t0, rising(n));
    const idea = SM.dayIdea(key, "SPY", bars, { day, now: nowAfter(bars) });
    assert.ok(idea, `${key} should signal`); assert.equal(idea.dir, "long");
    assert.ok(Math.abs(idea.targetDistance - 10 * idea.stopDistance) < 1e-9);
    const early = session(day, t0, rising(n - 1));
    assert.equal(SM.dayIdea(key, "SPY", early, { day, now: nowAfter(early) }), null, `${key} too early`);
    const late = session(day, t0, rising(n + 4));
    assert.equal(SM.dayIdea(key, "SPY", late, { day, now: nowAfter(late) }), null, `${key} too late`);
  }
  const bars = session(day, t0, rising(30));
  assert.ok(SM.dayIdea("vwap", "SPY", bars, { day, now: nowAfter(bars) }).stop < bars.at(-1).c, "vwap long stops below price");
  assert.equal(SM.dayIdea("orb5", "AAPL", session(day, t0, rising(5)), { day, now: nowAfter(session(day, t0, rising(5))) }), null);
});

test("day: an order from every menu strategy can fill at the next minute's open, long and short", () => {
  for (const key of SM.MENU.day.map((s) => s.key)) for (const side of [1, -1]) {
    const n = SM.decideAfter(key), bars = session(day, t0, rising(n).map((c) => 500 + side * (c - 499.9)).map((c) => +c.toFixed(2)));
    if (side < 0) Object.assign(bars[0], { o: 500, h: 500.05 });
    const last = bars.at(-1), now = nowAfter(bars), idea = SM.dayIdea(key, "SPY", bars, { day, now });
    assert.equal(idea && idea.side, side, `${key} ${side} should signal`);
    const fillAt = DTC.paperEntryMinute(last, now, DTC.CLOSE, 90);
    const bar = { d: day, t: fillAt, m: last.m + (fillAt - last.t) / 60, o: last.c, h: last.c + 0.05, l: last.c - 0.05, c: last.c, v: 1000 };
    const fill = DP.openPullback({ day, side, idea, decisionAt: now, fillAt }, bar, { now: (fillAt + 61) * 1000 });
    assert.ok(fill, `${key} ${idea.dir} order should fill`);
    assert.equal(fill.entry, last.c); assert.equal(fill.stop, idea.stop);
  }
});

test("quant: dual momentum holds at most 3 uptrending assets; parity holds all 8", () => {
  const path = (n, drift, start = 100, wiggle = 0.004) => Array.from({ length: n }, (_, i) => start * Math.exp(drift * i + wiggle * Math.sin(i * 1.7)));
  const n = 400, px = { SPY: path(n, 0.0009), EFA: path(n, 0.0007), EEM: path(n, -0.0006), VNQ: path(n, 0.0005), IEF: path(n, 0.0002, 100, 0.001),
    TLT: path(n, -0.0006), GLD: path(n, 0.0011), DBC: path(n, -0.0006), BIL: path(n, 0.00015, 100, 0.00001), HYG: path(n, 0.0002) };
  const held = (d) => Object.keys(d.w).filter((s) => s !== QT.QT_CASH).sort();
  assert.deepEqual(held(QT.decide(px, { mode: "dual" })), ["EFA", "GLD", "SPY"]);
  assert.equal(held(QT.decide(px, { mode: "parity" })).length, 8);
  assert.deepEqual(held(QT.decide(px)), ["EFA", "GLD", "IEF", "SPY", "VNQ"]);
  for (const mode of ["dual", "parity", "tsmom"]) { const d = QT.decide(px, { mode }); assert.ok(Math.abs(Object.values(d.w).reduce((a, b) => a + b, 0) - 1) < 1e-6, mode); }
});
