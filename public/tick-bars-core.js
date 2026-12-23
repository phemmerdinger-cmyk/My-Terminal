/* Ten-second candles and resistance / support levels. Pure; tests/tick-bars-core.test.js.
 * Bars are built only from real trades as they arrive (Finnhub for US stocks, Coinbase for crypto). A ten-second slot with
 * no trade has no bar: gaps stay gaps, and nothing is split out of one-minute bars. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api; else root.MDTickBars = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const SPAN = 10, KEEP = 4320, JUMP = 0.02; // 12 hours of continuous trading; a lone print 2% away waits for a second one
  const create = (span = SPAN, keep = KEEP) => ({ bars: [], since: null, last: null, odd: null, span, keep }); // span: seconds per bar

  // trade: { p, t (ms), v }. Returns true when it changed a bar.
  function add(book, { p, t, v } = {}, now = Date.now()) {
    if (!(p > 0) || !Number.isFinite(t) || t > now + 5000 || t < now - 120_000) return false;
    const vol = v > 0 ? v : 0;
    if (book.last && t - book.last.t < 60_000 && Math.abs(p / book.last.p - 1) > JUMP) { // bad prints happen; a real jump repeats
      if (!book.odd || Math.abs(p / book.odd - 1) > JUMP / 2) { book.odd = p; return false; }
    }
    book.odd = null;
    if (book.since == null) book.since = t;
    if (!book.last || t >= book.last.t) book.last = { p, t };
    const time = Math.floor(t / 1000 / (book.span || SPAN)) * (book.span || SPAN), end = book.bars[book.bars.length - 1];
    if (!end || time > end.time) { book.bars.push({ time, open: p, high: p, low: p, close: p, volume: vol, n: 1, a: t, z: t }); if (book.bars.length > (book.keep || KEEP)) book.bars.shift(); return true; }
    let b = null; for (let i = book.bars.length - 1; i >= 0 && book.bars[i].time >= time; i--) if (book.bars[i].time === time) b = book.bars[i];
    if (!b) return false; // a late trade for a slot already passed over
    b.high = Math.max(b.high, p); b.low = Math.min(b.low, p); b.volume += vol; b.n++;
    if (t < b.a) { b.open = p; b.a = t; } if (t >= b.z) { b.close = p; b.z = t; }
    return true;
  }
  const view = (book, after = 0) => (book ? book.bars.filter((b) => b.time >= after).map(({ time, open, high, low, close, volume }) => ({ time, open, high, low, close, volume })) : []);
  // replace the tail of `old` with `fresh` (the poll re-sends the newest bar, which is still forming)
  const merge = (old, fresh) => (fresh.length ? [...old.filter((b) => b.time < fresh[0].time), ...fresh].slice(-KEEP) : old);

  // Move the newest candle of an ordinary chart with a live trade, or start the next one. Candle times follow the chart's own
  // grid (hourly bars start at :30). Returns the changed candle, or null when the trade is older than the newest candle.
  function applyTick(candles, tick, span) {
    const last = candles[candles.length - 1], t = tick.t / 1000; if (!last || !(tick.p > 0) || t < last.time) return null;
    const time = last.time + Math.floor((t - last.time) / span) * span;
    if (time === last.time) { const b = { ...last, close: tick.p, high: Math.max(last.high, tick.p), low: Math.min(last.low, tick.p) }; candles[candles.length - 1] = b; return b; }
    const b = { time, open: tick.p, high: tick.p, low: tick.p, close: tick.p, volume: 0 }; candles.push(b); return b;
  }

  /* Resistance: prices where rallies turned back. A swing high is a bar higher than its `wing` neighbours on both sides, so
   * the newest bars can't count until later bars confirm them. Nearby swing highs merge into one level; more touches and
   * more recent ones rank it higher. Support is the same with swing lows. Levels are history, not forecasts. */
  function levels(bars, { price, wing = 3, max = 2 } = {}) {
    const c = (bars || []).filter((b) => b.high >= b.low && b.low > 0), px = price > 0 ? price : c.length ? c[c.length - 1].close : null;
    if (!px || c.length < wing * 2 + 5) return { resistance: [], support: [], tol: null };
    const ranges = c.slice(-120).map((b) => b.high - b.low).sort((a, b) => a - b), tol = Math.max(px * 0.0004, ranges[Math.floor(ranges.length / 2)] * 0.75);
    const swings = (key, better) => { const out = [];
      for (let i = wing; i < c.length - wing; i++) { let ok = true;
        for (let k = 1; k <= wing && ok; k++) ok = better(c[i][key], c[i - k][key], false) && better(c[i][key], c[i + k][key], true);
        if (ok) out.push({ p: c[i][key], i, t: c[i].time }); }
      return out; };
    const group = (pts) => { const g = [];
      for (const p of [...pts].sort((a, b) => a.p - b.p)) { const e = g[g.length - 1]; if (e && p.p - e.sum / e.n <= tol) { e.sum += p.p; e.n++; e.t = Math.max(e.t, p.t); e.i = Math.max(e.i, p.i); } else g.push({ sum: p.p, n: 1, t: p.t, i: p.i }); }
      return g.map((e) => ({ price: +(e.sum / e.n).toFixed(px < 10 ? 4 : 2), touches: e.n, last: e.t, score: e.n + e.i / c.length })); };
    const pick = (list, near) => list.sort((a, b) => b.score - a.score).slice(0, 6).sort(near).slice(0, max).map(({ score, ...x }) => x);
    // strict on one side so a flat top counts once
    const up = group(swings("high", (a, b, later) => (later ? a >= b : a > b))).filter((x) => x.price > px), dn = group(swings("low", (a, b, later) => (later ? a <= b : a < b))).filter((x) => x.price < px);
    return { resistance: pick(up, (a, b) => a.price - b.price), support: pick(dn, (a, b) => b.price - a.price), tol };
  }
  return { SPAN, KEEP, create, add, view, merge, applyTick, levels };
});
