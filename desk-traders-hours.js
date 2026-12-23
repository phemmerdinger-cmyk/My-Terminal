// The 23-hour trading day for the desk traders (Nasdaq and NYSE Arca, from 2026-12-06), and what the day traders do outside
// the regular session. Pure; tests/desk-traders-hours.test.js.
//   One trading date D runs from 9 PM the evening before to 8 PM on D. Minutes count from midnight of D, so the evening
//   part of the night session is negative: 9 PM = -180, 4 AM = 240, 9:30 = 570, 8 PM = 1200.
// None of the published results cover these hours. Free data has no share volume for them, so rules that need the
// volume-weighted price use the plain average price instead, and say so.
"use strict";
const OPEN = 570;
// extra: added cost per side, because spreads are wider when few people trade. limit: furthest an entry may fill from
// the price it was decided on (night trading takes limit orders only). Both are our assumptions.
const SESSIONS = { night: { name: "overnight", extra: 0.0008, limit: 0.003 }, pre: { name: "pre-market", extra: 0.0003, limit: 0.003 }, post: { name: "after-hours", extra: 0.0003, limit: 0.003 } };
const DAILY_LIMIT = 0.01, FRESH_MS = 5 * 60_000, FLAT_BEFORE = 15, BAND = 0.001, MIN_BARS = 10;
const SPAN = { night: [-180, 235], pre: [240, 567], post: [null, 1200] };

