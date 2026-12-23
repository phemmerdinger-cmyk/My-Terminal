/* Stock screener rules (server builds the rows, the page filters them). Pure; tests/desk-pages-core.test.js.
 * Every figure is a real published number or a calculation from daily closes. Anything missing stays empty and never passes a filter. */
(function (root, factory) { const api = factory(); if (typeof module === "object" && module.exports) module.exports = api; else root.MDScreen = api; })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const ok = Number.isFinite, avg = (a, n) => (a.length >= n ? a.slice(-n).reduce((x, y) => x + y, 0) / n : null), back = (a, n) => (a.length > n && a[a.length - 1 - n] > 0 ? a[a.length - 1] / a[a.length - 1 - n] - 1 : null);
  function trend(c) { // c: daily closes, oldest first
    const last = c[c.length - 1], m50 = avg(c, 50), m200 = avg(c, 200), hi = c.length >= 200 ? Math.max(...c.slice(-252)) : null, r = []; for (let i = Math.max(1, c.length - 60); i < c.length; i++) r.push(Math.log(c[i] / c[i - 1]));
    const m = r.reduce((a, b) => a + b, 0) / (r.length || 1), vol = r.length >= 40 ? Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252) : null;
    let up = 0, dn = 0; if (c.length > 14) for (let i = c.length - 14; i < c.length; i++) { const d = c[i] - c[i - 1]; if (d > 0) up += d; else dn -= d; }
    return { r1: back(c, 21), r3: back(c, 63), r6: back(c, 126), v50: m50 ? last / m50 - 1 : null, v200: m200 ? last / m200 - 1 : null, hi: hi ? last / hi - 1 : null, vol, rsi: c.length > 14 && up + dn > 0 ? (100 * up) / (up + dn) : null };
  }
  function valueOf(q) { // q: one Yahoo quote
    const pe = ok(q.trailingPE) && q.trailingPE > 0 ? q.trailingPE : null, fpe = ok(q.forwardPE) && q.forwardPE > 0 ? q.forwardPE : null, e0 = q.epsTrailingTwelveMonths, e1 = q.epsForward;
    const et = q.earningsTimestampStart || q.earningsTimestamp;
    return { px: q.regularMarketPrice ?? null, ch: q.regularMarketChangePercent ?? null, cap: q.marketCap ?? null, pe, fpe, pb: ok(q.priceToBook) && q.priceToBook > 0 ? q.priceToBook : null, grow: ok(e0) && ok(e1) && e0 > 0 ? e1 / e0 - 1 : null, div: ok(q.dividendYield) ? q.dividendYield / 100 : ok(q.trailingAnnualDividendYield) ? q.trailingAnnualDividendYield : null, earn: ok(et) ? et * 1000 : null };
  }
  const median = (a) => { const s = a.filter(ok).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
  function finish(rows) { // compared with its own sector: a bank's P/E means nothing next to a software company's
    const by = {}; for (const r of rows) (by[r.sector] ||= []).push(r); const med = Object.fromEntries(Object.entries(by).map(([k, l]) => [k, median(l.map((r) => r.fpe))]));
    return rows.map((r) => ({ ...r, cheap: r.fpe && med[r.sector] ? r.fpe / med[r.sector] - 1 : null }));
  }
  const DAY = 864e5, has = (f, r) => f.every((k) => ok(r[k]));
  const PRESETS = [
    { id: "trend", name: "Strong trend", say: "Above its 50 and 200-day averages, within 5% of its 1-year high, up over 6 months. Strongest first.", sort: "r6", test: (r) => has(["v50", "v200", "hi", "r6"], r) && r.v50 > 0 && r.v200 > 0 && r.hi > -0.05 && r.r6 > 0 },
    { id: "dip", name: "Dip in an uptrend", say: "Above its 200-day average but below its 50-day, with a 14-day RSI under 40.", sort: "rsi", up: true, test: (r) => has(["v50", "v200", "rsi"], r) && r.v200 > 0 && r.v50 < 0 && r.rsi < 40 },
    { id: "value", name: "Value", say: "Forward P/E at least 25% under its sector's middle value, and not losing money. Cheap stocks are often cheap for a reason.", sort: "cheap", up: true, test: (r) => has(["cheap", "pe"], r) && r.cheap < -0.25 },
    { id: "growth", name: "Growth", say: "Analysts expect earnings to grow 15% or more over the next year, and the price is above its 200-day average. Forecasts are often wrong.", sort: "grow", test: (r) => has(["grow", "v200"], r) && r.grow >= 0.15 && r.v200 > 0 },
    { id: "insider", name: "Insider buying", say: "Company insiders bought with their own money on the open market recently (SEC Form 4).", sort: "ins", test: (r) => r.ins > 0 },
    { id: "earn", name: "Reports soon", say: "Earnings expected within 14 days, soonest first. Prices often jump on the day.", sort: "earn", up: true, test: (r, now) => ok(r.earn) && r.earn > now - DAY / 2 && r.earn < now + 14 * DAY },
    { id: "income", name: "Dividends", say: "Pays 3% or more a year and trades above its 200-day average. A high yield can mean the market expects a cut.", sort: "div", test: (r) => has(["div", "v200"], r) && r.div >= 0.03 && r.v200 > 0 },
    { id: "all", name: "Everything", say: "The whole S&P 500, largest first.", sort: "cap", test: () => true },
  ];
  function run(rows, { preset = "trend", sector = "", maxPe = null, minGrow = null, avoid = 0, sort = null, up = null, q = "" } = {}, now = Date.now()) {
    const p = PRESETS.find((x) => x.id === preset) || PRESETS[0], key = sort || p.sort, dir = (sort ? up : p.up) ? 1 : -1, s = q.trim().toUpperCase();
    const list = rows.filter((r) => p.test(r, now) && (!sector || r.sector === sector) && (!(maxPe > 0) || (ok(r.fpe) && r.fpe <= maxPe)) && (minGrow == null || (ok(r.grow) && r.grow >= minGrow)) && (!avoid || !ok(r.earn) || r.earn < now - DAY / 2 || r.earn > now + avoid * DAY) && (!s || r.s.startsWith(s) || r.n.toUpperCase().includes(s)));
    return list.sort((a, b) => { const x = a[key], y = b[key]; if (typeof x === "string") return dir * x.localeCompare(y); if (!ok(x)) return ok(y) ? 1 : 0; if (!ok(y)) return -1; return dir * (x - y); });
  }
  return { trend, valueOf, finish, run, PRESETS };
});
