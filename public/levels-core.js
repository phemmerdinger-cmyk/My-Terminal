/* Real support and resistance for the Trade Desk chart. Pure; tests/levels-core.test.js.
 * A level is a price where trading actually turned around before. Turning points come from several charts at once (today's
 * minutes, the last five days, the last three months); ones close together form a zone. More turns, more recent turns and
 * turns seen on a longer chart make it stronger. Yesterday's high, low and close and today's high and low are added by
 * name. A price that broke through a level leaves it on the other side: old resistance becomes support.
 * Levels describe the past. They are not forecasts. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api; else root.MDLevels = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
  const good = (b) => b && b.high >= b.low && b.low > 0;
  const round = (p) => +p.toFixed(p < 10 ? 5 : 2);

  function atr(bars, n = 14) {
    const c = (bars || []).filter(good).slice(-(n + 1)); if (c.length < 5) return null;
    let s = 0; for (let i = 1; i < c.length; i++) s += Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
    return s / (c.length - 1);
  }
  // bars whose high (or low) beats `wing` neighbours on both sides; the newest bars can't count until later ones confirm them
  // and the price then has to leave by two typical bars, so small wiggles in a quiet stretch are not "turns"
  function turns(bars, wing = 3) {
    const c = (bars || []).filter(good), out = [], leave = 2 * median(c.map((b) => b.high - b.low)), after = (i) => c.slice(i + 1, i + 1 + wing * 4);
    for (let i = wing; i < c.length - wing; i++) {
      let hi = true, lo = true;
      for (let k = 1; k <= wing; k++) { if (!(c[i].high > c[i - k].high && c[i].high >= c[i + k].high)) hi = false; if (!(c[i].low < c[i - k].low && c[i].low <= c[i + k].low)) lo = false; }
      if (hi && !after(i).some((b) => c[i].high - b.low >= leave)) hi = false;
      if (lo && !after(i).some((b) => b.high - c[i].low >= leave)) lo = false;
      if (hi) out.push({ price: c[i].high, kind: "high", time: c[i].time, age: (c.length - 1 - i) / c.length });
      if (lo) out.push({ price: c[i].low, kind: "low", time: c[i].time, age: (c.length - 1 - i) / c.length });
    }
    return out;
  }
  // sets: [{ bars, weight, name }]; marks: [{ price, name }]. Up to `max` zones each side of the price, nearest first.
  function zones({ sets = [], marks = [], price, unit, max = 3 } = {}) {
    if (!(price > 0)) return { above: [], below: [], tol: null };
    const tol = unit > 0 ? Math.max(price * 0.00008, unit * 0.2) : price * 0.0005, pts = [];
    for (const s of sets) for (const t of turns(s.bars, s.wing || 3)) if (Math.abs(t.price / price - 1) < 0.15) pts.push({ ...t, w: (s.weight || 1) * (1 - 0.5 * t.age), set: s.name });
    for (const m of marks) if (m.price > 0 && Math.abs(m.price / price - 1) < 0.15) pts.push({ price: m.price, kind: "mark", w: 1.2, name: m.name });
    pts.sort((a, b) => a.price - b.price);
    const groups = []; let g = null;
    for (const p of pts) { if (g && p.price - g.from <= tol * 2 && p.price - g.pts[g.pts.length - 1].price <= tol) g.pts.push(p); else groups.push(g = { from: p.price, pts: [p] }); }
    const all = groups.map(({ pts: a }) => {
      const w = a.reduce((x, p) => x + p.w, 0), mid = a.reduce((x, p) => x + p.price * p.w, 0) / w, real = a.filter((p) => p.kind !== "mark");
      // one turn seen on the minute, five-minute and daily chart is one turn
      const seen = []; for (const p of real) if (!seen.some((t) => Math.abs(t - p.time) < 1800)) seen.push(p.time);
      const names = [...new Set(a.filter((p) => p.name).map((p) => p.name))], score = w + names.length;
      return { price: round(mid), lo: round(Math.min(a[0].price, mid - tol * 0.35)), hi: round(Math.max(a[a.length - 1].price, mid + tol * 0.35)), touches: seen.length, names, score, last: real.length ? Math.max(...real.map((p) => p.time)) : null,
        strength: seen.length >= 5 || (seen.length >= 3 && names.length) ? 3 : seen.length >= 3 || (seen.length >= 2 && names.length) ? 2 : 1 };
    });
    const side = (list, sign) => { // the strongest few near the price, then nearest first
      const near = list.map((z) => ({ ...z, away: Math.abs(z.price / price - 1) })).sort((a, b) => (b.score / (1 + b.away * 40)) - (a.score / (1 + a.away * 40))), out = [];
      for (const z of near) { if (out.length >= max) break; if (!out.some((o) => Math.abs(o.price - z.price) < tol * 2.2)) out.push(z); }
      return out.sort((a, b) => sign * (a.price - b.price)).map(({ score, away, ...z }) => ({ ...z, pct: (z.price / price - 1) * 100 })); };
    return { above: side(all.filter((z) => z.price > price), 1), below: side(all.filter((z) => z.price <= price), -1), tol };
  }
  // shares traded at each price: where the most trading happened, price tends to slow down
  function profile(bars, n = 40) {
    const c = (bars || []).filter((b) => good(b) && b.volume > 0); if (c.length < 10) return null;
    const lo = Math.min(...c.map((b) => b.low)), hi = Math.max(...c.map((b) => b.high)), step = (hi - lo) / n; if (!(step > 0)) return null;
    const v = new Array(n).fill(0);
    for (const b of c) { const a = Math.max(0, Math.min(n - 1, Math.floor((b.low - lo) / step))), z = Math.max(a, Math.min(n - 1, Math.floor((b.high - lo) / step))); for (let i = a; i <= z; i++) v[i] += b.volume / (z - a + 1); }
    const max = Math.max(...v), top = v.indexOf(max);
    return { lo, step, max, rows: v.map((x, i) => ({ from: lo + i * step, to: lo + (i + 1) * step, share: x / max })), busiest: round(lo + (top + 0.5) * step) };
  }
  // Which levels did the price cross between two looks? A move has to clear the zone, not just touch it.
  function crossed(before, now, z) {
    if (!(before > 0) || !(now > 0) || !z) return null;
    for (const x of z.above) if (before <= x.hi && now > x.hi) return { up: true, level: x };
    for (const x of z.below) if (before >= x.lo && now < x.lo) return { up: false, level: x };
    return null;
  }
  // A starting stop and target from the levels: the stop just past the nearest one behind the trade, the target just before
  // the first one ahead that pays at least 1.5 times the risk. Without a suitable level: a normal move, and twice that.
  function plan({ dir = "long", price, zones: z, unit }) {
    if (!(price > 0)) return null; const long = dir !== "short", s = long ? 1 : -1, u = Math.max(unit > 0 ? unit : 0, price * 0.003);
    const behind = long ? z.below : z.above, ahead = long ? z.above : z.below;
    const b = behind.find((x) => { const d = s * (price - (long ? x.lo : x.hi)) + u * 0.25; return d >= u * 0.6 && d <= u * 3.5; });
    const stop = b ? (long ? b.lo : b.hi) - s * u * 0.25 : price - s * u * 1.5, risk = Math.abs(price - stop);
    const a = ahead.find((x) => { const d = s * ((long ? x.lo : x.hi) - price); return d >= risk * 1.5 && d <= risk * 6; });
    const target = a ? (long ? a.lo : a.hi) : price + s * risk * 2;
    return { stop: round(stop), target: round(target), rr: Math.abs(target - price) / risk, stopFrom: b ? b : null, targetFrom: a ? a : null };
  }
  // A public order book: [[price, size, …], …] for bids and asks → orders waiting near the price, and the biggest walls.
  function depth(bids, asks, { within = 0.015, n = 30 } = {}) {
    const num = (a) => (a || []).map((x) => ({ p: +x[0], q: +x[1] })).filter((x) => x.p > 0 && x.q > 0), b = num(bids), a = num(asks); if (!b.length || !a.length) return { bids: [], asks: [] };
    const bid = Math.max(...b.map((x) => x.p)), ask = Math.min(...a.map((x) => x.p)), mid = (bid + ask) / 2, step = (mid * within) / n;
    const bin = (list, s) => { const v = new Array(n).fill(0); for (const x of list) { const i = Math.floor((s * (x.p - mid)) / step); if (i >= 0 && i < n) v[i] += x.p * x.q; } return v.map((usd, i) => ({ price: round(mid + s * (i + 0.5) * step), usd: Math.round(usd) })); };
    const B = bin(b, -1), A = bin(a, 1), sum = (l) => l.reduce((x, y) => x + y.usd, 0), wall = (l) => l.reduce((x, y) => (y.usd > x.usd ? y : x));
    return { bid, ask, mid: round(mid), bids: B, asks: A, buyUsd: sum(B), sellUsd: sum(A), buyWall: wall(B), sellWall: wall(A) };
  }
  // who is pushing: each trade above the one before counts as buying, below as selling; equal ones follow the last direction
  function pressure(tape, since = 0) {
    let last = null, dir = 0, up = 0, down = 0, n = 0;
    for (const x of tape || []) { if (last != null && x.p !== last) dir = x.p > last ? 1 : -1; last = x.p; if (x.t < since) continue; const d = x.side === "buy" ? 1 : x.side === "sell" ? -1 : dir, w = x.v > 0 ? x.v : 1; if (d > 0) up += w; else if (d < 0) down += w; if (d) n++; }
    return n >= 5 ? { buy: up / (up + down), n } : null;
  }
  return { depth, pressure, atr, turns, zones, profile, crossed, plan, median };
});
