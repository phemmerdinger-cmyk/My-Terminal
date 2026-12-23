// Desk traders in the 23-hour market. All prices here are made up for the tests.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const H = require("../desk-traders-hours.js");
const R = require("../desk-traders-core.js");
const { createDeskTraders, freshBook, trade, fillExt, stepDay, value } = require("../desk-traders-runner.js");

const hol = new Set(["2026-12-25", "2027-01-01"]), early = new Set(["2026-12-24"]);
const isT = (d) => { const w = new Date(d + "T12:00:00Z").getUTCDay(); return w > 0 && w < 6 && !hol.has(d); };
const at = (day, min) => H.tradeClock({ day, min }, isT, (d) => (early.has(d) ? 780 : 960));
const id = (day, min) => { const s = H.sessionAt(at(day, min)); return s && s.id; };
const DAY = "2026-12-22", MID = Date.UTC(2026, 11, 22, 5) / 1000; // midnight ET
const bar = (m, c, o = c) => ({ d: DAY, m, t: MID + m * 60, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 0 });
const run = (from, closes) => closes.map((c, i) => bar(from + i, c, i ? closes[i - 1] : c));
const up = (n, k = 0.0003) => Array.from({ length: n }, (_, i) => 100 * (1 + k * i));

test("the 23-hour day: evening belongs to the next date, 8-9 PM is closed, weekends and holidays are off", () => {
  assert.deepEqual(at("2026-12-21", 1260), { day: DAY, min: -180, trading: true, close: 960 });
  assert.deepEqual(["2026-12-21|1230", "2026-12-21|1261", "2026-12-22|60", "2026-12-22|300", "2026-12-22|600", "2026-12-22|1000"].map((x) => { const [d, m] = x.split("|"); return id(d, +m); }), [null, "night", "night", "pre", "regular", "post"]);
  assert.equal(id("2026-12-20", 1265), "night", "Sunday 9 PM opens the week");
  assert.equal(id("2026-12-18", 1265), null, "Friday 8 PM ends it");
  assert.equal(id("2026-12-19", 700), null);
  assert.equal(id("2026-12-23", 1265), "night"); assert.equal(id("2026-12-24", 1265), null, "no Christmas Eve night session");
  assert.equal(id("2026-12-31", 1265), null, "nor New Year's Eve");
  assert.equal(id("2026-12-24", 800), "post"); assert.equal(id("2026-12-24", 1100), null, "1 PM closes end after-hours at 5 PM");
});

const sess = (min) => H.sessionAt(at(DAY, min));
test("average-price trend: every half hour, only when clear of costs, flat before the session ends", () => {
  const ctx = (b) => ({ day: DAY, sess: sess(300), minute: { QQQ: b }, prevClose: {} });
  assert.equal(H.planExt("day-vwap", ["QQQ"], ctx(run(240, up(30)))).target.QQQ, 1);
  assert.equal(H.planExt("day-vwap", ["QQQ"], ctx(run(240, up(30, -0.0003)))).target.QQQ, -1);
  assert.deepEqual(H.planExt("day-vwap", ["QQQ"], ctx(run(240, up(30, 0.000005)))).target, {});
  assert.equal(H.planExt("day-vwap", ["QQQ"], ctx(run(240, up(31)))), null);
  assert.ok(H.planExt("day-vwap", ["QQQ"], ctx([bar(240, 100), bar(275, 101)])).skip, "too few prices, no trade");
  assert.deepEqual(H.planExt("day-vwap", ["QQQ"], ctx([bar(240, 100), bar(562, 101)])).target, {});
});

