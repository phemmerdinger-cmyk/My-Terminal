/* Portfolio maths: what drives the risk, how to get back to target weights, and where the return came from. Pure;
 * tests/desk-pages-core.test.js. Uses real daily closes only; a holding without enough history is reported, never guessed. */
(function (root, factory) { const api = factory(); if (typeof module === "object" && module.exports) module.exports = api; else root.MDPfTools = api; })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const ok = Number.isFinite, mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const cov = (a, b) => { const x = mean(a), y = mean(b); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - x) * (b[i] - y); return s / (a.length - 1); };
  // series: { SYM: [daily returns, null when missing] } on the same dates; value: { SYM: dollars }; bench: daily returns of SPY
  function drivers(value, series, bench = null) {
    const all = Object.keys(value).filter((s) => value[s] > 0), good = all.filter((s) => series[s] && series[s].filter(ok).length >= 40), left = all.filter((s) => !good.includes(s)); if (!good.length) return null;
    const n = series[good[0]].length, days = []; for (let i = 0; i < n; i++) if (good.every((s) => ok(series[s][i])) && (!bench || ok(bench[i]))) days.push(i); if (days.length < 30) return null;
    const total = good.reduce((a, s) => a + value[s], 0), w = Object.fromEntries(good.map((s) => [s, value[s] / total])), r = Object.fromEntries(good.map((s) => [s, days.map((i) => series[s][i])]));
    const port = days.map((_, i) => good.reduce((a, s) => a + w[s] * r[s][i], 0)), v = cov(port, port), sd = Math.sqrt(v); if (!(v > 0)) return null;
    const b = bench ? days.map((i) => bench[i]) : null, bv = b ? cov(b, b) : 0;
    const rows = good.map((s) => { const own = Math.sqrt(cov(r[s], r[s])); return { s, w: w[s], risk: (w[s] * cov(r[s], port)) / v, vol: own * Math.sqrt(252), corr: own > 0 ? cov(r[s], port) / (own * sd) : null, beta: bv > 0 ? cov(r[s], b) / bv : null }; }).sort((x, y) => y.risk - x.risk);
    const apart = good.reduce((a, s) => a + w[s] * Math.sqrt(cov(r[s], r[s])), 0);
    return { rows, vol: sd * Math.sqrt(252), day: sd * total, total, days: days.length, left, beta: bv > 0 ? cov(port, b) / bv : null, saved: 1 - sd / apart };
  }
  const correlation = (a, b) => { const x = [], y = []; for (let i = 0; i < Math.min(a.length, b.length); i++) if (ok(a[i]) && ok(b[i])) { x.push(a[i]); y.push(b[i]); } if (x.length < 30) return null; const d = Math.sqrt(cov(x, x) * cov(y, y)); return d > 0 ? cov(x, y) / d : null; };

  // holdings: [{ symbol, shares, price, cost, added }]; targets: { SYM: percent }. Trades only what is further than `band` points off.
  // taxOf(gain, term) → estimated tax on one gain; termOf(added) → "short" | "long" | null
  function rebalance({ holdings, cash = 0, targets, band = 1, taxOf = null, termOf = () => null }) {
    const by = {}; for (const h of holdings) if (h.price > 0) { const x = (by[h.symbol] ||= { s: h.symbol, price: h.price, shares: 0, lots: [] }); x.shares += h.shares; x.lots.push(h); }
    for (const s of Object.keys(targets)) by[s] ||= { s, price: null, shares: 0, lots: [] };
    const missing = holdings.filter((h) => !(h.price > 0)).map((h) => h.symbol), total = cash + Object.values(by).reduce((a, x) => a + x.shares * (x.price || 0), 0), sum = Object.values(targets).reduce((a, x) => a + (+x || 0), 0);
    if (!(total > 0)) return { error: "No priced holdings." }; if (missing.length) return { error: `No live price for ${[...new Set(missing)].join(", ")}, so the weights would be wrong.` }; if (sum > 100.05) return { error: `Targets add up to ${sum.toFixed(1)}%. They can't be more than 100%.` };
    let gain = { short: 0, long: 0, unknown: 0 }, sold = 0, bought = 0; const rows = Object.values(by).map((x) => {
      const now = (x.shares * (x.price || 0) / total) * 100, want = ok(+targets[x.s]) ? +targets[x.s] : now, off = now - want, row = { s: x.s, now, want, off, trade: 0, dollars: 0 };
      if (Math.abs(off) < band || !(x.price > 0)) return row;
      row.dollars = (want - now) / 100 * total; row.trade = want === 0 ? -x.shares : +(row.dollars / x.price).toFixed(4); row.dollars = row.trade * x.price;
      if (row.trade < 0) { sold -= row.dollars; let need = -row.trade; row.gain = 0; // highest-cost shares first: the smallest gain
        for (const l of [...x.lots].sort((a, b) => (b.cost || 0) - (a.cost || 0))) { const q = Math.min(need, l.shares); if (!(q > 0)) break; need -= q; if (!(l.cost > 0)) { row.unknown = true; continue; } const g = q * (x.price - l.cost); row.gain += g; gain[termOf(l.added) || "unknown"] += g; } }
      else bought += row.dollars; return row; }).sort((a, b) => Math.abs(b.off) - Math.abs(a.off));
    return { rows, total, sold, bought, cashAfter: cash + sold - bought, targetCash: 100 - sum, gain, tax: taxOf ? taxOf(gain) : null };
  }

  // Where a period's return came from. rows: [{ s, value (at the start), ret, sectorRet, div (dividends as a share of the start value) }]
  // market + sector + pick + dividends adds up to each holding's return exactly.
  function explain(rows, spx) {
    const good = rows.filter((r) => r.value > 0 && ok(r.ret)), total = good.reduce((a, r) => a + r.value, 0); if (!total || !ok(spx)) return null;
    const list = good.map((r) => { const w = r.value / total, sec = ok(r.sectorRet) ? r.sectorRet - spx : 0; return { s: r.s, w, market: w * spx, sector: w * sec, pick: w * (r.ret - spx - sec), div: w * (r.div || 0), total: w * (r.ret + (r.div || 0)) }; }).sort((a, b) => b.pick + b.sector - (a.pick + a.sector));
    const sum = (k) => list.reduce((a, r) => a + r[k], 0); return { market: sum("market"), sector: sum("sector"), pick: sum("pick"), div: sum("div"), total: sum("total"), rows: list, left: rows.filter((r) => !good.includes(r)).map((r) => r.s) };
  }
  return { drivers, correlation, rebalance, explain };
});
