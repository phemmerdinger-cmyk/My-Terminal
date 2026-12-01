// Strategy scout: keeps research posts that describe a trading strategy, tags the family, maps to a Backtest lab strategy.
const test = require("node:test"), assert = require("node:assert/strict");
const S = require("../strategy-scout-core.js");
const NOW = Date.parse("2026-12-01T18:00:00Z");

test("classifies strategy research and maps it to the closest Backtest lab strategy", () => {
  const t = S.classify({ title: "Time-Series Momentum in Commodity Futures: an out-of-sample backtest", summary: "Trend following returns since 1990" });
  assert.ok(t.families.includes("Time-series momentum / trend following")); assert.equal(t.backtest, "tsmom");
  assert.equal(S.classify({ title: "Pairs trading with cointegration in ETFs", summary: "A statistical arbitrage strategy" }).backtest, null);
  assert.equal(S.classify({ title: "Betting Against Beta: low-beta portfolios earn higher risk-adjusted returns" }).backtest, "riskparity");
  assert.equal(S.classify({ title: "Our podcast on momentum strategies" }), null, "podcasts are noise");
  assert.equal(S.classify({ title: "Fed holds rates steady", summary: "Markets rallied" }), null, "news isn't a strategy");
});

test("scout: newest strategy ideas, deduped, https only, skips what the Spider already saw", () => {
  const feeds = [
    { feed: S.FEEDS[0], items: [
      { title: "Deep reinforcement learning for portfolio allocation with volatility targeting", link: "http://arxiv.org/abs/2612.00001v1", time: NOW - 864e5 },
      { title: "Old momentum anomaly paper", link: "http://arxiv.org/abs/2001.1", time: NOW - 90 * 864e5 } ] },
    { feed: S.FEEDS[1], items: [
      { title: "Mean reversion strategy in S&P 500 sectors (backtest)", link: "https://example.org/mr", time: NOW - 2 * 864e5 },
      { title: "Mean reversion strategy in S&P 500 sectors (backtest)", link: "https://example.org/mr", time: NOW - 2 * 864e5 },
      { title: "Seen before: turn-of-the-month effect returns", link: "https://example.org/seen", time: NOW } ] },
  ];
  const r = S.scout(feeds, { now: NOW, seen: { "https://example.org/seen": 1 } });
  assert.deepEqual(r.map((x) => x.link).sort(), ["https://arxiv.org/abs/2612.00001v1", "https://example.org/mr"]);
  const ml = r.find((x) => /arxiv/.test(x.link));
  assert.ok(ml.academic && ml.families.includes("Machine learning") && ml.backtest === "riskparity");
});