const addDay = (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// ET calendar day and minute → { day, min, trading, close } on the trading date the market is in. isTrading/closeOf: by date.
function tradeClock({ day, min }, isTrading, closeOf) {
  if (min >= 1260) { const next = addDay(day, 1); return isTrading(next) ? { day: next, min: min - 1440, trading: true, close: closeOf(next) } : { day, min, trading: isTrading(day), close: closeOf(day) }; }
  return { day, min, trading: isTrading(day), close: closeOf(day) };
}
// Which session a minute belongs to. The regular session keeps three minutes after its close to finish its last fills.
function sessionAt({ min, trading, close }) {
  if (!trading) return null;
  const postEnd = close < 960 ? 1020 : SPAN.post[1]; // 1 PM closes: after-hours end at 5 PM
  const make = (id, from, to) => ({ id, from, to, ...SESSIONS[id] });
  if (min >= -180 && min < 240) return make("night", ...SPAN.night);
  if (min >= 240 && min <= OPEN) return make("pre", ...SPAN.pre);
  if (min > OPEN && min <= close + 3) return { id: "regular", name: "regular", from: OPEN, to: close, extra: 0, limit: null };
  if (min > close + 3 && min <= postEnd + 10) return make("post", close, postEnd);
  return null;
}

const inside = (bars, day, from, to) => (bars || []).filter((b) => b.d === day && b.m >= from && b.m < to);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const p2 = (x) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(2)}%`;
// Thin sessions skip minutes, so a check happens on the first price at or after each mark.
const crossed = (s, mark) => s.length > 1 && s.at(-1).m + 1 >= mark && s.at(-2).m + 1 < mark;
const halfHour = (s) => { const at = s.at(-1).m + 1; return crossed(s, Math.floor(at / 30) * 30); };

function average(s, sess, sym) {
  if (!halfHour(s) || s.at(-1).m + 1 < sess.from + 30) return null;
  if (s.length < MIN_BARS) return { skip: `Too few ${sess.name} prices in ${sym}` };
  const avg = mean(s.map((b) => (b.h + b.l + b.c) / 3)), c = s.at(-1).c, off = c / avg - 1;
  if (Math.abs(off) < BAND) return { target: {}, why: `${sym} ${c.toFixed(2)} is too close to its ${sess.name} average (${avg.toFixed(2)}) to cover costs` };
  return { target: { [sym]: Math.sign(off) }, why: `${sym} ${c.toFixed(2)} is ${off > 0 ? "above" : "below"} its ${sess.name} average price (${avg.toFixed(2)})` };
}

// history: half-hour bars [{ d, m, o, c }] of earlier days, including pre-market and after-hours
function band(s, sess, sym, ctx, days = 14) {
  if (!halfHour(s) || s.at(-1).m + 1 < sess.from + 30) return null;
  if (sess.id === "night") return { skip: "Sits out overnight: free data has no history of normal overnight moves" };
  if (s.length < MIN_BARS) return { skip: `Too few ${sess.name} prices in ${sym}` };
  const at = Math.floor((s.at(-1).m + 1) / 30) * 30, by = new Map();
  for (const h of (ctx.historyExt || {})[sym] || []) if (h.d < ctx.day && h.m >= sess.from && h.m < sess.to) { if (!by.has(h.d)) by.set(h.d, []); by.get(h.d).push(h); }
  const recent = [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => v.sort((a, b) => a.m - b.m)).filter((v) => v[0].m === sess.from).slice(-days);
  const moves = recent.map((v) => { const h = v.find((x) => x.m + 30 === at); return h ? Math.abs(h.c / v[0].o - 1) : null; }).filter((x) => x != null);
  if (moves.length < days - 4) return { skip: `Not enough earlier ${sess.name} sessions to know a normal move` };
  const open = s[0].o, ref = ctx.prevClose[sym] > 0 ? ctx.prevClose[sym] : open, sigma = mean(moves), avg = mean(s.map((b) => (b.h + b.l + b.c) / 3)), c = s.at(-1).c;
  const hi = Math.max(open, ref) * (1 + sigma), lo = Math.min(open, ref) * (1 - sigma), dir = c > hi && c > avg ? 1 : c < lo && c < avg ? -1 : 0;
  return { target: dir ? { [sym]: dir } : {}, why: `${sym} ${c.toFixed(2)} ${dir > 0 ? "broke above" : dir < 0 ? "broke below" : "is inside"} its normal ${sess.name} range (${lo.toFixed(2)}–${hi.toFixed(2)})` };
}

// the first half-hour's direction, traded late in the same session: entered at the last :00 or :30 that leaves at least
// 20 minutes before everything is closed (3:00 AM, 8:30 AM, 7:00 PM)
function lastHalf(bySym, sess, ctx) {
  const union = [...new Map(Object.values(bySym).flat().map((b) => [b.m, b])).values()].sort((a, b) => a.m - b.m), mark = Math.floor((sess.to - FLAT_BEFORE - 20) / 30) * 30;
  if (!crossed(union, mark)) return null;
  const target = {}, bits = [];
  for (const [sym, s] of Object.entries(bySym)) {
    const first = s.filter((b) => b.m < sess.from + 30).at(-1), last = s.at(-1), prev = ctx.prevClose[sym];
    if (!first || !(prev > 0) || last.m + 10 < union.at(-1).m || Math.abs(first.c / prev - 1) < BAND) continue;
    const r = first.c / prev - 1; target[sym] = Math.sign(r) / 3; bits.push(`${sym} ${p2(r)}`);
  }
  return { target, why: bits.length ? `First half-hour of ${sess.name}: ${bits.join(", ")}` : `No first-half-hour move of 0.1% or more in ${sess.name}` };
}

function planExt(id, symbols, ctx) {
  const sess = ctx.sess, by = Object.fromEntries(symbols.map((s) => [s, inside(ctx.minute[s], ctx.day, sess.from, sess.to)])), at = Math.max(-Infinity, ...Object.values(by).map((s) => (s.length ? s.at(-1).m + 1 : -Infinity)));
  if (at === -Infinity) return null;
  if (at >= sess.to - FLAT_BEFORE) return { target: {}, why: `Flat before ${sess.name} ends` };
  if (id === "day-lasthalf") return lastHalf(by, sess, ctx);
  const s = by[symbols[0]]; if (!s.length) return null;
  return id === "day-vwap" ? average(s, sess, symbols[0]) : id === "day-noise" ? band(s, sess, symbols[0], ctx) : null;
}

// Daily traders: orders decided on the regular close may fill at a real price in any later session.
// prices: { SYM: { price, at } }. A price further than 1% (against the order) from that close waits for 9:30 instead.
function extFills(orders, positions, prices, equity, now) {
  const held = (s) => (positions[s] ? positions[s].shares : 0), out = [];
  const rows = orders.map((o) => { const p = prices[o.sym], good = p && p.price > 0 && p.at > (o.decidedAt || Infinity) && now - p.at <= FRESH_MS && o.ref > 0;
    const px = good ? p.price : null, sell = o.weight === 0 || (px ? o.weight * equity / px < held(o.sym) : held(o.sym) > 0 && o.weight * equity / (o.ref || 1) < held(o.sym));
    return { o, sell, px: px && (sell ? px >= o.ref * (1 - DAILY_LIMIT) : px <= o.ref * (1 + DAILY_LIMIT)) ? px : null, at: good ? p.at : null }; });
  for (const r of rows.filter((x) => x.sell && x.px)) out.push(r);
  if (rows.every((x) => !x.sell || x.px)) out.push(...rows.filter((x) => !x.sell && x.px)); // buys wait for the sales that pay for them
  return out;
}

// ---- the three main traders, My Trader and the shared checks on the same 23-hour day.
// Exact phase of a minute on the trading date: "night" | "pre" | "regular" | "post", or null while trading is paused.
function phaseAt({ day, min, trading, close }) {
  if (!trading) return null;
  const end = close < 960 ? 1020 : SPAN.post[1], make = (id, from, to) => ({ id, day, min, close, from, to, ext: id !== "regular", name: SESSIONS[id] ? SESSIONS[id].name : "regular", extra: SESSIONS[id] ? SESSIONS[id].extra : 0 });
  if (min >= -180 && min < 240) return make("night", -180, 240);
  if (min >= 240 && min < OPEN) return make("pre", 240, OPEN);
  if (min >= OPEN && min < close) return make("regular", OPEN, close);
  if (min >= close && min < end) return make("post", close, end);
  return null;
}
// The quote as the current session trades it. Outside 9:30-4 the price is the newest real trade of that session (extended
// quote, live stream or finished minute); without one the regular quote is returned with its old time, so nothing can fill on it.
function sessionQuote(q, phase, { tick = null, bar = null, now = Date.now(), start = 0 } = {}) {
  if (!q || q.error || !phase || !phase.ext) return q;
  const seen = [phase.id === "night" ? q.overnight : phase.id === "pre" ? q.preMarket : q.postMarket, tick && { price: tick.p, marketTime: tick.t }, bar && { price: bar.c, marketTime: bar.t * 1000 }]
    .filter((x) => x && x.price > 0 && Number.isFinite(x.marketTime) && x.marketTime <= now && x.marketTime >= start && !(q.marketTime > x.marketTime));
  const x = seen.sort((a, b) => b.marketTime - a.marketTime)[0]; if (!x) return q;
  // after the close, today's move is measured from yesterday's close; before the open, from the last close
  const ref = phase.id === "post" ? q.prevClose : q.price;
  return { ...q, price: x.price, marketTime: x.marketTime, delayMin: 0, regularPrice: q.price, extSession: phase.id, ...(ref > 0 ? { change: x.price - ref, changePct: (x.price / ref - 1) * 100 } : {}) };
}
// Orders decided on a regular close fill outside 9:30-4 only within 1% of it (against the order); otherwise they wait.
const withinLimit = (side, price, ref) => !(ref > 0) || (side === "BUY" ? price <= ref * (1 + DAILY_LIMIT) : price >= ref * (1 - DAILY_LIMIT));
// The day trader's opening-range rules read a session as if it opened at 9:30: same minutes, same checks. The session ends
// early enough to be flat before the next one. There is no share volume here, so each minute counts the same.
function asDaySession(phase) {
  const span = Math.min(390, phase.to - phase.from - FLAT_BEFORE);
  return { min: phase.min - phase.from + OPEN, close: OPEN + span, bars: (bars) => bars.filter((b) => b.d === phase.day && b.m >= phase.from && b.m < phase.from + span).map((b) => ({ ...b, m: b.m - phase.from + OPEN, v: 1 })) };
}
module.exports = { phaseAt, sessionQuote, withinLimit, asDaySession, FLAT_BEFORE, SESSIONS, SPAN, DAILY_LIMIT, FRESH_MS, tradeClock, sessionAt, planExt, extFills, addDay };
