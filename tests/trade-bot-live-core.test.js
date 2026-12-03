"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createActivityLog, currentActivity, recentFills } = require("../trade-bot-live-core.js");

test("strategy activity keeps current work separate from bounded decisions", () => {
  const log = createActivityLog(2);
  log.update("day", "working", "Scanning", "Reading completed minute bars", { at: 1000 });
  assert.deepEqual(log.read("day").events, []);
  log.update("day", "queued", "Paper buy queued", "Range closed up", { sym: "SPY", at: 2000, event: true });
  log.update("day", "queued", "Paper buy queued", "Range closed up", { sym: "SPY", at: 3000, event: true });
  assert.equal(log.read("day").events.length, 1);
  log.update("day", "blocked", "Order expired", "The entry bar was too old", { sym: "SPY", at: 4000, event: true });
  log.update("day", "idle", "Entry window ended", "Waiting for the next session", { at: 5000, event: true });
  assert.deepEqual(log.read("day").events.map((event) => event.t), [5000, 4000]);
  assert.deepEqual(log.read("quant"), { current: null, events: [] });
});

test("activity explains the real opening and planning windows, and shows active work and risk", () => {
  const session = { trading: true, open: true, day: "2026-12-02", min: 571, openMinute: 570, close: 960 };
  const state = { at: 1000, session, duty: true, entryStart: 575, entryEnd: 578, quantPlanAt: 985, quantOpenEnd: 600 };
  assert.match(currentActivity("day", state).why, /9:30–9:34/);
  assert.match(currentActivity("day", { ...state, session: { ...session, min: 610 } }).why, /entry window has ended/);
  assert.match(currentActivity("day", { ...state, dayHalted: true }).title, /Daily loss/);
  assert.match(currentActivity("swing", { ...state, marketBlocked: "SPY quote hasn't updated for 20+ minutes" }).why, /SPY quote/);
  assert.match(currentActivity("quant", state).why, /4:25 PM ET/);
  const earlyClose = { ...session, close: 780, open: false };
  assert.match(currentActivity("quant", { ...state, session: earlyClose, quantPlanAt: 805 }).why, /1:25 PM ET/);
  const queued = { ...state, pendingCount: 2, quantExecuteDay: "2026-12-03" };
  assert.match(currentActivity("quant", queued).why, /2026-12-03 market open/);
  const logged = { phase: "working", title: "Comparing asset momentum", why: "Reading daily prices", at: 800 };
  assert.equal(currentActivity("quant", { ...state, busy: true, logged }), logged);
  assert.equal(currentActivity("quant", { ...state, duty: false }).title, "Outside bot work hours");
  assert.match(currentActivity("swing", { ...state, session: { ...session, trading: false } }).why, /closed today/);
});

test("live fills preserve ledger prices, timestamps, reasons and identity", () => {
  const history = [{ id: "saved-id", t: 10, side: "SELL", sym: "SPY", shares: 2, price: 100, why: "Trend reversal", pnl: 2 }];
  assert.deepEqual(recentFills("quant", history, (trade) => trade.pnl - 1), [{ ...history[0], pnl: 1 }]);
  const native = { ...history[0], id: undefined };
  const snapshot = recentFills("swing", [native], () => null);
  assert.equal(snapshot[0].id, recentFills("swing", [{ ...native }], () => null)[0].id);
  assert.notEqual(snapshot[0].id, recentFills("swing", [{ ...native, why: "Stop loss" }], () => null)[0].id);
  const withMarketTime = recentFills("swing", [{ ...native, marketTime: 5 }], () => null)[0];
  assert.equal(withMarketTime.id, snapshot[0].id);
  assert.equal(withMarketTime.t, 5, "chart uses the authoritative quote time when the fill used a fresh observed quote");
  assert.equal(withMarketTime.recordedAt, 10);
  assert.deepEqual(recentFills("swing", [native], () => null, 0), []);
});
