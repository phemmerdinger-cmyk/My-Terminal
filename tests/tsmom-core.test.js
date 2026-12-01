// Time-series momentum (Moskowitz, Ooi & Pedersen 2012): signal, ex-ante volatility, long-only unlevered sizing.
const test = require("node:test"), assert = require("node:assert/strict");
const T = require("../public/tsmom-core.js");

const path = (n, drift, vol, seed = 3) => { let s = seed, p = 100; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5);
  return Array.from({ length: n }, () => (p *= Math.exp(drift + vol * rnd() * Math.sqrt(12)))); };

test("signal is the sign of the 12-month return in excess of T-bills", () => {
  const up = Array.from({ length: 300 }, (_, i) => 100 * (1 + 0.0004) ** i); // ~ +10.6% over 252 days
  assert.ok(T.excessReturn(up, 299, 252, 0) > 0.1);
  assert.ok(T.excessReturn(up, 299, 252, 0.2) < 0, "a 20% T-bill rate turns the same path negative");
  const bil = Array.from({ length: 300 }, (_, i) => 100 * (1 + 0.0003) ** i);
  assert.ok(Math.abs(T.excessReturn(up, 299, 252, bil) - ((1.0004 ** 252 - 1) - (1.0003 ** 252 - 1))) < 1e-9, "T-bill series: same-window return");
  assert.equal(T.excessReturn(up, 100, 252, 0), null, "not enough history");
});

test("ex-ante volatility tracks the realized daily volatility (annualized)", () => {
  const p = path(400, 0, 0.01); // daily sd ≈ 1% → ≈ 15.9% a year
  const v = T.ewmaVol(p, 399);
  assert.ok(v > 0.12 && v < 0.2, "vol " + v);
  assert.equal(T.ewmaVol(p.slice(0, 30), 29), null, "needs ~60 returns");
});

test("long-only: losers go to cash, winners are sized 40%/σ per 1/N slot, never above 100%", () => {
  const n = 400, px = { UP: path(n, 0.0008, 0.01, 5), DOWN: path(n, -0.0008, 0.01, 9), CALM: path(n, 0.0005, 0.002, 11) };
  const W = T.weights(px, n - 1, { rf: 0 });
  assert.ok(!W.w.DOWN, "negative 12-month excess return is not held");
  const up = W.rows.find((r) => r.s === "UP"), calm = W.rows.find((r) => r.s === "CALM");
  assert.equal(up.signal, 1); assert.equal(W.rows.find((r) => r.s === "DOWN").signal, -1);
  assert.ok(Math.abs(up.raw - Math.min(1, 0.4 / up.vol) / 3) < 1e-12, "paper sizing, capped at 1× per slot");
  assert.ok(calm.raw <= 1 / 3 + 1e-12, "a very calm asset is capped (no leverage)");
  const tot = Object.values(W.w).reduce((a, b) => a + b, 0);
  assert.ok(tot <= 1 + 1e-9 && Math.abs(tot + W.cash - 1) < 1e-9);
});

test("everything trending down → all cash", () => {
  const n = 400, px = { A: path(n, -0.001, 0.01, 2), B: path(n, -0.001, 0.01, 4) };
  const W = T.weights(px, n - 1);
  assert.deepEqual(W.w, {}); assert.equal(W.cash, 1);
});
