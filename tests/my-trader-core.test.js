const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../my-trader-core.js");

const NOW = Date.UTC(2026, 10, 24, 16, 0);
const q = (price, ago = 10_000) => ({ price, marketTime: NOW - ago });

test("a buy fills immediately at a fresh quote plus modeled cost, and cash drops", () => {
  const st = M.fresh(NOW);
  const r = M.place(st, { side: "buy", sym: "aapl", shares: 10 }, { now: NOW, open: true, quote: q(200) });
  assert.equal(r.ok, true); assert.equal(r.filled, true);
  assert.equal(r.trade.price, 200.15);
  assert.equal(st.positions.AAPL.shares, 10);
  assert.equal(st.cash, 30000 - 2001.5);
  assert.equal(st.firstTrade, NOW);
});

test("a dollar-amount buy buys fractional shares", () => {
  const st = M.fresh(NOW);
  M.place(st, { side: "BUY", sym: "SPY", amount: 1000 }, { now: NOW, open: true, quote: q(500) });
  assert.ok(Math.abs(st.positions.SPY.shares - 1000 / 500.375) < 1e-3);
  assert.ok(Math.abs(st.cash - 29000) < 0.1);
});

test("orders wait when the market is closed or the quote is stale, and fill only with a quote stamped after the order", () => {
  const st = M.fresh(NOW);
  const r = M.place(st, { side: "BUY", sym: "MSFT", shares: 5 }, { now: NOW, open: false, quote: q(400) });
  assert.equal(r.filled, false); assert.equal(st.pending.length, 1);
  const stale = M.place(st, { side: "BUY", sym: "NVDA", shares: 1 }, { now: NOW, open: true, quote: q(100, 10 * 60_000) });
  assert.equal(stale.filled, false);
  // a quote from before the order doesn't count
  assert.equal(M.work(st, { MSFT: { price: 400, marketTime: NOW - 1000 } }, { now: NOW + 60_000, open: true }).length, 0);
  const done = M.work(st, { MSFT: { price: 401, marketTime: NOW + 30_000 } }, { now: NOW + 60_000, open: true });
  assert.equal(done.length, 1); assert.equal(st.positions.MSFT.shares, 5); assert.equal(st.pending.length, 1);
  assert.equal(M.work(st, {}, { now: NOW + 60_000, open: false }).length, 0, "nothing fills while closed");
});

test("sells realize profit after costs; can't sell what you don't own or more than you own", () => {
  const st = M.fresh(NOW);
  M.place(st, { side: "BUY", sym: "KO", shares: 10 }, { now: NOW, open: true, quote: q(60) });
  assert.match(M.place(st, { side: "SELL", sym: "PEP", shares: 1 }, { now: NOW, open: true, quote: q(1) }).error, /choose Short/);
  assert.match(M.place(st, { side: "SELL", sym: "KO", shares: 11 }, { now: NOW, open: true, quote: q(70) }).error, /only have 10/);
  const r = M.place(st, { side: "SELL", sym: "KO", all: true }, { now: NOW + 1, open: true, quote: q(70) });
  assert.equal(r.filled, true); assert.equal(st.positions.KO, undefined);
  assert.ok(Math.abs(r.trade.pnl - (70 * (1 - M.COST) - 60 * (1 + M.COST)) * 10) < 0.02);
  assert.equal(M.stats(st).wins, 1);
});

test("can't spend more cash than the account has", () => {
  const st = M.fresh(NOW);
  const r = M.place(st, { side: "BUY", sym: "BRK.B", shares: 100 }, { now: NOW, open: true, quote: q(500) });
  assert.equal(r.ok, false); assert.match(r.error, /Not enough cash/);
  assert.equal(st.cash, 30000); assert.deepEqual(st.positions, {});
});

test("bad input is rejected", () => {
  const st = M.fresh(NOW);
  for (const o of [{ side: "HOLD", sym: "A", shares: 1 }, { side: "BUY", sym: "not a ticker!", shares: 1 }, { side: "BUY", sym: "A" }, { side: "BUY", sym: "A", shares: 1, amount: 5 }, { side: "BUY", sym: "A", shares: -3 }])
    assert.equal(M.validate(st, o).ok, false, JSON.stringify(o));
});

test("cancel removes a waiting order; value marks positions and flags missing prices", () => {
  const st = M.fresh(NOW);
  const r = M.place(st, { side: "BUY", sym: "XOM", shares: 2 }, { now: NOW, open: false });
  assert.equal(M.cancel(st, r.order.id), true); assert.equal(st.pending.length, 0);
  M.place(st, { side: "BUY", sym: "XOM", shares: 10 }, { now: NOW, open: true, quote: q(100) });
  assert.equal(M.value(st, { XOM: 110 }).value, Math.round((st.cash + 1100) * 100) / 100);
  assert.deepEqual(M.value(st, {}).missing, ["XOM"]);
});