test("noise band: that session's own normal moves; sits out overnight; never levered", () => {
  const hist = []; for (let k = 1; k <= 16; k++) for (let i = 0; i < 11; i++) hist.push({ d: `2026-12-${String(k).padStart(2, "0")}`, m: 240 + 30 * i, o: 100, c: 100.2 });
  const ctx = (x) => ({ day: DAY, sess: sess(300), minute: { SPY: run(240, up(30)) }, prevClose: { SPY: 100 }, historyExt: { SPY: hist }, ...x });
  assert.deepEqual(H.planExt("day-noise", ["SPY"], ctx()).target, { SPY: 1 });
  assert.deepEqual(H.planExt("day-noise", ["SPY"], ctx({ minute: { SPY: run(240, up(30, 0.00002)) } })).target, {});
  assert.ok(H.planExt("day-noise", ["SPY"], ctx({ historyExt: {} })).skip);
  assert.ok(H.planExt("day-noise", ["SPY"], ctx({ sess: sess(-100), minute: { SPY: run(-180, up(30)) } })).skip);
});

test("last half-hour: first half-hour of the session, traded in its last, stale symbols left out", () => {
  const s = sess(1000), full = run(960, up(180, 0.0001)), d = H.planExt("day-lasthalf", ["SPY", "IWM", "IYR"], { day: DAY, sess: s, minute: { SPY: full, IWM: full.map((b) => ({ ...b, c: 200 - b.c })), IYR: full.slice(0, 100) }, prevClose: { SPY: 100, IWM: 100, IYR: 99 } });
  assert.ok(Math.abs(d.target.SPY - 1 / 3) < 1e-9); assert.ok(Math.abs(d.target.IWM + 1 / 3) < 1e-9); assert.equal(d.target.IYR, undefined);
});

test("daily orders: fill at a fresh real price after the decision and within 1%, otherwise wait for 9:30", () => {
  const t = R.byId("swing-double7"), s = sess(1000), T = (MID + 990 * 60) * 1000, o = { sym: "SPY", weight: 0.5, why: "in", ref: 100, decidedAt: T, openDay: "2026-12-23" };
  const go = (price, atMs, order = o) => { const b = freshBook(); b.pending = [{ ...order }]; fillExt(b, t, { day: DAY, prices: { SPY: { price, at: atMs } }, now: T + 120e3, sess: s }); return b; };
  const ok = go(100.5, T + 60e3); assert.equal(ok.fills, 1); assert.equal(ok.pending.length, 0); assert.match(ok.trades[0].why, /after-hours/);
  assert.ok(Math.abs(ok.trades[0].price / 100.5 - 1 - t.cost - s.extra) < 1e-6, "wider cost than the regular session");
  assert.equal(go(100.5, T - 1).fills, 0, "a price from before the decision"); assert.equal(go(101.5, T + 60e3).fills, 0, "past the limit");
  assert.equal(go(100.5, T - 600e3).fills, 0, "stale"); assert.equal(go(100.5, T + 60e3, { ...o, ref: null, decidedAt: null }).fills, 0, "orders queued by the old version keep their 9:30 fill");
  const b = freshBook(); trade(b, "QQQ", 290, 100, { cost: 0, at: 1, day: "2026-12-01", why: "x" }); b.pending = [{ ...o, sym: "QQQ", weight: 0 }, { ...o }];
  fillExt(b, t, { day: DAY, prices: { SPY: { price: 100, at: T + 60e3 } }, now: T + 120e3, sess: s }); assert.equal(b.fills, 1, "the buy waits for the sale that pays for it");
});

test("a full day: trades in several sessions, ends each one flat, never fills on a bar it decided on", () => {
  const t = R.byId("day-vwap"), b = freshBook(), mem = new Map(), wave = (m) => 100 * (1 + 0.004 * Math.sin(m / 70)), all = [];
  for (let m = -180; m < 1200; m++) if (m < 236 || m >= 240) all.push(bar(m, wave(m), wave(m - 1)));
  const flat = [];
  for (let m = -179; m <= 1205; m++) {
    const s = H.sessionAt({ day: DAY, min: m, trading: true, close: 960 }); if (!s) continue;
    const now = (MID + m * 60) * 1000 + 20_000;
    stepDay(b, t, { day: DAY, close: 960, min: m, now, minute: { QQQ: all.filter((x) => (x.t + 60) * 1000 <= now) }, history30: {}, prevClose: {}, sess: s }, mem);
    if ([239, 570, 963, 1205].includes(m)) flat.push(Object.keys(b.positions).length);
  }
  assert.deepEqual(flat, [0, 0, 0, 0]);
  const when = new Set(b.trades.map((x) => { const m = x.t / 60000 - MID / 60; return m < 240 ? "night" : m < 570 ? "pre" : m < 960 ? "regular" : "post"; }));
  assert.ok(when.has("night") && when.has("pre") && when.has("post"), [...when].join());
  assert.ok(Math.abs(value(b) - b.cash) < 1e-6);
});

