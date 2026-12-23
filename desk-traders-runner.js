// Books and schedule for the nine desk traders (rules in desk-traders-core.js). Paper money, one $30,000 account each,
// stored in one document. Daily traders decide on finalized closes and fill at the next session's 9:30 ET opening print;
// day traders decide on a sealed minute bar and fill at the open of a bar that starts after the decision. Costs are
// modeled on every fill. A price that never prints is never estimated: entries lapse, exits wait for the next real print.
// Since 2026-12-22 all nine work the 23-hour day (desk-traders-hours.js): daily traders' orders fill at the first real price
// in any session (the 9:30 opening print is the fallback), day traders trade each session separately and end it flat.
"use strict";
const R = require("./desk-traders-core.js"), BS = require("./bot-size-core.js");
const H = require("./desk-traders-hours.js"), DIV = require("./dividend-core.js");
const { replay } = require("./desk-traders-replay.js");

const START = R.START, OPEN = R.OPEN, FILL_UNTIL = OPEN + 15, LOG = 200, DAYS = 800;
const positive = (x) => Number.isFinite(x) && x > 0;
const freshBook = () => ({ cash: START, positions: {}, pending: [], trades: [], fills: 0, closed: 0, wins: 0, won: 0, lost: 0, costs: 0, equity: [], planned: null, rebalanced: null, note: null, error: null, firstTrade: null });
const fresh = (now) => ({ v: 1, since: now, spx0: null, books: Object.fromEntries(R.TRADERS.map((t) => [t.id, freshBook()])) });

const plainBench = (spx0, since, points = []) => ({ spx0, points }); // the server passes one that adds the S&P 500's dividends
const value = (book, prices = {}) => book.cash + Object.entries(book.positions).reduce((a, [s, p]) => a + p.shares * (positive(prices[s]) ? prices[s] : p.mark), 0);

// Loss guards, ours and not part of the published rules: half size once a trader is 10% under its best closing value,
// quarter size at 20% (never zero, or it could not recover), and a day trader that loses 3% in a session is done for it.
const DAY_STOP = 0.03;
function guard(book) {
  const peak = Math.max(START, ...book.equity.map((p) => p.v)), drop = value(book) / peak - 1;
  return drop <= -0.2 ? 0.25 : drop <= -0.1 ? 0.5 : 1;
}

// Move one symbol to `shares` (signed) at reference price px, paying `cost` per side. Realized P&L is after costs.
function trade(book, sym, shares, px, { cost, at, day, why, extra = {} }) {
  const base = cost, step = (delta) => {
    if (!(Math.abs(delta * px) >= 1)) return; const cost = trade.rate ? trade.rate(sym, px, Math.abs(delta * px), base) : base; // the server's real or estimated cost for this symbol
    const pos = book.positions[sym], held = pos ? pos.shares : 0, closing = held !== 0 && Math.sign(delta) !== Math.sign(held);
    const fill = px * (1 + Math.sign(delta) * cost), fee = Math.abs(delta) * px * cost, side = delta > 0 ? (closing ? "COVER" : "BUY") : (closing ? "SELL" : "SHORT");
    book.cash -= delta * fill; book.costs += fee; book.fills++; if (!book.firstTrade) book.firstTrade = at;
    let pnl = null;
    if (closing) {
      pnl = -delta * (fill - pos.entry); // selling a long: delta < 0; covering a short: delta > 0
      book.closed++; if (pnl > 0) { book.wins++; book.won += pnl; } else book.lost -= pnl;
      pos.shares = held + delta; pos.mark = px; if (Math.abs(pos.shares * px) < 1) { book.cash += pos.shares * px; delete book.positions[sym]; }
    } else {
      const total = held + delta, entry = pos ? (pos.entry * held + fill * delta) / total : fill;
      book.positions[sym] = { ...(pos || { at, day }), shares: total, entry, mark: px, ...extra };
    }
    book.trades.unshift({ t: at, day, sym, side, shares: +Math.abs(delta).toFixed(4), price: +fill.toFixed(4), cost: +fee.toFixed(2), pnl: pnl == null ? null : +pnl.toFixed(2), why });
    book.trades.length = Math.min(book.trades.length, LOG);
  };
  const held = book.positions[sym] ? book.positions[sym].shares : 0;
  if (held && shares && Math.sign(held) !== Math.sign(shares)) { step(-held); step(shares); } else step(shares - held);
}