test("mark keeps one point per day and starts the S&P benchmark at the first mark", () => {
  const st = M.fresh(NOW);
  M.mark(st, { day: "2026-11-24", value: 30000, spx: 6000, now: NOW });
  assert.equal(st.equity.length, 0, "nothing recorded before the first trade");
  M.place(st, { side: "BUY", sym: "SPY", shares: 1 }, { now: NOW, open: true, quote: q(600) });
  M.mark(st, { day: "2026-11-24", value: 30010, spx: 6000, now: NOW });
  M.mark(st, { day: "2026-11-24", value: 30020, spx: 6010, now: NOW + 60_000 });
  M.mark(st, { day: "2026-11-25", value: 30050, spx: 6020, now: NOW + 864e5 });
  assert.equal(st.spx0, 6000);
  assert.deepEqual(st.equity.map((p) => p.v), [30020, 30050]);
});

test("short then cover: proceeds come in, profit when the price falls, value counts the short as owed", () => {
  const st = M.fresh(NOW);
  const r = M.place(st, { side: "SHORT", sym: "NVDA", shares: 40, note: "Uncertainty" }, { now: NOW, open: true, quote: q(180) });
  assert.equal(r.filled, true);
  assert.equal(st.positions.NVDA.dir, "short");
  assert.ok(Math.abs(st.cash - (30000 + 40 * 180 * (1 - M.COST))) < 0.02);
  assert.ok(Math.abs(M.value(st, { NVDA: 170 }).value - (st.cash - 40 * 170)) < 0.02);
  assert.match(M.place(st, { side: "BUY", sym: "NVDA", shares: 1 }, { now: NOW, open: true, quote: q(170) }).error, /Cover it before buying/);
  assert.match(M.place(st, { side: "SELL", sym: "NVDA", shares: 1 }, { now: NOW, open: true, quote: q(170) }).error, /Use Cover/);
  const c = M.place(st, { side: "COVER", sym: "NVDA", all: true }, { now: NOW + 1, open: true, quote: q(170) });
  assert.equal(c.filled, true); assert.equal(st.positions.NVDA, undefined);
  assert.ok(Math.abs(c.trade.pnl - (180 * (1 - M.COST) - 170 * (1 + M.COST)) * 40) < 0.05);
  assert.ok(Math.abs(st.cash - (30000 + c.trade.pnl)) < 0.05);
  assert.equal(M.stats(st).closed, 1);
});

test("shorts must be backed by free cash, so total shorts can't exceed the account", () => {
  const st = M.fresh(NOW);
  assert.equal(M.place(st, { side: "SHORT", sym: "TSLA", amount: 29000 }, { now: NOW, open: true, quote: q(250) }).ok, true);
  assert.ok(M.buyingPower(st, { TSLA: 250 }) < 1100);
  assert.match(M.place(st, { side: "SHORT", sym: "AMD", amount: 5000 }, { now: NOW, open: true, quote: q(100) }).error, /free cash/);
  assert.match(M.place(st, { side: "BUY", sym: "AMD", amount: 5000 }, { now: NOW, open: true, quote: q(100) }).error, /Not enough cash/);
});

test("a short that loses half its entry price is bought back automatically", () => {
  const st = M.fresh(NOW);
  M.place(st, { side: "SHORT", sym: "GME", shares: 10 }, { now: NOW, open: true, quote: q(20) });
  assert.equal(M.work(st, { GME: { price: 25, marketTime: NOW + 50_000 } }, { now: NOW + 60_000, open: true }).length, 0);
  const done = M.work(st, { GME: { price: 31, marketTime: NOW + 110_000 } }, { now: NOW + 120_000, open: true });
  assert.equal(done.length, 1); assert.equal(st.positions.GME, undefined);
  assert.match(st.trades[0].auto, /Automatic buy-back/); assert.ok(st.trades[0].pnl < 0);
});

test("borrow fee is charged once per day on open shorts", () => {
  const st = M.fresh(NOW);
  M.place(st, { side: "SHORT", sym: "SPY", amount: 10000 }, { now: NOW, open: true, quote: q(500) });
  assert.equal(M.borrow(st, { day: "2026-11-24", px: { SPY: 500 } }), 0, "first day starts the clock");
  const cash = st.cash, fee = M.borrow(st, { day: "2026-11-25", px: { SPY: 500 } });
  assert.ok(Math.abs(fee - st.positions.SPY.shares * 500 * M.BORROW_YR / 360) < 0.01);
  assert.equal(M.borrow(st, { day: "2026-11-25", px: { SPY: 500 } }), 0, "not twice in one day");
  assert.ok(Math.abs(st.cash - (cash - fee)) < 0.01);
});

