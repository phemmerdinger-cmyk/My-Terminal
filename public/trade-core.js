/* Market Desk · Trade (the full-screen My Trader page): pure helpers, tested in tests/trade-core.test.js.
 * Indicator math for the chart (SMA, EMA, VWAP, RSI), the timeframe → history request map, and number formats.
 * Indicators are computed from the candles the server returns; nothing is estimated where data is missing. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MDTrade = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // timeframe button → /api/history range + interval (enough bars for the 50-period average where possible)
  const TIMEFRAMES = Object.freeze({
    "1m": { range: "1d", interval: "1m", intraday: true },
    "5m": { range: "5d", interval: "5m", intraday: true },
    "15m": { range: "1mo", interval: "15m", intraday: true },
    "1H": { range: "3mo", interval: "60m", intraday: true },
    "1D": { range: "1y", interval: "1d", intraday: false },
    "1W": { range: "5y", interval: "1wk", intraday: false },
  });

  // simple moving average; null until n values exist
  function sma(values, n) {
    const out = new Array(values.length).fill(null); let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i]; if (i >= n) sum -= values[i - n];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }
  // exponential moving average seeded with the first n-value SMA
  function ema(values, n) {
    const out = new Array(values.length).fill(null); if (values.length < n) return out;
    const k = 2 / (n + 1); let e = values.slice(0, n).reduce((a, b) => a + b, 0) / n; out[n - 1] = e;
    for (let i = n; i < values.length; i++) { e = values[i] * k + e * (1 - k); out[i] = e; }
    return out;
  }
  // Wilder's RSI (default 14); null until enough changes exist
  function rsi(closes, n = 14) {
    const out = new Array(closes.length).fill(null); if (closes.length <= n) return out;
    let up = 0, dn = 0;
    for (let i = 1; i <= n; i++) { const d = closes[i] - closes[i - 1]; up += Math.max(0, d); dn += Math.max(0, -d); }
    up /= n; dn /= n; out[n] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
    for (let i = n + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      up = (up * (n - 1) + Math.max(0, d)) / n; dn = (dn * (n - 1) + Math.max(0, -d)) / n;
      out[i] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
    }
    return out;
  }
  // New York calendar day of a unix time (seconds), for the daily VWAP reset
  const nyDay = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t * 1000));
  // session VWAP from candles {time, high, low, close, volume}; resets each New York day; null while no volume yet
  function vwap(candles) {
    const out = new Array(candles.length).fill(null); let day = null, pv = 0, vol = 0;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i], d = nyDay(c.time);
      if (d !== day) { day = d; pv = 0; vol = 0; }
      const v = c.volume > 0 ? c.volume : 0; pv += ((c.high + c.low + c.close) / 3) * v; vol += v;
      out[i] = vol > 0 ? pv / vol : null;
    }
    return out;
  }
  // pair a series with candle times for the chart, dropping the warm-up nulls
  const line = (candles, vals) => candles.map((c, i) => (vals[i] == null ? null : { time: c.time, value: vals[i] })).filter(Boolean);

  // formats used across the page
  const num = (n, d = 2) => (Number.isFinite(n) ? n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
  const usd = (n, d = 2) => (Number.isFinite(n) ? (n < 0 ? "−$" : "$") + num(Math.abs(n), d) : "—");
  const pct = (n, d = 2) => (Number.isFinite(n) ? (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(d) + "%" : "—");
  function vol(n) {
    if (!Number.isFinite(n)) return "—";
    const a = Math.abs(n);
    return a >= 1e9 ? (n / 1e9).toFixed(2) + "B" : a >= 1e6 ? (n / 1e6).toFixed(2) + "M" : a >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(Math.round(n));
  }
  // a ticker the order box and command line accept (letters, digits, . - ^ =, up to 12)
  const cleanSym = (s) => { const t = String(s || "").trim().toUpperCase().replace(/\s+.*$/, ""); return /^[A-Z0-9.\-^=]{1,12}$/.test(t) ? t : null; };

  // estimate for the order box: cost incl. modeled costs, using the last price (the server fills at a fresh quote)
  function estimate({ side, mode, qty, price, cost, held }) {
    if (!(price > 0)) return { ok: false, why: "No live price for this symbol yet" };
    if (mode === "all") return held > 0 ? { ok: true, shares: held, value: held * price, fees: held * price * cost } : { ok: false, why: "You don't hold this position" };
    const q = +qty; if (!(q > 0)) return { ok: false, why: mode === "amount" ? "Enter a dollar amount" : "Enter a number of shares" };
    const shares = mode === "amount" ? q / price : q, value = shares * price;
    return { ok: true, shares, value, fees: value * cost, side };
  }

  return { TIMEFRAMES, sma, ema, rsi, vwap, nyDay, line, num, usd, pct, vol, cleanSym, estimate };
});