test("a feed that stops before the session ends: the position is closed by the clock, not carried into the next session", () => {
  const t = R.byId("day-lasthalf"), b = freshBook(), mem = new Map(), first = run(240, up(30, -0.0002)), all = [...first, ...run(270, Array(285).fill(99.4))]; // last print 9:14, as SPY did on 2026-12-22
  let held = 0;
  for (let m = 241; m <= 570; m++) {
    const now = (MID + m * 60) * 1000 + 20_000;
    stepDay(b, t, { day: DAY, close: 960, min: m, now, minute: { SPY: all.filter((x) => (x.t + 60) * 1000 <= now) }, prevClose: { SPY: 100 }, sess: H.sessionAt({ day: DAY, min: m, trading: true, close: 960 }) }, mem);
    held = Math.max(held, Object.keys(b.positions).length);
  }
  assert.equal(held, 1, "it did trade"); assert.deepEqual(b.positions, {}); assert.equal(b.pending.length, 0);
});

test("last half-hour outside regular hours ignores moves too small to pay for the trade", () => {
  const d = H.planExt("day-lasthalf", ["SPY"], { day: DAY, sess: sess(1000), minute: { SPY: run(960, up(180, 0.000001)) }, prevClose: { SPY: 100 } });
  assert.deepEqual(d.target, {});
});

test("limit price: a jump past it skips the entry but still closes a reversal", () => {
  const t = R.byId("day-vwap"), s = sess(300), b = freshBook(), dec = (MID + 300 * 60) * 1000;
  trade(b, "QQQ", 100, 100, { cost: 0, at: 1, day: DAY, why: "x", extra: { sess: "pre" } });
  b.pending = [{ sym: "QQQ", weight: -1, why: "r", decidedAt: dec, day: DAY, ref: 100 }];
  stepDay(b, t, { day: DAY, close: 960, min: 302, now: dec + 120e3, minute: { QQQ: [bar(301, 99, 99)] }, prevClose: {}, sess: s }, new Map());
  assert.deepEqual(b.positions, {}); assert.match(b.error, /limit/);
});

test("runner: overnight needs a real price source; without one it waits and says so", async () => {
  let saved = null, ready = false, clk = { day: DAY, min: -149, trading: true, close: 960 }; const bars = run(-180, up(34));
  const make = () => createDeskTraders({ store: { get: async (k) => (k === "books" && saved ? JSON.parse(saved) : null), set: async (_, v) => { saved = JSON.stringify(v); } }, clock: () => clk, now: () => (MID + clk.min * 60) * 1000 + 20_000,
    nextSession: () => "2026-12-23", prevSession: () => "2026-12-21", minuteBars: async () => { throw new Error("daytime feed must not be used at night"); }, halfHours: async () => [], daily: async () => { throw new Error("x"); }, longHigh: async () => null,
    quotes: async (syms) => Object.fromEntries(syms.map((s) => [s, 100])), nightReady: async () => ready, nightBars: async (s) => (s === "QQQ" ? bars.filter((b) => b.m < clk.min) : []) });
  const r = make(); await r.tick();
  assert.match(JSON.parse(saved).books["day-vwap"].note, /Robinhood/); assert.equal(JSON.parse(saved).books["day-vwap"].fills, 0);
  ready = true; clk = { ...clk, min: -150 }; await r.tick(); assert.equal(JSON.parse(saved).books["day-vwap"].pending.length, 1);
  clk = { ...clk, min: -148 }; await r.tick(); assert.equal(JSON.parse(saved).books["day-vwap"].fills, 1);
  assert.equal((await r.view("day")).session, "overnight");
});