test("multi-asset: futures trade in whole contracts with the multiplier, prices on the tick", () => {
  const st = M.fresh(1000), now = 10_000, q = { price: 5000.1, marketTime: now - 1000 };
  assert.equal(M.place(st, { side: "BUY", sym: "ES=F", shares: 0.5 }, { now, open: true, quote: q }).ok, false, "no fractional contracts");
  assert.equal(M.place(st, { side: "BUY", sym: "ES=F", amount: 1000 }, { now, open: true, quote: q }).ok, false, "one ES contract is ~$250,000 cash-backed");
  const st2 = M.fresh(1000); st2.cash = st2.start = 1_000_000;
  const r = M.place(st2, { side: "BUY", sym: "ES=F", shares: 2 }, { now, open: true, quote: q });
  assert.ok(r.filled); assert.equal(r.trade.mult, 50);
  assert.equal(r.trade.price % 0.25, 0, "fill on a quarter-point tick");
  assert.ok(Math.abs(r.trade.amount - 2 * 50 * r.trade.price) < 0.01);
  const v = M.value(st2, { "ES=F": r.trade.price + 10 });
  assert.ok(Math.abs(v.value - (1_000_000 + 2 * 50 * 10)) < 0.01, "10 points × $50 × 2 contracts = $1,000");
  const s = M.place(st2, { side: "SELL", sym: "ES=F", all: true }, { now: now + 5000, open: true, quote: { price: r.trade.price + 10, marketTime: now + 4000 } });
  assert.equal(s.trade.pnl, (s.trade.price - r.trade.price) * 2 * 50, "P&L = fill-to-fill points × $50 × 2 contracts (costs are inside the fill prices)");
});

test("multi-asset: indexes can't be traded; each market keeps its own hours", () => {
  const st = M.fresh(1000);
  assert.match(M.place(st, { side: "BUY", sym: "^GSPC", shares: 1 }).error, /index/);
  const now = 10_000, crypto = { price: 60000, marketTime: now - 500 };
  const r = M.place(st, { side: "BUY", sym: "BTC-USD", amount: 600 }, { now, open: (sym) => sym === "BTC-USD", quote: crypto });
  assert.ok(r.filled, "crypto fills while stocks are closed");
  const p = M.place(st, { side: "BUY", sym: "AAPL", shares: 1 }, { now, open: (sym) => sym === "BTC-USD", quote: { price: 190, marketTime: now - 500 } });
  assert.equal(p.filled, false);
  assert.equal(M.work(st, { AAPL: { price: 190, marketTime: now + 100 } }, { now: now + 1000, open: () => false }).length, 0, "stock order waits for its own open");
});

test("multi-asset: a delayed feed (Yahoo futures ~10 min) still counts as fresh for its delay", () => {
  const now = 1_000_000;
  assert.equal(M.usable({ price: 1, marketTime: now - 11 * 60_000 }, now), false);
  assert.equal(M.usable({ price: 1, marketTime: now - 11 * 60_000, delayMin: 10 }, now), true);
});

