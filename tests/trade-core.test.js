// Trade page helpers: indicator math against hand-checked values, timeframe map, formats, order estimate.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const T = require("../public/trade-core.js");
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("SMA and EMA: warm-up nulls, then the textbook values", () => {
  const s = T.sma([1, 2, 3, 4, 5], 3);
  assert.deepEqual(s.slice(0, 2), [null, null]); close(s[2], 2); close(s[4], 4);
  const e = T.ema([1, 2, 3, 4, 5], 3); // seed SMA(1,2,3)=2; k=0.5 → 3, 4
  assert.deepEqual(e.slice(0, 2), [null, null]); close(e[2], 2); close(e[3], 3); close(e[4], 4);
});

test("RSI: 100 when it only rises, 0 when it only falls, Wilder smoothing in between", () => {
  const up = Array.from({ length: 20 }, (_, i) => 100 + i), dn = up.slice().reverse();
  assert.equal(T.rsi(up, 14)[19], 100); assert.equal(T.rsi(dn, 14)[19], 0);
  assert.equal(T.rsi(up, 14)[13], null, "needs 14 changes first");
  const r = T.rsi([10, 11, 10, 11, 10, 11], 2); // first value: avg up 0.5, avg down 0.5 → 50
  close(r[2], 50);
});

test("VWAP resets each New York day and skips zero-volume bars", () => {
  const d1 = Date.parse("2026-12-02T15:00:00Z") / 1000, d2 = Date.parse("2026-12-03T15:00:00Z") / 1000;
  const c = [{ time: d1, high: 11, low: 9, close: 10, volume: 100 }, { time: d1 + 60, high: 21, low: 19, close: 20, volume: 300 },
    { time: d1 + 120, high: 30, low: 30, close: 30, volume: 0 }, { time: d2, high: 51, low: 49, close: 50, volume: 10 }];
  const v = T.vwap(c);
  close(v[0], 10); close(v[1], 17.5); close(v[2], 17.5); close(v[3], 50, 1e-9);
  assert.deepEqual(T.vwap([{ time: d1, high: 1, low: 1, close: 1, volume: 0 }]), [null]);
});

test("timeframes ask the server for supported ranges; chart lines drop warm-up values", () => {
  for (const [k, v] of Object.entries(T.TIMEFRAMES)) assert.ok(v.range && v.interval, k);
  assert.equal(T.TIMEFRAMES["1D"].interval, "1d");
  const c = [{ time: 1 }, { time: 2 }, { time: 3 }];
  assert.deepEqual(T.line(c, [null, 5, 6]), [{ time: 2, value: 5 }, { time: 3, value: 6 }]);
});

test("paper fill markers follow the chart symbol and wait for a matching candle", () => {
  const open = Date.parse("2026-12-02T14:30:00Z") / 1000;
  const candles = [{ time: open }, { time: open + 600 }];
  const fills = [
    { t: (open + 650) * 1000, sym: "SPY", side: "SELL" },
    { t: (open + 400) * 1000, sym: "SPY", side: "BUY" },
    { t: (open + 950) * 1000, sym: "SPY", side: "SELL" },
    { t: (open + 260) * 1000, sym: "QQQ", side: "BUY" },
    { t: (open + 60) * 1000, sym: "SPY", side: "BUY" },
  ];
  assert.deepEqual(T.paperFillMarkers(candles, fills, "SPY", "5m").map(({ time, text, shape }) => [time, text, shape]), [
    [open, "BUY", "arrowUp"], [open + 600, "SELL", "arrowDown"],
  ]);
});

test("daily and weekly markers use the trading day and week in New York", () => {
  const ts = (s) => Date.parse(s) / 1000;
  const wed = ts("2026-12-02T14:30:00Z"), mon = ts("2026-11-30T14:30:00Z");
  const fills = [{ t: ts("2026-12-02T20:59:00Z") * 1000, sym: "SPY", side: "COVER" },
    { t: ts("2026-12-07T14:30:00Z") * 1000, sym: "SPY", side: "SELL" }];
  assert.deepEqual(T.paperFillMarkers([{ time: wed }], fills, "SPY", "1D").map((m) => m.time), [wed]);
  assert.deepEqual(T.paperFillMarkers([{ time: mon }], fills, "SPY", "1W").map((m) => m.time), [mon]);
});

test("formats, tickers and the order estimate", () => {
  assert.equal(T.usd(-1234.5), "−$1,234.50"); assert.equal(T.pct(1.234), "+1.23%"); assert.equal(T.pct(-0.5, 1), "−0.5%");
  assert.equal(T.vol(1_250_000), "1.25M"); assert.equal(T.usd(NaN), "—");
  assert.equal(T.cleanSym(" nvda go"), "NVDA"); assert.equal(T.cleanSym("^gspc"), "^GSPC"); assert.equal(T.cleanSym("b@d!"), null); assert.equal(T.cleanSym(""), null);
  assert.deepEqual(T.estimate({ side: "BUY", mode: "shares", qty: "10", price: 100, cost: 0.00075 }), { ok: true, shares: 10, value: 1000, fees: 0.75, side: "BUY" });
  close(T.estimate({ side: "BUY", mode: "amount", qty: 500, price: 200, cost: 0 }).shares, 2.5);
  assert.equal(T.estimate({ side: "SELL", mode: "all", price: 50, cost: 0, held: 0 }).ok, false);
  assert.equal(T.estimate({ side: "BUY", mode: "shares", qty: 5, price: null, cost: 0 }).ok, false);
});