// ---- daily traders: today's queued orders at the opening print. opens: { SYM: 9:30 open }
function fillOpen(book, t, { day, min, opens, at, next }) {
  const due = book.pending.filter((o) => o.openDay === day); if (!due.length) return false;
  for (const o of due) { const p = book.positions[o.sym]; if (p && positive(opens[o.sym])) p.mark = opens[o.sym]; }
  const equity = value(book), want = (o) => o.weight * equity / opens[o.sym], held = (s) => (book.positions[s] ? book.positions[s].shares : 0);
  let changed = false; const done = new Set();
  const fill = (o, shares) => { trade(book, o.sym, shares, opens[o.sym], { cost: t.cost, at, day, why: o.why, extra: o.stop ? { stop: o.stop, top: o.top } : {} }); done.add(o); changed = true; };
  const priced = due.filter((o) => positive(opens[o.sym])), isSell = (o) => o.weight === 0 || want(o) < held(o.sym);
  for (const o of priced.filter(isSell)) fill(o, want(o));
  // buys wait for the sales that pay for them, but not past 9:40
  const waiting = due.some((o) => !done.has(o) && !positive(opens[o.sym]) && held(o.sym) > 0);
  if (!waiting || min >= OPEN + 10) for (const o of priced.filter((x) => !done.has(x))) {
    const px = opens[o.sym] * (1 + t.cost), room = Math.max(0, book.cash) / px; fill(o, Math.min(want(o), held(o.sym) + room));
  }
  book.pending = book.pending.filter((o) => !done.has(o));
  if (min >= FILL_UNTIL) for (const o of book.pending.filter((x) => x.openDay === day)) {
    changed = true;
    if (held(o.sym) || t.desk === "quant") o.openDay = next; // sales, and a rebalance's purchases, try again tomorrow
    else { book.pending = book.pending.filter((x) => x !== o); book.error = `${o.sym} had no opening price on ${day}, so that buy lapsed`; }
  }
  return changed;
}

// ---- daily traders outside the regular session. prices: { SYM: { price, at } }, real prints only
function fillExt(book, t, { day, prices, now, sess }) {
  if (!book.pending.length) return false;
  const equity = value(book), fills = H.extFills(book.pending, book.positions, prices, equity, now), cost = t.cost + sess.extra;
  for (const { o, px, at } of fills) {
    const held = book.positions[o.sym] ? book.positions[o.sym].shares : 0, want = o.weight * equity / px, room = Math.max(0, book.cash) / (px * (1 + cost));
    trade(book, o.sym, want < held ? want : Math.min(want, held + room), px, { cost, at, day, why: `${o.why} · ${sess.name}`, extra: o.stop ? { stop: o.stop, top: o.top } : {} });
    book.pending = book.pending.filter((x) => x !== o);
  }
  return fills.length > 0;
}