test("shared S&P race: My Trader keeps its account but compares from the race start with the bots' S&P baseline", () => {
  const M = require("../my-trader-core.js");
  const race = { id: "r1", at: 1_000_000, spx0: 6000 };
  // never traded: base is exactly the $30,000 start, and daily marks start even before a trade
  const a = M.fresh(0);
  assert.equal(M.joinRace(a, race, { day: "2026-12-02", value: 30000 }), true);
  assert.deepEqual([a.race.base, a.race.spx0, a.race.at], [M.START, 6000, 1_000_000]);
  assert.equal(M.joinRace(a, race, { day: "2026-12-02", value: 1 }), false, "joins a race only once");
  M.mark(a, { day: "2026-12-02", value: 30000, spx: 6010, now: 1_000_100 });
  assert.equal(a.equity.length, 1); assert.equal(a.spx0, null, "own lifetime baseline untouched");
  const rv = M.raceView(a);
  assert.deepEqual([rv.startValue, rv.spx0, rv.since, rv.race], [M.START, 6000, 1_000_000, true]);
  // traded before the race: base is its own recorded mark near the start, older days are left out of the race window
  const b = { ...M.fresh(0), firstTrade: 10, spx0: 5800, equity: [{ d: "2026-12-01", v: 31000, spx: 5900 }, { d: "2026-12-02", v: 31500, spx: 6020 }],
    intraday: [{ t: 1_000_000 - 30 * 60_000, v: 30900 }, { t: 1_000_000 + 2 * 60_000, v: 31200 }] };
  assert.equal(M.joinRace(b, race, { day: "2026-12-02", value: 31500 }), true);
  assert.equal(b.race.base, 31200); assert.equal(b.race.baseAt, 1_000_000 + 2 * 60_000);
  assert.deepEqual(M.raceView(b).equity.map((p) => p.d), ["2026-12-02"]);
  assert.equal(b.spx0, 5800, "lifetime S&P baseline kept");
  // traded before, no mark near the start: uses the live mark now; no value at all → doesn't join
  const c = { ...M.fresh(0), firstTrade: 10 };
  assert.equal(M.joinRace(c, race, { day: "2026-12-02", value: 0 }), false);
  assert.equal(M.joinRace(c, race, { day: "2026-12-02", value: 29000, now: 2_000_000 }), true);
  assert.deepEqual([c.race.base, c.race.baseAt], [29000, 2_000_000]);
  // no race joined: lifetime view as before
  assert.equal(M.raceView(M.fresh(0)).race, false);
  assert.equal(M.joinRace(M.fresh(0), { id: "x", at: 1, spx0: null }, { day: "d" }), false);
});

test("stop loss and take profit: validated against the price, then close the whole position on a fresh quote", () => {
  const st = M.fresh(NOW);
  M.place(st, { side: "BUY", sym: "AAPL", shares: 10 }, { now: NOW, open: true, quote: q(200) });
  assert.equal(M.setBrackets(st, "AAPL", { stop: 205 }, 200).ok, false, "a long's stop must be below the price");
  assert.equal(M.setBrackets(st, "AAPL", { target: 190 }, 200).ok, false, "a long's target must be above the price");
  assert.equal(M.setBrackets(st, "MSFT", { stop: 1 }, 200).ok, false, "no position");
  assert.deepEqual(M.setBrackets(st, "aapl", { stop: "190", target: 220 }, 200), { ok: true, sym: "AAPL", stop: 190, target: 220 });
  const later = NOW + 60_000, Q = (p) => ({ AAPL: { price: p, marketTime: later - 5_000 } });
  assert.equal(M.work(st, Q(200), { now: later, open: true }).length, 0, "between the levels nothing happens");
  const hit = M.work(st, Q(188.5), { now: later, open: true });
  assert.equal(hit.length, 1); assert.equal(hit[0].order.bracket, "stop");
  assert.equal(st.positions.AAPL, undefined, "closed");
  assert.match(st.trades[0].auto || "", /Stop loss/);
  assert.equal(st.trades[0].quote, 188.5, "fills at the quote through the gap, not at the stop level");
});

test("a short's take profit sits below the price and closes it with a buy-back", () => {
  const st = M.fresh(NOW);
  M.place(st, { side: "SHORT", sym: "TSLA", shares: 4 }, { now: NOW, open: true, quote: q(300) });
  assert.equal(M.setBrackets(st, "TSLA", { target: 310 }, 300).ok, false);
  assert.equal(M.setBrackets(st, "TSLA", { stop: 330, target: 270 }, 300).ok, true);
  const later = NOW + 60_000;
  const r = M.work(st, { TSLA: { price: 269, marketTime: later - 1000 } }, { now: later, open: true });
  assert.equal(r[0].order.side, "COVER"); assert.equal(r[0].order.bracket, "target"); assert.equal(st.positions.TSLA, undefined);
  assert.equal(M.setBrackets(st, "TSLA", { stop: null }, 300).ok, false, "nothing left to protect");
});

test("foreign-currency quotes become US dollars before any fill; pence are divided by 100; no rate means no price", () => {
  assert.equal(M.quoteCcy("USD"), null);
  assert.deepEqual(M.quoteCcy("GBp"), { ccy: "GBP", div: 100 });
  const toyota = M.toUsd({ price: 3425, dayHigh: 3448, currency: "JPY", marketTime: NOW }, 1 / 160);
  assert.ok(Math.abs(toyota.price - 21.40625) < 1e-9); assert.equal(toyota.localPrice, 3425); assert.equal(toyota.priceCurrency, "USD");
  const shell = M.toUsd({ price: 3813.5, currency: "GBp" }, 1.3); assert.ok(Math.abs(shell.price - 49.5755) < 1e-9);
  assert.equal(M.toUsd({ price: 10, currency: "HKD" }, null).price, null, "no rate → unusable");
  const spy = { price: 500, currency: "USD" }; assert.equal(M.toUsd(spy, 1), spy, "dollar quotes pass through");
  // a converted quote fills in dollars
  const st = M.fresh(NOW);
  M.place(st, { side: "BUY", sym: "7203.T", shares: 10 }, { now: NOW, open: true, quote: { price: toyota.price, marketTime: NOW - 1000 } });
  assert.ok(st.cash > 30000 - 300, "about $214 spent, not $34,250");
  assert.equal(M.fxTradable({ assetClass: "forex" }, { currency: "JPY" }), false, "USDJPY is quoted in yen");
  assert.equal(M.fxTradable({ assetClass: "forex" }, { currency: "USD" }), true);
  assert.equal(M.fxTradable({ assetClass: "stock" }, { currency: "JPY" }), true, "stocks are converted instead");
});

