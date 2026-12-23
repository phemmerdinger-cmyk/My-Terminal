"use strict";
// Stale and mistaken prints. Outside 9:30-4 Yahoo mixes late-reported trades into its minute bars and stream (SPY printed
// $690.85 on 2026-12-22 while it traded at $729). One filter stands in front of every chart, quote and bot:
// a price has to agree with the trades around it, or be repeated, before anything may use it. Nothing is ever invented:
// a bar keeps only its own believable prices, and a bar with none is left out.
const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const pos = (x) => Number.isFinite(x) && x > 0;
const TOL = 0.015, AROUND = 4;

// bars oldest first; keys = field names; check(bar) = false leaves a bar alone (regular-session bars carry real volume)
function cleanBars(bars, { keys = ["open", "high", "low", "close"], check = () => true, tol = TOL } = {}) {
  const [O, H, L, C] = keys, list = bars || [], closes = list.map((b) => b[C]), out = [];
  const moves = []; for (let i = 1; i < closes.length; i++) if (pos(closes[i]) && pos(closes[i - 1])) moves.push(Math.abs(closes[i] / closes[i - 1] - 1));
  let prevOk = null; // the last close that was accepted: a confirmed move counts at once
  const wick = 3 * (median(list.filter(check).map((b) => b[H] - b[L]).filter((x) => x > 0)) || 0); // a lone wick far longer than the bars around it, on no reported volume
  const lim = Math.min(0.05, Math.max(tol, 6 * (median(moves) || 0)));
  for (let i = 0; i < list.length; i++) {
    const b = list[i]; if (!check(b)) { out.push(b); prevOk = b[C]; continue; }
    const before = closes.slice(Math.max(0, i - AROUND), i).filter(pos), after = closes.slice(i + 1, i + 1 + AROUND).filter(pos);
    if (before.length + after.length < 3) { out.push(b); continue; } // too little to judge by
    const refs = [before.length ? median(before) : null, after.length ? median(after) : null, prevOk].filter(pos);
    const near = list.slice(Math.max(0, i - 2), i).concat(list.slice(i + 1, i + 3)), room = Math.max(wick, Math.max(...refs) * 0.0015);
    const hiN = Math.max(...near.map((x) => Math.max(x[O], x[C])), b[C]), loN = Math.min(...near.map((x) => Math.min(x[O], x[C])), b[C]);
    const lo = Math.max(Math.min(...refs) * (1 - lim), wick > 0 && near.length >= 3 && !(b.volume > 0 || b.v > 0) ? loN - room : 0), hi = Math.min(Math.max(...refs) * (1 + lim), wick > 0 && near.length >= 3 && !(b.volume > 0 || b.v > 0) ? hiN + room : Infinity), ok = (p) => pos(p) && p >= lo && p <= hi;
    if (ok(b[O]) && ok(b[H]) && ok(b[L]) && ok(b[C])) { out.push(b); prevOk = b[C]; continue; }
    const good = [b[O], b[H], b[L], b[C]].filter(ok); if (!good.length) continue; // nothing believable yet: a real move is confirmed by the next bar
    const c = ok(b[C]) ? b[C] : ok(b[O]) ? b[O] : good[0], o = ok(b[O]) ? b[O] : c;
    prevOk = c; out.push({ ...b, [O]: o, [H]: Math.max(o, c, ...good), [L]: Math.min(o, c, ...good), [C]: c, fixed: true });
  }
  return out;
}

// The newest print of a list that agrees with the ones before it. Two in a row at a new level count as a real move.
function lastGood(prints, { tol = 0.02 } = {}) {
  const a = (prints || []).filter((p) => p && pos(p.price));
  for (let i = a.length - 1; i >= 0; i--) {
    const before = a.slice(Math.max(0, i - 5), i).map((p) => p.price);
    if (before.length < 3 || Math.abs(a[i].price / median(before) - 1) <= tol || Math.abs(a[i].price / a[i - 1].price - 1) <= 0.005) return a[i];
  }
  return null;
}

// Live trades: a jump waits until three trades in a row, at least two seconds apart from first to last, agree on it.
function createGate({ tol = 0.02, same = 0.01, need = 3, spanMs = 2000, staleMs = 30 * 60e3 } = {}) {
  const last = new Map(), held = new Map(); let dropped = 0;
  const take = (sym, p, t) => { last.set(sym, { p, t }); held.delete(sym); return true; };
  function accept(sym, p, t) {
    if (!pos(p)) return false;
    const l = last.get(sym);
    if (!l || t - l.t > staleMs || Math.abs(p / l.p - 1) <= tol) return take(sym, p, Math.max(t, l ? l.t : 0));
    const h = held.get(sym);
    if (h && Math.abs(p / h.p - 1) <= same) { h.n++; if (h.n >= need && t - h.t >= spanMs) return take(sym, p, t); }
    else held.set(sym, { p, t, n: 1 });
    dropped++; return false;
  }
  return { accept, stats: () => ({ dropped }) };
}
module.exports = { cleanBars, lastGood, createGate, median };
