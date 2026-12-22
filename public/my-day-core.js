/* My day: what matters today for the owner's holdings and watchlist. Pure; nothing is estimated when a price is missing. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.MDMyDayCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const num = (x) => typeof x === "number" && Number.isFinite(x);
  const etDay = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  // one symbol can sit in several portfolios
  function holdings(pfs) {
    const by = new Map();
    for (const p of pfs || []) for (const h of p.holdings || []) { const s = String(h.symbol || "").toUpperCase(), n = +h.shares; if (s && n > 0) by.set(s, (by.get(s) || 0) + n); }
    return by;
  }
  function summary(pfs, quotes) {
    const own = holdings(pfs), rows = []; let value = 0, day = 0, unpriced = 0;
    for (const [sym, shares] of own) {
      const q = (quotes || {})[sym];
      if (!q || q.error || !num(q.price) || !num(q.change)) { unpriced++; continue; }
      value += q.price * shares; day += q.change * shares;
      rows.push({ sym, day: q.change * shares, pct: num(q.changePct) ? q.changePct : null });
    }
    rows.sort((a, b) => Math.abs(b.day) - Math.abs(a.day));
    return { count: own.size, unpriced, value: rows.length ? value : null, day: rows.length ? day : null, dayPct: rows.length && value - day > 0 ? day / (value - day) * 100 : null, rows };
  }
  function movers(symbols, quotes, n = 4) {
    return [...new Set(symbols || [])].map((sym) => ({ sym, pct: ((quotes || {})[sym] || {}).changePct })).filter((r) => num(r.pct)).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, n);
  }
  // today's releases that matter; with none left today, the next day that has some
  function releases(events, now = Date.now()) {
    const big = (events || []).filter((e) => e.impact === "high" || e.impact === "medium"), today = etDay(now);
    const t = big.filter((e) => etDay(e.t) === today); if (t.length) return { day: today, today: true, items: t };
    const next = big.find((e) => e.t > now); if (!next) return { day: null, today: false, items: [] };
    const d = etDay(next.t); return { day: d, today: false, items: big.filter((e) => etDay(e.t) === d) };
  }
  function earnings(list, now = Date.now(), days = 7) {
    const from = etDay(now), to = etDay(now + days * 864e5);
    return (list || []).filter((e) => e.date >= from && e.date <= to).sort((a, b) => a.date.localeCompare(b.date));
  }
  // alerts: those that fired, then the ones closest to firing
  function alerts(list, quotes, n = 4) {
    return (list || []).map((a) => { const p = ((quotes || {})[a.symbol] || {}).price; return { ...a, away: num(p) && p > 0 ? Math.abs(a.price / p - 1) * 100 : null }; })
      .sort((a, b) => (!!b.hit - !!a.hit) || ((a.away ?? 1e9) - (b.away ?? 1e9))).slice(0, n);
  }
  return { etDay, holdings, summary, movers, releases, earnings, alerts };
});