test("queued and limit orders keep their stop and target, and a limit never fills worse than its price", () => {
  const M = require("../my-trader-core.js"), t0 = 1_800_000_000_000, q = (price, dt = 0) => ({ price, marketTime: t0 + dt });
  let st = M.fresh(t0), r = M.place(st, { side: "BUY", sym: "SPY", shares: 2, stop: 95, target: 110 }, { now: t0, open: false, quote: q(100) });
  assert.equal(r.filled, false); M.work(st, { SPY: q(100, 60e3) }, { now: t0 + 61e3, open: true });
  assert.equal(st.positions.SPY.stop, 95); assert.equal(st.positions.SPY.target, 110);
  st = M.fresh(t0); r = M.place(st, { side: "BUY", sym: "SPY", shares: 2, type: "limit", trigger: 98, stop: 95 }, { now: t0, open: true, quote: q(100) });
  assert.equal(r.filled, false); M.work(st, { SPY: q(98, 1e3) }, { now: t0 + 2e3, open: true }); assert.equal(st.pending.length, 1, "98 plus costs is above the limit");
  M.work(st, { SPY: q(97.9, 3e3) }, { now: t0 + 4e3, open: true }); assert.equal(st.pending.length, 0); assert.ok(st.trades[0].price <= 98); assert.equal(st.positions.SPY.stop, 95);
  st = M.fresh(t0); M.place(st, { side: "BUY", sym: "SPY", shares: 1, type: "stop", trigger: 102 }, { now: t0, open: true, quote: q(100) });
  M.work(st, { SPY: q(101, 1e3) }, { now: t0 + 2e3, open: true }); assert.equal(st.pending.length, 1); M.work(st, { SPY: q(102.5, 3e3) }, { now: t0 + 4e3, open: true }); assert.equal(st.positions.SPY.shares, 1);
});
test("a stop on the wrong side is refused before anything fills; practice numbers count how trades ended", () => {
  const M = require("../my-trader-core.js"), t0 = 1_800_000_000_000, st = M.fresh(t0), q = (price, dt = 0) => ({ price, marketTime: t0 + dt });
  assert.match(M.place(st, { side: "BUY", sym: "SPY", shares: 1, stop: 101 }, { now: t0, open: true, quote: q(100) }).error, /below/); assert.deepEqual(st.positions, {});
  assert.match(M.place(st, { side: "SHORT", sym: "SPY", shares: 1, target: 101 }, { now: t0, open: true, quote: q(100) }).error, /below/);
  assert.match(M.place(st, { side: "BUY", sym: "SPY", shares: 1, type: "limit" }, { now: t0, open: true, quote: q(100) }).error, /price for your limit/);
  M.place(st, { side: "BUY", sym: "SPY", shares: 1, stop: 95 }, { now: t0, open: true, quote: q(100) }); M.work(st, { SPY: q(94, 1e3) }, { now: t0 + 2e3, open: true });
  const p = M.practice(st); assert.equal(p.closed, 1); assert.equal(p.stops, 1); assert.ok(p.avgLoss < 0); assert.equal(p.avgWin, null);
});
test("due: names the symbol whose stop, target or waiting order the live price has reached", () => {
  const M = require("../my-trader-core.js"), st = M.fresh(1); st.positions.SPY = { shares: 1, cost: 100, stop: 95, target: 110 };
  assert.equal(M.due(st, () => 100), null); assert.equal(M.due(st, () => 95), "SPY"); assert.equal(M.due(st, () => 111), "SPY"); assert.equal(M.due(st, () => null), null);
  st.pending.push({ side: "BUY", sym: "QQQ", type: "limit", trigger: 50 }); assert.equal(M.due(st, (s) => (s === "QQQ" ? 49 : 100)), "QQQ");
});
