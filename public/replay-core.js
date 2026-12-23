/* Practice on a past day: real one-minute prices, shown one at a time. You see a finished minute, and an order fills at the
 * next minute's opening price plus costs, so nothing can be traded at a price you had already seen. Pure; tests/realism-core.test.js. */
(function (root, factory) { const api = factory(); if (typeof module === "object" && module.exports) module.exports = api; else root.MDReplay = api; })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const ok = Number.isFinite, r2 = (x) => Math.round(x * 100) / 100;
  // bars: [{ time, open, high, low, close, volume }]; start: how many are visible at the beginning
  const create = ({ bars, start = 30, equity = 30000, cost = 0.00075 }) => ({ bars, i: Math.min(start, bars.length - 1) - 1, cash: equity, equity0: equity, cost, pos: null, order: null, trades: [], curve: [], from: Math.min(start, bars.length - 1) - 1 });
  const last = (g) => g.bars[g.i], done = (g) => g.i >= g.bars.length - 1;
  const value = (g) => g.cash + (g.pos ? g.pos.shares * last(g).close : 0); // shares are negative for a short
  function close(g, px, why, bar, out = Math.abs(g.pos.shares)) {
    const p = g.pos, dir = Math.sign(p.shares), fill = px * (1 - dir * g.cost), pnl = dir * out * (fill - p.entry); g.cash += dir * out * fill;
    g.trades.push({ dir: dir > 0 ? "long" : "short", shares: out, entry: p.entry, exit: fill, in: p.at, out: bar.time, pnl: r2(pnl), R: p.risk > 0 ? pnl / (p.risk * out) : null, stop: p.stop0, why }); p.shares -= dir * out; if (Math.abs(p.shares) < 1e-9) g.pos = null;
  }
  // o: { side: "BUY"|"SHORT", shares, stop, target, limit } or { side: "CLOSE" }
  function order(g, o) {
    if (done(g)) return "The day is over."; const px = last(g).close;
    if (o.side === "CLOSE") { if (!g.pos) return "Nothing to close."; g.order = { side: "CLOSE" }; return null; }
    if (g.pos) return "Close this trade first."; if (!(o.shares > 0)) return "Enter how many shares."; const long = o.side === "BUY", ref = o.limit > 0 ? o.limit : px;
    if (o.shares * ref > g.cash * 1.0001) return "That costs more than the account has."; if (o.stop > 0 && (long ? o.stop >= ref : o.stop <= ref)) return `The stop has to be ${long ? "below" : "above"} the price.`; if (o.target > 0 && (long ? o.target <= ref : o.target >= ref)) return `The target has to be ${long ? "above" : "below"} the price.`;
    g.order = { side: o.side, shares: o.shares, stop: o.stop > 0 ? o.stop : null, target: o.target > 0 ? o.target : null, limit: o.limit > 0 ? o.limit : null }; return null;
  }
  function setLevels(g, { stop = null, target = null }) {
    const p = g.pos; if (!p) return "There is no open trade."; const long = p.shares > 0, px = last(g).close; if (stop > 0 && (long ? stop >= px : stop <= px)) return `The stop has to be ${long ? "below" : "above"} the price.`; if (target > 0 && (long ? target <= px : target >= px)) return `The target has to be ${long ? "above" : "below"} the price.`;
    p.stop = stop > 0 ? stop : null; p.target = target > 0 ? target : null; return null;
  }
  // Show the next minute. Inside one minute the order of prices is unknown: if both the stop and the target were touched, the stop counts.
  function step(g) {
    if (done(g)) return false; g.i++; const b = last(g), o = g.order;
    if (o && o.side === "CLOSE") { g.order = null; if (g.pos) close(g, b.open, "Closed by you", b); }
    else if (o && !g.pos) { const long = o.side === "BUY"; let px = b.open; if (o.limit) px = long ? (b.open <= o.limit ? b.open : b.low < o.limit ? o.limit : null) : b.open >= o.limit ? b.open : b.high > o.limit ? o.limit : null;
      if (px != null) { g.order = null; const fill = px * (1 + (long ? 1 : -1) * g.cost), n = long ? Math.min(o.shares, Math.floor(g.cash / fill * 1e4) / 1e4) : o.shares; g.cash -= (long ? 1 : -1) * n * fill; g.pos = { shares: long ? n : -n, entry: fill, stop: o.stop, stop0: o.stop, target: o.target, risk: o.stop ? Math.abs(fill - o.stop) : null, at: b.time, limit: !!o.limit }; } }
    const p = g.pos; if (p) { const long = p.shares > 0, fresh = p.at === b.time && p.limit, open = fresh ? null : b.open; // after a limit fill inside this minute, its open came first
      const gap = (x, bad) => (open != null && (bad ? open < x : open > x) ? open : x);
      if (p.stop && (long ? b.low <= p.stop : b.high >= p.stop)) close(g, gap(p.stop, long), "Stop loss", b);
      else if (p.target && !fresh && (long ? b.high >= p.target : b.low <= p.target)) close(g, gap(p.target, !long), "Take profit", b); }
    if (done(g) && g.pos) close(g, b.close, "The day ended", b); if (done(g)) g.order = null; g.curve.push(value(g)); return true;
  }
  function report(g) {
    const t = g.trades, w = t.filter((x) => x.pnl > 0), a = g.bars[g.from].close, z = last(g).close, Rs = t.map((x) => x.R).filter(ok); let peak = g.equity0, dd = 0; for (const v of g.curve) { peak = Math.max(peak, v); dd = Math.min(dd, v / peak - 1); }
    return { trades: t.length, wins: w.length, pnl: r2(value(g) - g.equity0), ret: value(g) / g.equity0 - 1, hold: z / a - 1, avgR: Rs.length ? Rs.reduce((x, y) => x + y, 0) / Rs.length : null, dd, noStop: t.filter((x) => !x.stop).length, stops: t.filter((x) => x.why === "Stop loss").length, targets: t.filter((x) => x.why === "Take profit").length };
  }
  return { create, setLevels, order, step, report, value, last, done };
});