// ---- day traders: one pass over the newest minute bars
function stepDay(book, t, ctx, memory) {
  const { day, now } = ctx, sess = ctx.sess && ctx.sess.id !== "regular" ? ctx.sess : null, sid = sess ? sess.id : "regular", close = sess ? sess.to : ctx.close, from = sess ? sess.from : OPEN, cost = t.cost + (sess ? sess.extra : 0); let changed = false;
  const bars = Object.fromEntries(t.symbols.map((s) => [s, (ctx.minute[s] || []).filter((b) => b.d === day && b.m >= from && b.m < close)]));
  for (const [s, p] of Object.entries(book.positions)) {
    const b = bars[s] && bars[s].at(-1); if (b) p.mark = b.c;
    if ((p.day < day || (p.sess || "regular") !== sid) && !book.pending.some((o) => o.sym === s)) { book.pending.push({ sym: s, weight: 0, why: "No fresh price before the last session ended", decidedAt: now, day }); changed = true; }
  }
  if (!book.today || book.today.d !== day) { book.today = { d: day, v: value(book), stopped: false }; changed = true; }
  if (!book.today.stopped && value(book) <= book.today.v * (1 - DAY_STOP)) { book.today.stopped = true; changed = true; }
  // Thin sessions can stop printing well before they end, so getting flat goes by the clock, not by the next bar.
  const ending = !!sess && ctx.min >= close - H.FLAT_BEFORE;
  if (ending) {
    for (const o of [...book.pending]) if (o.weight !== 0) { changed = true; if (book.positions[o.sym]) o.weight = 0; else book.pending = book.pending.filter((x) => x !== o); }
    for (const s of Object.keys(book.positions)) if (!book.pending.some((o) => o.sym === s)) { book.pending.push({ sym: s, weight: 0, why: `Flat before ${sess.name} ends`, decidedAt: now, day }); changed = true; }
    if (book.note !== `Flat before ${sess.name} ends`) { book.note = `Flat before ${sess.name} ends`; changed = true; }
  }
  // 1) fills: the open of the first bar that starts after the decision
  for (const o of [...book.pending]) {
    const exit = o.weight === 0, b = (bars[o.sym] || []).find((x) => x.t * 1000 > o.decidedAt), late = o.day !== day || (b ? b.t * 1000 : now) - o.decidedAt > 5 * 60_000;
    if (late && !exit) {
      if (book.positions[o.sym]) { o.weight = 0; } // a reversal that lapsed still has to close what it was reversing
      else { book.pending = book.pending.filter((x) => x !== o); book.error = `${o.sym} entry lapsed: no fresh price in time`; changed = true; continue; }
    }
    if (!b) continue;
    book.pending = book.pending.filter((x) => x !== o); changed = true;
    if (sess && !exit && o.ref > 0 && Math.sign(o.weight) * (b.o / o.ref - 1) > sess.limit) { // past the limit price: no entry, but still close what it was reversing
      book.error = `${o.sym} moved past its ${sess.name} limit price, so that entry was skipped`; o.weight = 0; if (!book.positions[o.sym]) continue;
    }
    trade(book, o.sym, o.weight * value(book, { [o.sym]: b.o }) / b.o, b.o, { cost, at: b.t * 1000, day, why: o.why, extra: { sess: sid } });
    if (book.positions[o.sym]) book.positions[o.sym].mark = bars[o.sym].at(-1).c;
  }
  // 2) after the close: anything still open leaves at the session's last real print
  if (ctx.min >= close + 2) {
    for (const s of Object.keys(book.positions)) { const b = bars[s] && bars[s].at(-1); if (b && b.m >= close - 10) { trade(book, s, 0, b.c, { cost, at: (b.t + 60) * 1000, day, why: "Closed at the session's last price" }); changed = true; } }
    if (book.pending.length) { book.pending = book.pending.filter((o) => book.positions[o.sym]); changed = true; }
    return changed;
  }
  if (ending) return changed;
  // 3) decisions: the newest bars not yet judged (at most three minutes back, in case a poll was missed)
  const top = Math.max(-Infinity, ...Object.values(bars).map((b) => (b.length ? b.at(-1).m : -Infinity))), key = day + t.id;
  if (top === -Infinity) return changed;
  for (let m = Math.max(from, top - 2, (memory.get(key) ?? -Infinity) + 1); m <= top; m++) {
    const cut = Object.fromEntries(Object.entries(bars).map(([s, b]) => [s, b.filter((x) => x.m <= m)])), stamp = Object.values(cut).map((b) => b.at(-1)).find((b) => b && b.m === m);
    if (!stamp || now - (stamp.t + 60) * 1000 > 180_000) continue;
    const d = book.today.stopped ? { target: {}, why: `Lost ${DAY_STOP * 100}% today, so it is done until tomorrow` } : sess ? H.planExt(t.id, t.symbols, { ...ctx, minute: cut }) : R.planDay(t.id, { ...ctx, minute: cut });
    if (d && d.skip) { if (book.note !== d.skip) { book.note = d.skip; changed = true; } continue; } // may still be decided on the next poll
    memory.set(key, m); if (!d) continue;
    if (book.note !== d.why) { book.note = d.why; changed = true; }
    for (const s of t.symbols) {
      const want = (d.target[s] || 0) * guard(book) * (book.scale || 1), have = book.positions[s] ? book.positions[s].shares : 0, queued = book.pending.find((o) => o.sym === s);
      if (queued && Math.sign(queued.weight) === Math.sign(want)) continue;
      if (queued) { book.pending = book.pending.filter((o) => o !== queued); changed = true; }
      if (Math.sign(want) !== Math.sign(have)) { book.pending.push({ sym: s, weight: want, why: d.why, decidedAt: now, day, ref: cut[s].length ? cut[s].at(-1).c : null }); changed = true; }
    }
  }
  return changed;
}