test("markets catalog, the account's own buy/sell prices, and P&L at a stop or target", () => {
  const all = Object.values(T.CATALOG).flat();
  assert.ok(all.length > 150, "a wide catalog");
  assert.equal(new Set(all).size, all.length, "no duplicates across categories");
  for (const s of all) assert.ok(/^[A-Z0-9^][A-Z0-9.\-=]{0,20}$/.test(s), s + " is a symbol the account accepts");
  const fp = T.fillPrices(100, 0.00075); close(fp.buy, 100.075); close(fp.sell, 99.925); close(fp.spreadBps, 15);
  assert.equal(T.fillPrices(null, 0.001), null);
  const lp = T.levelPnl({ dir: "long", entry: 100, shares: 10, level: 94 }); close(lp.usd, -60); close(lp.pct, -6);
  const sp = T.levelPnl({ dir: "short", entry: 50, shares: 2, mult: 100, level: 45 }); close(sp.usd, 1000); close(sp.pct, 10);
});

test("prices in US dollars: dollar quotes pass through, pence become pounds, no rate means unknown", () => {
  assert.equal(T.usdPrice(100, "USD"), 100); assert.equal(T.usdPrice(100, undefined), 100);
  close(T.usdPrice(3425, "JPY", 1 / 160), 21.40625);
  close(T.usdPrice(3813.5, "GBp", 1.3), 49.5755);
  assert.equal(T.usdPrice(10, "HKD", null), null);
  assert.deepEqual(T.majorOf("GBX"), { ccy: "GBP", div: 100 });
  assert.ok(T.CATALOG["Forex Majors"].every((s) => /USD=X$/.test(s)), "tradable FX majors are quoted in dollars");
});

test("trade trips: entries pair with exits first in first out, shorts included, open trades stay open", () => {
  const f = (t, side, shares, price, sym = "MSFT") => ({ t, side, shares, price, sym });
  const trips = T.tradeTrips([
    f(5, "SELL", 3, 110), f(1, "BUY", 2, 100), f(2, "BUY", 2, 104), f(6, "SHORT", 1, 112), f(7, "COVER", 1, 108),
    f(3, "BUY", 9, 1, "KO"), f(8, "BUY", 1, 109),
  ], "MSFT");
  assert.equal(trips.length, 4);
  const [a, b, c, d] = trips;
  assert.deepEqual([a.dir, a.open, a.exitPx, a.pnl], ["long", false, 110, 20], "first lot fully closed at 110: +$20");
  assert.deepEqual([b.dir, b.open, b.exitPx, b.pnl], ["long", true, 110, 6], "second lot half closed: +$6 so far, still open");
  assert.deepEqual([c.dir, c.open, c.pnl], ["short", false, 4], "short 112 → cover 108: +$4");
  assert.deepEqual([d.open, d.exitT, d.pnl], [true, null, null], "fresh buy with no exit yet");
  assert.equal(T.tripPnl(d, 111), 2); assert.equal(T.tripPnl(c, 100), 12);
  const orphan = T.tradeTrips([f(1, "SELL", 2, 50)], "MSFT")[0];
  assert.deepEqual([orphan.entryT, orphan.exitT, orphan.pnl], [null, 1, null], "exit without a recorded entry: no made-up P&L");
});

test("candleAt finds the 5-minute and daily candle a fill belongs to", () => {
  const c = [{ time: 1000 }, { time: 1300 }, { time: 1600 }];
  assert.equal(T.candleAt(c, 1450, "5m"), 1300); assert.equal(T.candleAt(c, 2000, "5m"), null);
});

test("All uses monthly candles and places fills in the correct month", () => {
  const t = (date) => Date.parse(date) / 1000;
  const c = [{ time: t("2026-01-01T00:00:00Z") }, { time: t("2026-02-01T00:00:00Z") }];
  assert.deepEqual(T.TIMEFRAMES["1Mo"], { range: "max", interval: "1mo", intraday: false });
  assert.equal(T.candleAt(c, t("2026-01-26T15:00:00Z"), "1Mo"), c[0].time);
  assert.equal(T.candleAt(c, t("2026-02-26T15:00:00Z"), "1Mo"), c[1].time);
  assert.equal(T.candleAt(c, t("2026-03-02T15:00:00Z"), "1Mo"), null);
});

test("foreign charts convert to US$ bar by bar at each bar's own exchange rate", () => {
  const c = [{ time: 100, open: 1000, high: 1100, low: 900, close: 1000, volume: 5 }, { time: 200, open: 1000, high: 1000, low: 1000, close: 1000 }];
  const fx = [{ time: 90, close: 0.8 }, { time: 190, close: 0.5 }]; // GBP per US$
  const u = T.usdCandles(c, fx, 100); // pence → pounds → dollars
  close(u[0].close, 12.5); close(u[0].high, 13.75); assert.equal(u[0].volume, 5);
  close(u[1].close, 20, 1e-9);
  assert.equal(T.usdCandles(c, [], 100), null, "no rate → no made-up conversion");
});

