/* Time-series momentum (TSMOM) — Moskowitz, Ooi & Pedersen, "Time Series Momentum",
   Journal of Financial Economics 104(2), 2012, 228–250. (Tobias Moskowitz, Yale School of Management.)
   The paper's rule, per instrument:
     • signal = sign of the past 12-month excess return (return minus the T-bill return over the same 12 months)
     • position = signal × (40% / σ), σ = ex-ante annualized volatility from exponentially weighted squared daily
       returns with a 60-day center of mass; the portfolio averages the instruments equally (1/N); hold 1 month.
   Our version, for a cash account of ETFs (the paper used 58 futures, long and short):
     • long-only: a negative signal means "not held" (that slot goes to T-bills) instead of a short;
     • no leverage: each slot is capped at 1× its 1/N share, and the book is scaled down if it would exceed 100%.
   Those two changes are stated wherever the strategy is shown. Pure functions; works in the browser and in Node. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TSMOM = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const DAYS = 252;
  const PAPER = "Moskowitz, Ooi & Pedersen (2012), Time Series Momentum, Journal of Financial Economics";
  const DEFAULTS = Object.freeze({ lookback: 252, volTarget: 0.40, com: 60, maxLev: 1 });

  // Ex-ante annualized volatility at index i: EWMA of squared daily log returns, weights δ^k with δ/(1−δ) = com.
  // Uses only data up to and including i. Null when fewer than ~60 returns are available.
  function ewmaVol(px, i, com = DEFAULTS.com) {
    const d = com / (com + 1);
    let num = 0, den = 0, n = 0, w = 1, sum = 0;
    const rs = [];
    for (let k = i; k >= 1 && rs.length < 4 * com; k--) {
      const a = px[k], b = px[k - 1];
      if (!(a > 0) || !(b > 0)) break;
      rs.push(Math.log(a / b));
    }
    if (rs.length < com) return null;
    for (const r of rs) sum += r; const mu = sum / rs.length;
    for (const r of rs) { num += w * (r - mu) ** 2; den += w; w *= d; n++; }
    return n && den ? Math.sqrt((num / den) * DAYS) : null;
  }

  // 12-month excess return at i (rfAnnual as a decimal; or a T-bill price series for an exact same-window T-bill return).
  function excessReturn(px, i, lookback = DEFAULTS.lookback, rf = 0) {
    if (i - lookback < 0 || !(px[i] > 0) || !(px[i - lookback] > 0)) return null;
    const r = px[i] / px[i - lookback] - 1;
    let rfr = 0;
    if (Array.isArray(rf)) { if (rf[i] > 0 && rf[i - lookback] > 0) rfr = rf[i] / rf[i - lookback] - 1; }
    else rfr = (+rf || 0) * (lookback / DAYS);
    return r - rfr;
  }

  // Target weights at index i for a universe { SYM: closes[] } (all aligned). Long-only, no leverage.
  // Returns { w: { SYM: weight }, cash, rows: [{ s, excess, signal, vol, raw, w }] }.
  function weights(pxMap, i, opts = {}) {
    const o = { ...DEFAULTS, ...opts }, syms = Object.keys(pxMap), N = syms.length || 1;
    const rows = syms.map((s) => {
      const ex = excessReturn(pxMap[s], i, o.lookback, o.rf), vol = ewmaVol(pxMap[s], i, o.com);
      const signal = ex == null ? 0 : ex > 0 ? 1 : -1;
      const raw = signal > 0 && vol > 0 ? Math.min(o.maxLev, o.volTarget / vol) / N : 0;
      return { s, excess: ex, signal, vol, raw };
    });
    const tot = rows.reduce((a, r) => a + r.raw, 0), scale = tot > 1 ? 1 / tot : 1;
    const w = {};
    for (const r of rows) { r.w = r.raw * scale; if (r.w > 1e-9) w[r.s] = r.w; }
    const invested = Object.values(w).reduce((a, b) => a + b, 0);
    return { w, cash: Math.max(0, 1 - invested), rows };
  }

  const NOTE = "Long-only, unlevered ETF version of the paper's futures strategy: a negative 12-month signal means cash, not a short.";
  return { ewmaVol, excessReturn, weights, DEFAULTS, PAPER, NOTE, DAYS };
});
