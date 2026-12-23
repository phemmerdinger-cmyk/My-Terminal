// Dividends for the paper accounts and for the S&P 500 they are measured against. Pure; tests/realism-core.test.js.
// Who gets one: whoever held the shares when trading ended the evening before the ex-dividend day. Shorts pay it.
// The cash is booked on the ex-dividend day (a broker pays it days later), because that is when the price drops by it.
"use strict";
const { unitsSince } = require("./real-terms-core.js");
const ok = Number.isFinite, SIGN = { BUY: 1, COVER: 1, SELL: -1, SHORT: -1 };
const US = /^[A-Z][A-Z\-]{0,6}$/, usStock = (s) => US.test(s) && !/-USD$/.test(s);
// 8 PM New York the evening before, in winter (9 PM in summer): trading is paused or the new trading day hasn't started.
const cutoff = (day) => Date.parse(day + "T01:00:00Z");
// Shares held at `cut`, signed: today's shares with every later trade undone.
// After a split, trades made before it are counted in today's shares.
function heldAt(now, trades, cut, splits = []) { const h = { ...now }; for (const t of trades) if (SIGN[t.side] && t.t > cut) h[t.sym] = (h[t.sym] || 0) - SIGN[t.side] * t.shares * (splits.length ? unitsSince({ splits }, t.sym, t.t) : 1); return h; }
// divs: { SYM: [{ day, amount }] }. Returns the payments not yet booked. since: when the account (or its copy) began.
function due({ held, trades, divs, booked = [], since, today, splits = [] }) {
  const done = new Set(booked.map((b) => b.key)), out = [], oldest = trades.length ? trades[trades.length - 1].t : Infinity;
  for (const [sym, list] of Object.entries(divs)) for (const d of list) {
    const key = sym + "|" + d.day, cut = cutoff(d.day); if (d.day > today || !(d.amount > 0) || !(cut >= since) || done.has(key)) continue;
    if (trades.length >= 200 && oldest > cut) continue; // the trade list no longer reaches back that far: unknown, so nothing is booked
    const shares = heldAt(held, trades, cut, splits)[sym] || 0; if (Math.abs(shares) < 0.001) continue;
    out.push({ key, sym, day: d.day, shares: +shares.toFixed(4), per: d.amount, amount: +(shares * d.amount).toFixed(2) });
  }
  return out.filter((x) => x.amount !== 0).sort((a, b) => a.day.localeCompare(b.day));
}
// Closing values already recorded on or after that day get the cash too, so the history shows it when it was earned.
function book(b, list) { for (const x of list) { b.cash = +(b.cash + x.amount).toFixed(6); for (const p of b.equity || []) if (p.d >= x.day) p.v = +(p.v + x.amount).toFixed(2); } b.divs = [...list.slice().reverse(), ...(b.divs || [])].slice(0, 400); b.divTotal = +((b.divTotal || 0) + list.reduce((a, x) => a + x.amount, 0)).toFixed(2); return b; }

const holdings = (b) => Object.fromEntries(Object.entries(b.positions).map(([s, p]) => [s, p.dir === "short" ? -p.shares : p.shares]));
const symbolsOf = (b) => [...Object.keys(b.positions), ...(b.trades || []).map((t) => t.sym)].filter((s) => s && usStock(s));
// Book everything one account is owed. Returns the new payments.
function credit(b, { divs, since, today }) { const list = due({ held: holdings(b), trades: b.trades || [], divs, booked: b.divs, since, today, splits: b.splits }); if (list.length) book(b, list); return list; }

// The index price drops when its companies pay dividends. Older levels are lowered by what has been paid since, so that
// "level now / older level" is the return with dividends reinvested. spy: [{ day, y }] with y = dividend / price before it.
const factor = (spy, day) => (spy || []).reduce((f, d) => (d.day > day ? f * (1 - d.y) : f), 1);
function adjust(spy, { spx0 = null, sinceDay = null, points = [] }) {
  const lower = (p) => { const f = p.d ? factor(spy, p.d) : 1; return f === 1 ? p : { ...p, raw: p.spx ?? p.s, ...(ok(p.spx) ? { spx: p.spx * f } : {}), ...(ok(p.s) ? { s: p.s * f } : {}) }; };
  return { spx0: spx0 > 0 && sinceDay ? spx0 * factor(spy, sinceDay) : spx0, points: points.map(lower) };
}
const unadjust = (points) => (points || []).map(({ raw, ...p }) => (raw == null ? p : { ...p, ...(p.s != null ? { s: raw } : { spx: raw }) })); // a browser backup going back into a saved account
module.exports = { credit, symbolsOf, unadjust, due, book, heldAt, factor, adjust, usStock, cutoff };
