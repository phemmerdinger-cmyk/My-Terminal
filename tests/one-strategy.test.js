// One strategy per bot (2026-12-02): quant time-series momentum, day opening range breakout, lab rotation retired.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const QT = require("../quant-trader.js");
const ORBC = require("../orb-core.js");
const DTC = require("../daytrade-core.js");
const DP = require("../day-pullback-core.js");
const Extra = require("../extra-bots-runner.js");

// deterministic daily closes: drift per day plus a small wiggle
const path = (n, drift, start = 100, wiggle = 0.004) => Array.from({ length: n }, (_, i) => start * Math.exp(drift * i + wiggle * Math.sin(i * 1.7)));

test("quant: holds only assets whose 12-month return beats T-bills, rest in BIL, weights sum to 1", () => {
  const n = 400, up = 0.0008, down = -0.0006;
  const px = { SPY: path(n, up), EFA: path(n, up), EEM: path(n, down), VNQ: path(n, down), IEF: path(n, 0.0002, 100, 0.001),
    TLT: path(n, down), GLD: path(n, up), DBC: path(n, down), BIL: path(n, 0.00015, 100, 0.00001), HYG: path(n, 0.0002) };
  const d = QT.decide(px);
  const held = Object.keys(d.w).filter((s) => s !== QT.QT_CASH).sort();
  assert.deepEqual(held, ["EFA", "GLD", "IEF", "SPY"]);
  for (const s of held) assert.ok(d.w[s] <= QT.QT_MAX_W + 1e-9, `${s} over the cap`);
  const total = Object.values(d.w).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 1) < 1e-6, `weights sum to ${total}`);
  assert.ok(d.vol <= QT.QT_VOL_TARGET + 1e-6);
  assert.equal(d.uptrends, 4);
});

test("quant: everything in a downtrend → 100% T-bills", () => {
  const n = 400, px = { BIL: path(n, 0.00015, 100, 0.00001) };
  for (const s of QT.QT_ASSETS) px[s] = path(n, -0.0005);
  const d = QT.decide(px);
  assert.deepEqual(Object.keys(d.w), ["BIL"]);
  assert.ok(Math.abs(d.w.BIL - 1) < 1e-9);
});

test("quant: capped inverse-volatility weights respect the cap and sum to 1", () => {
  const w = QT.capped({ A: 10, B: 1, C: 1, D: 1, E: 1 }, 0.25);
  assert.ok(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(Object.values(w).every((x) => x <= 0.25 + 1e-9));
});

// minute bars for one session starting at 9:30 ET (m = 570)
function session(day, t0, closes, rangeLowDelta = 0.3) {
  return closes.map((c, i) => { const o = i ? closes[i - 1] : closes[0] - 0.1; return { d: day, m: DTC.OPEN + i, t: t0 + i * 60, o, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - (i === 2 ? rangeLowDelta : 0.05), c, v: 1000 }; });
}

test("day: 5-minute up candle → long, stop at the range low, target 10R, hold to the close", () => {
  const day = "2026-12-03", t0 = 1_800_000_000 - (1_800_000_000 % 60);
  const bars = session(day, t0, [500, 500.4, 500.6, 500.9, 501.2]);
  const now = (bars.at(-1).t + 61) * 1000;
  const idea = ORBC.findOpeningRangeBreakout("SPY", bars, { day, now });
  assert.ok(idea, "expected a signal");
  assert.equal(idea.dir, "long");
  assert.equal(idea.stop, Math.min(...bars.map((b) => b.l)));
  assert.ok(Math.abs(idea.targetDistance - 10 * idea.stopDistance) < 1e-9);
  assert.equal(idea.hold, DTC.CLOSE - 1 - (bars.at(-1).m + 1));
  // the server's fill path accepts it
  const fillAt = DTC.paperEntryMinute(bars.at(-1), now, DTC.CLOSE, 90, 10), next = { d: day, m: DTC.OPEN + 6, t: fillAt, o: 501.25, h: 501.4, l: 501.1, c: 501.3, v: 900 };
  const fill = DP.openPullback({ idea, day, fillAt, decisionAt: now - 1 }, next, { now: (fillAt + 61) * 1000 });
  assert.ok(fill, "openPullback should accept an orb idea");
  assert.equal(fill.stop, idea.stop);
});

test("day: down candle → short; too late or not an index ETF → no trade", () => {
  const day = "2026-12-03", t0 = 1_800_000_000 - (1_800_000_000 % 60);
  const down = session(day, t0, [500, 499.6, 499.3, 499.0, 498.7]);
  const now = (down.at(-1).t + 61) * 1000;
  assert.equal(ORBC.findOpeningRangeBreakout("QQQ", down, { day, now }).dir, "short");
  assert.equal(ORBC.findOpeningRangeBreakout("AAPL", down, { day, now }), null);
  const late = session(day, t0, [500, 500.4, 500.6, 500.9, 501.2, 501.3, 501.4, 501.5, 501.6]);
  assert.equal(ORBC.findOpeningRangeBreakout("SPY", late, { day, now: (late.at(-1).t + 61) * 1000 }), null);
});

test("lab: a saved sector-rotation book is dropped and never trades again", () => {
  const st = Extra.freshExtraBots(1);
  st.books.rotation = { cash: 0, value: 30000, costs: 0, positions: { XLV: { shares: 10, entry: 100, mark: 100, openedDay: "2026-12-01" } }, pending: [{ side: "BUY", symbol: "XLF", openDay: "2026-12-03" }], trades: [], closed: 0, wins: 0, realizedPnl: 0, skipped: 0, rejections: [] };
  assert.ok(!Extra.BOTS.includes("rotation"));
  assert.deepEqual(Extra.openingSymbols(st, "2026-12-03"), []);
  assert.deepEqual(Extra.neededSymbols(st), []);
  const next = Extra.prepareExtraBots(st, { barsBySymbol: {}, signalDay: "2026-12-02", asOf: 2, nextSession: "2026-12-03", sessions: ["2026-12-02"], universe: [] });
  assert.equal(next.books.rotation, undefined);
});