test("risk sizing: being stopped out loses the chosen percent, costs included, and cash is a hard limit", () => {
  const r = T.riskSize({ equity: 30000, riskPct: 1, entry: 100, stop: 95, cost: 0.001, buyingPower: 30000 });
  assert.ok(r.ok); const lose = r.shares * (5 + 0.195); assert.ok(Math.abs(lose - 300) < 0.01); assert.ok(Math.abs(r.risk - 300) < 0.01); assert.equal(r.capped, false);
  const c = T.riskSize({ equity: 30000, riskPct: 2, entry: 100, stop: 99.5, buyingPower: 5000 }); assert.equal(c.capped, true); assert.equal(c.shares, 50); assert.equal(c.risk, 25);
  assert.ok(T.riskSize({ equity: 30000, riskPct: 1, entry: 100, stop: 105, dir: "short", buyingPower: 30000 }).ok);
  for (const bad of [{ stop: null }, { stop: 101 }, { stop: 95, riskPct: 0 }, { stop: 95, entry: null }, { stop: 95, equity: null }]) assert.equal(T.riskSize({ equity: 30000, riskPct: 1, entry: 100, buyingPower: 1e6, ...bad }).ok, false);
  assert.match(T.riskSize({ equity: 30000, riskPct: 1, entry: 5000, stop: 4900, mult: 50, whole: true, buyingPower: 1e6 }).why, /too small/);
});
test("positions without a stop, and the opening chart", () => {
  const p = [{ sym: "A", value: 5000, stop: null }, { sym: "B", value: 9000, stop: 10 }, { sym: "C", value: 1000 }], u = T.unprotected(p, 30000);
  assert.equal(u.count, 2); assert.equal(u.value, 6000); assert.equal(u.weight, 0.2);
  assert.equal(T.startSymbol("1299.HK", p), "B"); assert.equal(T.startSymbol("C", p), "C"); assert.equal(T.startSymbol("SPY", []), "SPY");
});
test("pre-trade facts: size, stop, earnings and overlap, with gaps named instead of guessed", () => {
  const f = T.preTrade({ sym: "NVDA", dir: "long", orderValue: 9000, held: 3000, equity: 30000, stop: null, earnings: { date: "2026-12-24", hour: "amc" }, overlap: [{ sym: "AMD", corr: 0.81 }, { sym: "KO", corr: 0.1 }], today: "2026-12-22" }).map((x) => x.text).join("|");
  assert.match(f, /40% of your account/); assert.match(f, /No stop loss/); assert.match(f, /in 2 days, after the close/); assert.match(f, /AMD \(0\.81\)/); assert.doesNotMatch(f, /KO/);
  assert.deepEqual(T.preTrade({ sym: "X", orderValue: 1000, equity: 30000, stop: 9, earnings: null, overlap: [], today: "2026-12-22" }), []);
  assert.match(T.preTrade({ sym: "X", orderValue: 1000, equity: 30000, stop: 9, earnings: undefined, today: "2026-12-22" })[0].text, /Couldn't check/);
  const c = (k) => Array.from({ length: 60 }, (_, i) => ({ time: 1.79e9 + i * 86400, close: 100 + k * Math.sin(i) })); assert.ok(T.correlation(c(1), c(2)) > 0.99); assert.equal(T.correlation(c(1).slice(0, 20), c(2)), null);
});
test("live account: positions re-value at live prices, cash and unpriced positions stay put", () => {
  const a = { value: 10000, positions: [{ sym: "A", dir: "long", shares: 10, cost: 100, price: 110, pnl: 100, value: 1100, priced: true }, { sym: "S", dir: "short", shares: 5, cost: 50, price: 50, pnl: 0, value: 250, priced: true }, { sym: "X", dir: "long", shares: 1, cost: 1, price: null, priced: false }] };
  const n = T.markLive(a, { A: 112, S: 48, X: 9 }); assert.equal(n.positions[0].pnl, 120); assert.equal(n.positions[1].pnl, 10); assert.equal(n.value, 10030); assert.equal(n.positions[2].price, null); assert.equal(T.markLive(a, { A: 110 }), a);
});

test("the newest real trade wins, whichever session it came from", () => {
  const T = require("../public/trade-core.js"), q = { price: 475.64, marketTime: 100, preMarket: { price: 470, marketTime: 50 }, postMarket: { price: 479.8, marketTime: 200 } };
  assert.equal(T.newestPrice(q), 479.8); assert.equal(T.newestPrice({ ...q, marketTime: 300 }), 475.64); assert.equal(T.newestPrice({ ...q, overnight: { fresh: true, price: 481 } }), 481); assert.equal(T.newestPrice({ price: 5 }), 5); assert.equal(T.newestPrice(null), undefined);
});
