// Replay of the six daily desk traders on past daily bars, using the very same plan and fill code as the live books:
// decide on a close with only the bars known then, fill at the next open, pay the modeled cost. Hypothetical, never a record.
"use strict";
const R = require("./desk-traders-core.js");

const WINDOW = 520, WARMUP = 310; // bars handed to the rules (what the live trader sees) and sessions before the first decision
// { bars: { SYM: daily bars }, adjusted: { SYM: [{ day, close }] }, highs, spx: [{ day, close }] }, api = { freshBook, value, planBook, fillOpen }
async function replay(id, { bars, adjusted, highs = {}, spx }, api, { rest = () => new Promise((ok) => setImmediate(ok)) } = {}) {
  const t = R.byId(id), need = t.symbols.filter((s) => !(bars[s] && bars[s].length));
  if (need.length) return { ok: false, why: `History unavailable for ${need.join(", ")}` };
  const spxBy = new Map(spx.map((p) => [p.day, p.close])), cal = spx.map((p) => p.day);
  const at = Object.fromEntries(t.symbols.map((s) => [s, new Map(bars[s].map((b, i) => [b.day, i]))])), adjAt = Object.fromEntries(t.symbols.map((s) => [s, new Map((adjusted[s] || []).map((b, i) => [b.day, i]))]));
  const book = api.freshBook(), eq = [];
  for (let i = WARMUP; i < cal.length; i++) {
    const day = cal[i], next = cal[i + 1], opens = {};
    for (const o of book.pending) { const k = at[o.sym].get(day); if (k != null) opens[o.sym] = bars[o.sym][k].open; }
    api.fillOpen(book, t, { day, min: R.OPEN + 15, opens, at: 0, next: next || day });
    if (next) {
      const cut = (src, idx) => Object.fromEntries(t.symbols.filter((s) => idx[s].has(day)).map((s) => { const k = idx[s].get(day); return [s, src[s].slice(Math.max(0, k + 1 - WINDOW), k + 1)]; }));
      // an all-time high needs the highest close before the window too
      const hi = {}; for (const s of Object.keys(highs)) { const k = at[s] && at[s].get(day); if (k == null) continue; let h = highs[s].high; for (let j = 0; j < k + 1 - WINDOW; j++) h = Math.max(h, bars[s][j].close); hi[s] = { high: h, through: day }; }
      api.planBook(book, t, { day, next, bars: cut(bars, at), adjusted: cut(adjusted, adjAt), highs: hi, at: 0 });
    }
    for (const [s, p] of Object.entries(book.positions)) { const k = at[s].get(day); if (k != null) p.mark = bars[s][k].close; }
    const v = api.value(book); eq.push(v); book.equity = [{ v: Math.max(v, book.equity.length ? book.equity[0].v : 0) }]; // the running peak is all the loss guard reads
    await rest(); // the site shares this process
  }
  const n = eq.length; if (n < 250) return { ok: false, why: "Less than a year of usable history" };
  const from = cal[WARMUP], to = cal.at(-1), years = n / 252, drop = (a) => { let p = a[0], d = 0; for (const x of a) { p = Math.max(p, x); d = Math.min(d, x / p - 1); } return d; };
  const bench = cal.slice(WARMUP).map((d) => spxBy.get(d)), yearly = (a) => Math.pow(a.at(-1) / a[0], 1 / years) - 1, mid = Math.floor(n / 2);
  return { ok: true, from, to, annual: yearly([R.START, ...eq]), spxAnnual: yearly(bench), drop: drop([R.START, ...eq]), spxDrop: drop(bench), trades: book.closed, winRate: book.closed ? book.wins / book.closed : null,
    later: eq.at(-1) / eq[mid] - 1, spxLater: bench.at(-1) / bench[mid] - 1, laterFrom: cal[WARMUP + mid] };
}
module.exports = { replay, WARMUP, WINDOW };