const prevMonth = (day) => { const d = new Date(day.slice(0, 7) + "-15T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };
function planBook(book, t, { day, next, bars, adjusted, highs, at }) {
  for (const [s, p] of Object.entries(book.positions)) { const b = (bars[s] || []).at(-1); if (b && b.day === day) p.mark = b.close; }
  const total = value(book), monthEnd = next.slice(0, 7) !== day.slice(0, 7), first = !book.rebalanced;
  const plan = R.planDaily(t.id, { day, bars, adjusted, highs, positions: book.positions, first, monthEnd: monthEnd || (!first && book.rebalanced < prevMonth(day)),
    weights: Object.fromEntries(Object.entries(book.positions).map(([s, p]) => [s, p.shares * p.mark / total])) });
  if (plan.wait) return plan.wait;
  const size = guard(book) * (book.scale || 1); // T-bills are the safe place, so they are never cut
  if (size < 1) plan.orders = plan.orders.map((o) => (o.sym === "BIL" ? o : { ...o, weight: o.weight * size }))
    .filter((o) => { const p = book.positions[o.sym]; return !o.weight || !p || Math.abs(o.weight - p.shares * p.mark / total) >= 0.03; });
  for (const [s, x] of Object.entries(plan.stops || {})) if (book.positions[s]) Object.assign(book.positions[s], x);
  // New decisions replace older orders. What survives: a swing sale still waiting for a price, and an unfinished monthly
  // rebalance on days the quant rules only hold (no note).
  const named = new Set(plan.orders.map((o) => o.sym));
  book.pending = [...book.pending.filter((o) => !named.has(o.sym) && (t.desk === "quant" ? !plan.note : book.positions[o.sym] && o.weight === 0)).map((o) => ({ ...o, openDay: next })), ...plan.orders.map((o) => ({ ...o, openDay: next, decidedAt: at, ref: ((bars[o.sym] || []).at(-1) || {}).close || null }))];
  if (plan.note) book.note = plan.note;
  book.planned = day; book.error = null; book.rebalanced = monthEnd ? day.slice(0, 7) : first ? prevMonth(day) : book.rebalanced < prevMonth(day) ? prevMonth(day) : book.rebalanced;
  return null;
}

// deps: store; clock() → { day, min, trading, close }; nextSession/prevSession(day); minuteBars(sym); halfHours(sym);
// daily(sym, day) → { bars, adjusted }; longHigh(sym) → { high, through }; quotes(syms) → { SYM: price }; mainTraders()
function createDeskTraders({ store, clock, now = Date.now, nextSession, prevSession, minuteBars, halfHours, daily, longHigh, quotes, sizing = false, mainTraders = async () => ({}), past = null,
  bench = plainBench, splits = () => false, nightBars = null, nightReady = async () => false, halfHoursExt = async () => [], live = null }) {
  let state = null, serial = Promise.resolve(), ticking = false, lastFault = null;
  const memory = new Map(), dailyCache = new Map();
  const run = (fn) => { const next = serial.then(async () => {
    if (!state) { state = (await store.get("books")) || fresh(now()); for (const t of R.TRADERS) if (!state.books[t.id]) state.books[t.id] = freshBook(); }
    return fn(state); }); serial = next.catch(() => {}); return next; };
  // Work on a copy and swap it in only once it is saved, so a failed write never leaves a trade half recorded.
  const update = (fn) => run(async (s) => { const copy = structuredClone(s), cut = Object.values(copy.books).map(splits).some(Boolean); if (!fn(copy) && !cut) { state = copy; return false; } await store.set("books", copy); state = copy; return true; });
  const gather = async (syms, fn, n = 4) => { const out = {}; for (let i = 0; i < syms.length; i += n) await Promise.all(syms.slice(i, i + n).map(async (s) => { try { out[s] = await fn(s); } catch { /* missing stays missing */ } })); return out; };
  const of = (desk) => R.TRADERS.filter((t) => t.desk === desk);
  const symsOf = (ts) => [...new Set(ts.flatMap((t) => t.symbols))];

  // Day and swing traders earn their size (bot-size-core.js), set after each close. The quant desk's monthly allocations don't
  // trade often enough to be judged that way and always run at full size.
  const earners = R.TRADERS.filter((t) => t.desk !== "quant").map((t) => t.id), rescale = (s) => { for (const id of earners) s.books[id].scale = sizeOf(s, s.books[id]).x; };
  const sizeOf = (s, b) => { const m = bench(s.spx0, s.since, b.equity); return BS.ofBook({ ...b, equity: m.points }, START, m.spx0); };
  async function begin() { // the S&P 500 level every one of the nine is measured from
    if (sizing && await run((s) => earners.some((id) => !s.books[id].scale))) await update((s) => { rescale(s); return true; });
    if (await run((s) => !!s.spx0)) return;
    const px = (await quotes(["^GSPC"]))["^GSPC"]; if (!positive(px)) return;
    await update((s) => { if (s.spx0) return false; s.spx0 = px; s.since = now(); return true; });
  }

  // Pre-market, after-hours and overnight: the same three day traders on that session's own prices.
  async function dayTickExt(t, sess) {
    const ts = of("day"), night = sess.id === "night";
    if (night && !(nightBars && await nightReady())) {
      const why = "Waiting for pre-market: no overnight prices are arriving from Robinhood. Paste a fresh login on Trade Desk";
      await update((s) => ts.map((x) => (s.books[x.id].note === why ? false : ((s.books[x.id].note = why), true))).some(Boolean)); return;
    }
    const minute = await gather(symsOf(ts), night ? nightBars : minuteBars), half = await gather(symsOf(ts), halfHours), prev = {}, before = prevSession(t.day);
    for (const s of symsOf(ts)) { // the last regular close: today's once the session is over, otherwise the day before's
      const last = sess.id === "post" ? (minute[s] || []).filter((b) => b.d === t.day && b.m >= OPEN && b.m < t.close).at(-1) : (half[s] || []).filter((x) => x.d < t.day).at(-1);
      if (last && (sess.id === "post" || last.d === before)) prev[s] = last.c;
    }
    const historyExt = night ? {} : await gather(["SPY"], halfHoursExt);
    const ctx = { day: t.day, close: t.close, min: t.min, now: now(), minute, prevClose: prev, historyExt, sess };
    try { await update((s) => ts.map((x) => stepDay(s.books[x.id], x, ctx, memory)).some(Boolean)); }
    catch (e) { memory.clear(); throw e; }
  }
  async function dailyTickExt(t, sess) {
    const ts = R.TRADERS.filter((x) => x.desk !== "day"), night = sess.id === "night";
    const syms = await run((s) => [...new Set(ts.flatMap((x) => s.books[x.id].pending.map((o) => o.sym)))]);
    if (!syms.length || (night && !(nightBars && await nightReady()))) return;
    const got = await gather(syms, night ? nightBars : minuteBars), prices = {};
    for (const [s, bars] of Object.entries(got)) { const b = bars.filter((x) => x.d === t.day && x.m >= sess.from && x.m < sess.to).at(-1); if (b) prices[s] = { price: b.c, at: b.t * 1000 }; } // the whole minute must come after the decision
    await update((s) => ts.map((x) => fillExt(s.books[x.id], x, { day: t.day, prices, now: now(), sess })).some(Boolean));
  }

  async function dayTick(t) {
    const ts = of("day"), minute = await gather(symsOf(ts), minuteBars), half = await gather(["SPY"], halfHours), prev = {};
    const lh = t.min >= t.close - 40 && t.min < t.close - 20 ? await gather(["SPY", "IWM", "IYR"], halfHours) : {}, before = prevSession(t.day);
    for (const [s, h] of Object.entries(lh)) { const last = h.filter((x) => x.d < t.day).at(-1); if (last && last.d === before) prev[s] = last.c; }
    const ctx = { day: t.day, close: t.close, min: t.min, now: now(), minute, history30: half, prevClose: prev };
    try { await update((s) => ts.map((x) => stepDay(s.books[x.id], x, ctx, memory)).some(Boolean)); }
    catch (e) { memory.clear(); throw e; } // nothing was saved, so those bars are judged again
  }

  async function openTick(t) {
    const ts = R.TRADERS.filter((x) => x.desk !== "day");
    // a server that was off misses opens: roll what is still wanted, drop stale swing buys
    await update((s) => { let c = false; for (const x of ts) { const b = s.books[x.id]; for (const o of [...b.pending]) if (o.openDay < t.day) { c = true; if (b.positions[o.sym] || x.desk === "quant") o.openDay = t.day; else b.pending = b.pending.filter((y) => y !== o); } } return c; });
    const syms = await run((s) => [...new Set(ts.flatMap((x) => s.books[x.id].pending.filter((o) => o.openDay === t.day).map((o) => o.sym)))]);
    if (!syms.length) return;
    const got = await gather(syms, minuteBars), opens = {};
    for (const [s, bars] of Object.entries(got)) { const b = bars.find((x) => x.d === t.day && x.m === OPEN); if (b) opens[s] = b.o; }
    const ctx = { day: t.day, min: t.min, opens, at: now(), next: nextSession(t.day) };
    await update((s) => ts.map((x) => fillOpen(s.books[x.id], x, ctx)).some(Boolean));
  }

  async function planTick(t, day) {
    const next = nextSession(day), ts = await run((s) => R.TRADERS.filter((x) => x.desk !== "day" && (s.books[x.id].planned || "") < day));
    if (!ts.length) return;
    for (const k of dailyCache.keys()) if (!k.endsWith(day)) dailyCache.delete(k);
    const need = symsOf(ts).filter((s) => !dailyCache.has(s + day)), got = await gather(need, (s) => daily(s, day));
    for (const [s, d] of Object.entries(got)) dailyCache.set(s + day, d);
    const have = (f) => Object.fromEntries(symsOf(ts).filter((s) => dailyCache.has(s + day)).map((s) => [s, dailyCache.get(s + day)[f]]));
    const highs = ts.some((x) => x.id === "swing-ath") ? await gather(R.LARGE_CAPS, longHigh) : {};
    if (clock().day !== t.day || (day !== t.day && clock().min >= OPEN)) return; // took too long: never decide after the open it was meant for
    const ctx = { day, next, bars: have("bars"), adjusted: have("adjusted"), highs, at: now() };
    await update((s) => { let c = false; for (const x of ts) {
      const b = s.books[x.id]; let wait; try { wait = planBook(b, x, ctx); } catch (e) { wait = "a rule error: " + String(e.message || e).slice(0, 120); }
      const err = wait ? `Waiting for ${wait}` : null; if (!wait || b.error !== err) c = true; b.error = err; } return c; });
  }

  // Once a week, off-hours: replay the daily traders' own rules on recent real prices. Shown on the card; it changes no trade.
  let replays = null, replaying = false;
  const loadReplays = async () => (replays = replays || (await store.get("replays")) || { day: null, results: {} });
  async function replayTick(t) {
    const have = await loadReplays(); if (!past || replaying || (have.day && Date.parse(t.day) - Date.parse(have.day) < 6.5 * 864e5)) return;
    replaying = true;
    try {
      const results = {}, spx = (await past("^GSPC")).bars;
      for (const x of R.TRADERS.filter((y) => y.desk !== "day")) {
        try {
          const got = await gather(x.symbols, past, 2), pickOf = (f) => Object.fromEntries(Object.entries(got).map(([s, d]) => [s, d[f]]));
          const highs = x.id === "swing-ath" ? await gather(x.symbols, (s) => longHigh(s, got[s].bars[0].day)) : {};
          results[x.id] = await replay(x.id, { bars: pickOf("bars"), adjusted: pickOf("adjusted"), highs, spx }, { freshBook, value, planBook, fillOpen });
        } catch (e) { results[x.id] = { ok: false, why: String(e.message || e).slice(0, 120) }; }
      }
      const next = { day: t.day, results }; await store.set("replays", next); replays = next;
    } finally { replaying = false; }
  }

  async function recordTick(t) {
    const syms = await run((s) => (Object.values(s.books).every((b) => b.equity.at(-1)?.d === t.day) ? null : ["^GSPC", ...new Set(Object.values(s.books).flatMap((b) => Object.keys(b.positions)))]));
    if (!syms) return;
    const px = await quotes(syms); if (syms.some((s) => !positive(px[s]))) return;
    await update((s) => { for (const b of Object.values(s.books)) { for (const [k, p] of Object.entries(b.positions)) p.mark = px[k]; if (b.equity.at(-1)?.d !== t.day) b.equity = [...b.equity, { d: t.day, v: +value(b).toFixed(2), s: px["^GSPC"], ...(b.scale ? { x: b.scale } : {}) }].slice(-DAYS); } if (sizing) rescale(s); return true; });
  }

  async function tick() {
    if (ticking) return; ticking = true; const faults = [];
    const step = async (name, fn) => { try { await fn(); } catch (e) { faults.push(`${name}: ${String(e.message || e).slice(0, 160)}`); } };
    try {
      const t = clock(); if (!t.trading) return;
      await step("start", begin);
      if (t.min > OPEN && t.min <= FILL_UNTIL + 1) await step("opening fills", () => openTick(t));
      const sess = H.sessionAt(t);
      if (sess && sess.id === "regular") await step("day desk", () => dayTick(t));
      else if (sess) { await step(`${sess.name} day desk`, () => dayTickExt(t, sess)); await step(`${sess.name} orders`, () => dailyTickExt(t, sess)); }
      if (t.min >= t.close + 25 && t.min % 5 === 0) await step("daily plan", () => planTick(t, t.day));
      if (t.min < OPEN - 2 && t.min % 5 === 0) await step("catch-up plan", () => planTick(t, prevSession(t.day)));
      if (t.min >= t.close + 20) await step("closing values", () => recordTick(t));
      if (t.min >= t.close + 35 || t.min < OPEN - 60) replayTick(t).catch((e) => console.error("desk traders replay", e.message)); // slow, so nothing waits for it
    } finally { lastFault = faults.length ? faults.join(" · ") : null; ticking = false; }
  }

  async function view(desk, { full = false } = {}) { // full: every kept trade, for Bot HQ's statistics
    if (!R.DESKS.includes(desk)) throw new Error("desk must be day, swing or quant");
    const s = await run((x) => structuredClone(x)), ts = of(desk), main = (await mainTraders())[desk] || null, past = (await loadReplays().catch(() => ({ results: {} }))).results;
    let px = {}; try { px = await (live || quotes)(["^GSPC", ...new Set(ts.flatMap((t) => Object.keys(s.books[t.id].positions)))]); } catch { /* saved marks are used and flagged */ }
    const spx = positive(px["^GSPC"]) ? px["^GSPC"] : null;
    const traders = ts.map((t) => {
      const b = s.books[t.id], v = value(b, px), m = bench(s.spx0, s.since, b.equity), pts = m.points.map((p) => ({ d: p.d, r: p.v / START - 1, s: m.spx0 ? p.s / m.spx0 - 1 : null }));
      return { ...summarize({ id: t.id, name: t.name, value: v, start: START, spx0: m.spx0, spx, trades: b.fills, closed: b.closed, wins: b.wins, since: s.since }),
        style: t.style, summary: t.summary, rules: R.rulesOf(t), published: t.published, source: t.source, url: t.url, caveat: t.caveat, costBps: t.cost * 1e4,
        profitFactor: b.lost > 0 ? b.won / b.lost : null, costs: +b.costs.toFixed(2), dividends: b.divTotal || 0, note: b.note, error: b.error, replay: past[t.id] || null, guard: guard(b), size: sizing && t.desk !== "quant" ? sizeOf(s, b) : null, stoppedToday: !!(b.today && b.today.stopped && b.today.d === clock().day), stale: Object.keys(b.positions).some((k) => !positive(px[k])),
        positions: Object.entries(b.positions).map(([sym, p]) => { const m = positive(px[sym]) ? px[sym] : p.mark; return { sym, shares: +p.shares.toFixed(4), entry: p.entry, price: m, value: p.shares * m, pnl: p.shares * (m - p.entry) }; }).sort((a, c) => Math.abs(c.value) - Math.abs(a.value)),
        pending: b.pending.map((o) => ({ sym: o.sym, weight: o.weight, openDay: o.openDay || null, why: o.why })), log: full ? b.trades : b.trades.slice(0, 12), curve: pts.slice(-260) };
    });
    const all = main ? [{ ...summarize(main), ...main.info, main: true }, ...traders] : traders;
    const sess = H.sessionAt(clock());
    return { at: now(), desk, session: sess ? sess.name : null, traders: all, fault: lastFault, counts: { traders: all.length, profitable: all.filter((t) => t.status === "profit").length, beating: all.filter((t) => t.lead > 0 && t.status !== "waiting").length, started: all.filter((t) => t.status !== "waiting").length } };
  }
  const fills = () => run((s) => Object.fromEntries(R.TRADERS.map((t) => [t.id, s.books[t.id].trades.map((x) => ({ t: x.t, sym: x.sym, side: x.side }))])));
  const held = () => run((s) => [...new Set(Object.values(s.books).flatMap((b) => Object.keys(b.positions)))]); // for live prices
  const watch = () => run((s) => [...new Set([...of("day").flatMap((t) => t.symbols), ...Object.values(s.books).flatMap((b) => [...Object.keys(b.positions), ...b.pending.map((o) => o.sym)])])]);
  const accounts = async () => { const s = await run((x) => structuredClone(x)), out = []; for (const d of R.DESKS) for (const t of (await view(d)).traders) { const b = s.books[t.id]; if (b) out.push(account(b, t, d, bench(s.spx0, s.since, b.equity).points)); } return out; };
  async function credit(divsOf, today, interest = () => 0) { // dividends (dividend-core.js), then a day's interest on cash
    const divs = await divsOf(await run((s) => [...new Set(Object.values(s.books).flatMap(DIV.symbolsOf))]));
    return update((s) => Object.values(s.books).map((b) => DIV.credit(b, { divs, since: s.since, today }).length | paid(b, today, interest)).some(Boolean));
  }
  return { tick, view, fills, held, watch, accounts, credit };
}

const paid = (b, day, interest) => { const was = b.interestDay; interest(b, day); return b.interestDay !== was; };
// what the after-tax and leverage table needs from one account
const account = (b, t, desk, points) => ({ id: t.id, name: t.name, desk, start: t.start, value: t.value, since: b.firstTrade || t.since, trades: b.trades, realized: b.won - b.lost, splits: b.splits, divs: b.divs, interestBy: b.interestBy, points, spxRet: t.spxRet });
// Performance as a card shows it: return, the S&P 500 over the same dates, and whether it is making money.
function summarize({ id, name, value: v, start, spx0, spx, trades, closed, wins, since }) {
  const ret = v / start - 1, spxRet = positive(spx0) && positive(spx) ? spx / spx0 - 1 : null, profit = v - start;
  return { id, name, value: +v.toFixed(2), start, profit: +profit.toFixed(2), ret, spxRet, lead: spxRet == null ? null : ret - spxRet, trades, closed, winRate: closed ? wins / closed : null, since,
    status: !trades ? "waiting" : profit >= 0.5 ? "profit" : profit <= -0.5 ? "loss" : "even" };
}

module.exports = { paid, account, plainBench, createDeskTraders, freshBook, value, trade, fillOpen, fillExt, stepDay, planBook, summarize, guard };
