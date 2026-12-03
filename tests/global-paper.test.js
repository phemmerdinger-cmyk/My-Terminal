"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../global-paper-core.js");
const { createGlobalPaper } = require("../global-paper.js");
const M = 60_000, DAY = 1440 * M, stamp = Date.parse;
const bar = (t, p) => ({ time: t / 1000, open: p, close: p, high: p * 1.004, low: p * 0.996 });

test("review pauses all seven days in Eastern time and requires a completed same-day review", () => {
  const winter = stamp("2026-12-05T14:00:00Z"), summer = stamp("2026-07-04T13:00:00Z");
  for (const start of [winter, summer]) {
    assert.equal(G.marketReview(start - 1).allowsOrders, true);
    assert.equal(G.marketReview(start, start).active, true);
    assert.equal(G.marketReview(start + 30 * M - 1, start).allowsOrders, false);
    assert.equal(G.marketReview(start + 30 * M, start - DAY).allowsOrders, false);
    assert.equal(G.marketReview(start + 30 * M, start).allowsOrders, true);
  }
});

test("global fills require a timestamped fresh market print and honor each instrument's session", () => {
  const at = stamp("2026-12-05T14:00:00Z"), q = { provider: "yahoo", price: 100, marketTime: at - M };
  const { ["BTC-USD"]: crypto, ["EURUSD=X"]: fx, ["7203.T"]: eq } = G.MARKETS;
  assert.equal(G.eligibleQuote(crypto, q, at), true);
  assert.equal(G.eligibleQuote(crypto, { ...q, provider: "coinbase" }, at), false);
  assert.equal(G.eligibleQuote(crypto, { ...q, provider: "coinbase", verifiedMarketTime: true }, at), true);
  assert.equal(G.eligibleQuote(crypto, { ...q, delayMin: 15 }, at), false);
  assert.equal(G.eligibleQuote(crypto, q, at, at - M), false);
  assert.equal(G.eligibleQuote(fx, q, at), false);
  assert.equal(G.eligibleQuote(eq, q, at), false);
  assert.equal(G.eligibleQuote(eq, { ...q, periods: { regular: { start: at - 10 * M, end: at + M } } }, at), true);
  assert.equal(G.eligibleQuote(eq, { ...q, periods: { regular: { start: at - 10 * M, end: at } } }, at), false);
});

function sample(at) {
  const dayBars = Array.from({ length: 145 }, (_, i) => bar(at - (147 - i) * DAY, 100 + i + (i % 3) * 0.4));
  dayBars.push(...[229, 216, 201].map((price, i) => bar(at - (2 - i) * DAY, price)));
  const five = Array.from({ length: 25 }, (_, i) => bar(at - (26 - i) * 5 * M, i === 24 ? 102 : 100));
  return { dayBars, five };
}

test("each bot uses its own crypto horizon, waits for a later quote, and saves its own fill", async () => {
  let now = stamp("2026-12-05T12:00:00Z");
  const { dayBars, five } = sample(now);
  let saved;
  const deps = {
    store: { get: async () => saved, set: async (_, next) => { saved = structuredClone(next); } },
    quotes: async () => ({ "BTC-USD": { provider: "yahoo", currency: "USD", price: 103, marketTime: now - 1 } }),
    history: async (sym, intraday) => intraday ? five : dayBars, usdQuote: async (_, q) => q,
    blocked: () => false, clock: () => now,
  };
  const desk = createGlobalPaper(deps);
  await desk.tick();
  const reasons = { swing: /RSI/, day: /two hours/, quant: /90-session/ };
  for (const bot of Object.keys(reasons)) {
    const view = await desk.view(bot);
    assert.equal(view.trades.length, 0);
    assert.match(view.pending[0].why, reasons[bot]);
  }
  await desk.tick();
  assert.equal((await desk.view("day")).trades.length, 0);
  now += M;
  await desk.tick();
  const afterRestart = createGlobalPaper(deps);
  for (const bot of Object.keys(reasons)) {
    const view = await afterRestart.view(bot);
    assert.equal(view.trades.length, 1);
    assert.match(view.trades[0].why, reasons[bot]);
    assert.ok(view.cash < 5000 && view.cash >= 0);
    assert.equal(view.positions[0].market, "Spot crypto");
  }
});

test("a pending global order cannot fill at the review boundary and requires a new signal and quote afterward", async () => {
  let now = stamp("2026-12-05T13:59:00Z");
  const { dayBars } = sample(now);
  let saved;
  const desk = createGlobalPaper({
    store: { get: async () => saved, set: async (_, next) => { saved = structuredClone(next); } },
    quotes: async () => ({ "BTC-USD": { provider: "yahoo", currency: "USD", price: 105, marketTime: now - 1 } }),
    history: async () => dayBars, usdQuote: async (_, q) => q, blocked: () => false, clock: () => now,
  });
  await desk.tick("swing");
  assert.equal((await desk.view("swing")).pending.length, 1);
  now += M;
  await desk.tick();
  assert.equal((await desk.view("swing")).trades.length, 0);
  assert.equal((await desk.view("swing")).pending.length, 0);
  now += 30 * M;
  await desk.tick("swing");
  assert.equal((await desk.view("swing")).trades.length, 0);
  assert.equal((await desk.view("swing")).pending.length, 1);
  now += M;
  await desk.tick("swing");
  assert.equal((await desk.view("swing")).trades.length, 1);
});

test("foreign equity breakouts use the local opening window while forex uses a rolling hour", () => {
  const open = stamp("2026-12-03T08:00:00Z"), at = open + 20 * M;
  const equity = G.MARKETS["SHEL.L"], forex = G.MARKETS["EURUSD=X"];
  const opening = [0, 5, 10, 15].map((min) => bar(open + min * M, min === 15 ? 104 : 100));
  const session = { periods: { regular: { start: open, end: open + 510 * M } } };
  const stock = G.daySignal(equity, opening, null, 104, at, session);
  assert.match(stock.why, /15-minute local opening range/);
  assert.equal(stock.expires, open + 500 * M);
  assert.equal(G.daySignal(equity, opening.slice(1), null, 104, at, session), null);
  const hourly = Array.from({ length: 13 }, (_, i) => bar(at - (13 - i) * 5 * M, i === 12 ? 1.02 : 1));
  assert.match(G.daySignal(forex, hourly, null, 1.02, at, {}).why, /previous hour/);
});

test("9:30 AM to 4:00 PM New York time on weekdays is US-market time; global books open nothing then", () => {
  const ny = (iso) => Date.parse(iso); // EST in December: UTC−5
  assert.equal(G.usHours(ny("2026-12-03T14:29:00Z")), false, "9:29 AM");
  assert.equal(G.usHours(ny("2026-12-03T14:30:00Z")), true, "9:30 AM");
  assert.equal(G.usHours(ny("2026-12-03T20:59:00Z")), true, "3:59 PM");
  assert.equal(G.usHours(ny("2026-12-03T21:00:00Z")), false, "4:00 PM");
  assert.equal(G.usHours(ny("2026-12-05T15:00:00Z")), false, "Saturday");
});
