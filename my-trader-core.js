// Market Desk — "My Trader": the owner's own $30,000 paper account, traded by hand and raced against the bots and the S&P 500.
// Pure rules (tested in tests/my-trader-core.test.js). Same fill model as the bots: a fresh quote stamped after the order,
// plus modeled spread/slippage per side. Long (BUY/SELL) and short (SHORT/COVER). No margin on longs; shorts must be backed by
// cash (the short's value is set aside twice: the sale proceeds plus your own money), so total shorts can't exceed the account.
// Shorts pay a modeled borrow fee daily and are bought back automatically if they lose half their entry price. Paper money only.
// Multi-asset (public/instruments-core.js): stocks, ETFs, futures, FX, crypto and options. Each instrument trades in its
// own session (crypto 24/7, futures/FX nearly round the clock), futures and options trade in whole contracts with their
// multiplier (ES: $50 per point, options: 100 shares), fill prices snap to the instrument's tick, and futures are fully
// cash-backed (no leverage) to keep this a plain paper account. Indexes can't be traded directly.
"use strict";
const INST = require("./public/instruments-core.js"), CC = require("./public/cost-core.js");
// What this order costs per side: from how much the stock trades and which session it is (q.liq, attached by the server).
const costOf = (q, dollars = 0) => (q && q.liq ? CC.rate({ ...q.liq, price: q.price, dollars }) : COST);
const START = 30_000, COST = 0.00075, MAX_QUOTE_AGE = 3 * 60_000, BORROW_YR = 0.03, SHORT_STOP = 0.5;
const SIDES = ["BUY", "SELL", "SHORT", "COVER"], OPENS = { BUY: "long", SHORT: "short" }, CLOSES = { SELL: "long", COVER: "short" };
const dirOf = (p) => (p && p.dir === "short" ? "short" : "long");
const SYM = /^[A-Z0-9^][A-Z0-9.\-=]{0,20}$/;
const instOf = (sym) => INST.normalize(sym);
const multOf = (p) => (p && p.mult > 0 ? p.mult : 1);
const whole = (inst) => inst.assetClass === "future" || inst.assetClass === "option";
// futures/option fill price snapped to the tick, rounded against the trader (a buy rounds up, a sell rounds down)
function tickFill(inst, px, pays) {
  const t = inst.tickSize; if (!(t > 0) || !whole(inst)) return px; // stocks/FX/crypto keep the modeled-cost price as before
  const n = (pays ? Math.ceil(px / t - 1e-9) : Math.floor(px / t + 1e-9)) * t;
  return +n.toFixed(10);
}
const isOpenFor = (open) => (typeof open === "function" ? open : () => !!open);
const r2 = (x) => Math.round(x * 100) / 100, r4 = (x) => Math.round(x * 1e4) / 1e4;

function fresh(now = Date.now()) {
  return { v: 1, start: START, cash: START, positions: {}, pending: [], trades: [], equity: [], intraday: [], spx0: null, firstTrade: null, created: now, seq: 0 };
}
function usable(q, now, after = 0) {
  const delay = Number.isFinite(q && q.delayMin) && q.delayMin > 0 ? q.delayMin * 60_000 : 0; // a delayed feed is still fresh for its delay
  return !!q && Number.isFinite(q.price) && q.price > 0 && Number.isFinite(q.marketTime) && q.marketTime > after && q.marketTime <= now && now - q.marketTime <= MAX_QUOTE_AGE + delay;
}
// order: {side: "BUY"|"SELL", sym, shares?, amount?, all?, note?}. Returns {ok, error} or {ok, order}.
function validate(st, o) {
  const side = String(o && o.side || "").toUpperCase(), sym = String(o && o.sym || "").trim().toUpperCase();
  if (!SIDES.includes(side)) return { ok: false, error: "Choose buy, sell, short or cover." };
  if (!SYM.test(sym)) return { ok: false, error: "That doesn't look like a ticker symbol." };
  const inst = instOf(sym);
  if (inst.assetClass === "index") return { ok: false, error: `${inst.displaySymbol} is an index, which can't be traded directly. Try its future (like ES=F) or an ETF (like SPY).` };
  const shares = o.shares == null || o.shares === "" ? null : +o.shares, amount = o.amount == null || o.amount === "" ? null : +o.amount, all = !!o.all, closing = !!CLOSES[side];
  if (!closing && (all || (shares == null) === (amount == null))) return { ok: false, error: "Enter either a number of shares or a dollar amount." };
  if (closing && !all && shares == null && amount == null) return { ok: false, error: "Enter shares, a dollar amount, or All." };
  if (shares != null && !(shares > 0 && shares <= 1e9)) return { ok: false, error: "The quantity must be more than zero." };
  if (shares != null && whole(inst) && !Number.isInteger(shares)) return { ok: false, error: `${inst.assetClass === "future" ? "Futures" : "Options"} trade in whole contracts.` };
  if (amount != null && !(amount >= 1 && amount <= 1e8)) return { ok: false, error: "The dollar amount must be at least $1." };
  const p = st.positions[sym], have = p ? dirOf(p) : null;
  if (closing) {
    const want = CLOSES[side], held = p && have === want ? p.shares : 0, queued = st.pending.some((x) => CLOSES[x.side] && x.sym === sym);
    if (!held) return { ok: false, error: want === "long" ? (have === "short" ? `You're short ${sym}. Use Cover to buy it back.` : `You don't own any ${sym}. To bet against it, choose Short.`) : `You aren't short ${sym}.` };
    if (queued) return { ok: false, error: `An order to close ${sym} is already waiting. Cancel it first.` };
    if (shares != null && shares > held + 1e-9) return { ok: false, error: `You only have ${r4(held)} shares of ${sym}.` };
  } else if (p && have !== OPENS[side]) return { ok: false, error: have === "long" ? `You own ${sym}. Sell it before shorting.` : `You're short ${sym}. Cover it before buying.` };
  // limit = "this price or better"; stop = "once it gets there". Both wait on the server until the market reaches them.
  const type = String(o.type || "market").toLowerCase(), trigger = type === "market" ? null : +o.trigger;
  if (!["market", "limit", "stop"].includes(type)) return { ok: false, error: "Choose a market, limit or stop order." };
  if (trigger != null && !(trigger > 0)) return { ok: false, error: `Enter the price for your ${type} order.` };
  const lv = (v) => (v == null || v === "" ? null : +v), stop = closing ? null : lv(o.stop), target = closing ? null : lv(o.target);
  if (stop != null && !(stop > 0)) return { ok: false, error: "The stop loss must be a positive price." };
  if (target != null && !(target > 0)) return { ok: false, error: "The take profit must be a positive price." };
  return { ok: true, order: { side, sym, shares, amount, all: closing && all, note: String(o.note || "").slice(0, 280), ...(trigger != null ? { type, trigger } : {}), ...(stop != null ? { stop } : {}), ...(target != null ? { target } : {}) } };
}
// cash set aside for open shorts: their current value twice (proceeds + the same again of your own money)
function shortReserve(st, px = {}) { let r = 0; for (const [s, p] of Object.entries(st.positions)) if (dirOf(p) === "short") r += 2 * p.shares * multOf(p) * (Number.isFinite(px[s]) && px[s] > 0 ? px[s] : p.cost); return r; }
function buyingPower(st, px = {}) { return r2(st.cash - shortReserve(st, px)); }
// Why an opening order couldn't really happen: too large for how much the stock trades, or no shares to borrow.
function unreal(ord, q) {
  if (!OPENS[ord.side] || !q || !q.liq || !(q.price > 0)) return null; const { adv, cls } = q.liq, sym = ord.sym, dollars = ord.amount || (ord.shares || 0) * q.price * INST.multiplierOf(instOf(sym));
  if (adv > 0 && dollars > adv) return `${sym} trades about $${Math.round(adv).toLocaleString("en-US")} on a normal day. This order is bigger than that, so it couldn't really fill near this price. Use a smaller size.`;
  if (ord.side === "SHORT" && cls === "stock" && q.liq.borrow) { const have = q.liq.borrow.shares || 0, want = ord.shares || dollars / q.price; // the real list of shares to borrow
    return !have ? `There are no shares of ${sym} to borrow right now, so it can't be shorted.` : want > have ? `Only ${have.toLocaleString("en-US")} shares of ${sym} can be borrowed right now.` : null; }
  return ord.side === "SHORT" && cls === "stock" && !CC.canShort(adv) ? `${sym} trades so little that a broker would rarely have shares to lend, so it can't be shorted here.` : null;
}
// ---- the exchanges' overnight rules (9 PM-4 AM ET, since Dec 6, 2026): limit orders only, and no trade more than 20% below the
// lower or above the higher of two reference prices, the official close and the last trade by 7:30 PM. q.liq.night = { low, high }.
function nightBand(close, late = null) {
  const refs = [close, late].filter((x) => Number.isFinite(x) && x > 0); if (!refs.length) return null;
  const lo = Math.min(...refs), hi = Math.max(...refs), min = close < 1 ? 1 : 3; return { low: Math.max(0, r4(lo - Math.max(lo * 0.2, min))), high: r4(hi + Math.max(hi * 0.2, min)) };
}
const nightOf = (q) => (q && q.liq && q.liq.night) || null, inBand = (n, p) => p >= n.low && p <= n.high;
const nightOk = (ord, q) => { const n = nightOf(q); return !n || (ord.type === "limit" && inBand(n, q.price)); };
// The most dollars an order can fill at once: a tenth of what really trades in a minute (q.liq.flow), else of a normal minute.
const PIECE = 0.1, PIECE_EVERY = 60_000, SLOW = { pre: 0.05, post: 0.05, night: 0.02 };
function roomFor(q) { const l = q && q.liq; if (!l || l.cls !== "stock") return Infinity; const min = l.flow > 0 ? l.flow : l.adv > 0 ? l.adv / 390 * (SLOW[l.session] || 1) : null; return min == null ? Infinity : Math.max(q.price, PIECE * min); }
// Fill what the market can take now. Returns { trade } or { error }, plus rest: the order still to fill (null when done).
function fillPart(st, ord, q, now, why = "") {
  const inst = instOf(ord.sym), m = INST.multiplierOf(inst), held = st.positions[ord.sym], size = ord.shares != null ? ord.shares : ord.all ? (held ? held.shares : 0) : null, want = size != null ? size * q.price * m : ord.amount, room = roomFor(q);
  if (whole(inst) || !(want > room * 1.0001)) { const t = fill(st, ord, q, now, why); return { trade: t, error: t.error, rest: null }; }
  const n = r4(room / (q.price * m)), t = fill(st, { ...ord, all: false, amount: null, shares: n, full: ord.full || want }, q, now, why); if (t.error) return { trade: t, error: t.error, rest: null };
  const rest = { ...ord, full: ord.full || want, partAt: now, filled: r4((ord.filled || 0) + n) }; if (ord.shares != null) { rest.shares = r4(ord.shares - n); if (!(rest.shares > 1e-4)) return { trade: t, rest: null }; } else if (ord.amount != null) { rest.amount = r2(ord.amount - t.last); if (!(rest.amount >= 1)) return { trade: t, rest: null }; }
  return { trade: t, rest };
}
const lastPiece = (x, amount) => Object.defineProperty(x, "last", { value: amount, enumerable: false, configurable: true, writable: true }); // never saved
// fill one order at quote q (already checked usable). Mutates st; returns the trade or {error}.
function fill(st, ord, q, now, why = "") {
  const { side, sym } = ord, pays = side === "BUY" || side === "COVER", inst = instOf(sym), mult = INST.multiplierOf(inst), held0 = st.positions[sym];
  const dollars = ord.full || ord.amount || (ord.all ? (held0 ? held0.shares : 0) : ord.shares || 0) * q.price * mult, rate = costOf(q, dollars);
  const no = ord.filled ? null : unreal(ord, q); if (no) return { error: no };
  const px = tickFill(inst, q.price * (pays ? 1 + rate : 1 - rate), pays), unit = px * mult; // cash per share / unit / contract
  const rec = (t) => {
    const same = ord.id && ord.filled ? st.trades.slice(0, 60).find((x) => x.order === ord.id && now - x.t < 12 * 3600e3) : null; // the next piece of an order: one trade at the average price
    if (same) { const n = same.shares + t.shares; same.price = +((same.price * same.shares + px * t.shares) / n).toFixed(4); same.quote = q.price; same.shares = r4(n); for (const k of ["amount", "cost", "pnl"]) if (t[k] != null) same[k] = r2((same[k] || 0) + t[k]); if (t.pnlPct != null && same.pnl != null) same.pnlPct = r4(same.pnl / Math.max(0.01, side === "SELL" ? same.amount - same.pnl : same.amount + same.pnl)); same.parts = (same.parts || 1) + 1; return lastPiece(same, t.amount); }
    const x = { id: ++st.seq, t: now, side, sym, price: +px.toFixed(Math.max(2, INST.decimals(inst, px))), quote: q.price, quoteAt: q.marketTime, note: ord.note || "", placedAt: ord.at || now,
    ...(mult !== 1 ? { mult } : {}), ...(q.delayMin > 0 ? { quoteDelayMin: q.delayMin } : {}), ...(why ? { auto: why } : {}), ...(ord.id ? { order: ord.id } : {}), ...t }; st.trades.unshift(x); if (!st.firstTrade) st.firstTrade = now; return lastPiece(x, t.amount); };
  const size = (n) => (whole(inst) ? Math.floor(n + 1e-9) : r4(n));
  if (OPENS[side]) {
    const shares = size(ord.shares != null ? ord.shares : ord.amount / unit), amt = shares * unit;
    if (!(shares > 0)) return { error: whole(inst) ? `Order too small: one contract is about $${r2(unit).toLocaleString("en-US")}.` : "Order too small." };
    const bp = buyingPower(st, { [sym]: q.price }), need = amt; // a buy spends amt; a short adds amt of proceeds but sets aside 2× amt, so either way it uses amt of free cash
    if (need > bp + 0.005) return { error: side === "BUY" ? `Not enough cash: this costs $${r2(amt).toLocaleString("en-US")} and you have $${Math.max(0, bp).toLocaleString("en-US")} free.` : `Not enough free cash to back this short: it needs $${r2(amt).toLocaleString("en-US")} and you have $${Math.max(0, bp).toLocaleString("en-US")} free.` };
    const p = st.positions[sym] || { shares: 0, cost: 0, at: now, dir: OPENS[side], ...(mult !== 1 ? { mult } : {}) };
    p.cost = (p.cost * p.shares + px * shares) / (p.shares + shares); p.shares = r4(p.shares + shares); st.positions[sym] = p; if (side === "SHORT" && q.liq && q.liq.cls === "stock") p.borrowYr = q.liq.borrow && q.liq.borrow.fee != null ? q.liq.borrow.fee : CC.borrowYr(q.liq.adv);
    st.cash = r2(st.cash + (side === "BUY" ? -amt : amt));
    return rec({ shares, amount: r2(amt), cost: r2(shares * mult * q.price * rate) });
  }
  const p = st.positions[sym]; if (!p || dirOf(p) !== CLOSES[side]) return { error: `You no longer have a ${CLOSES[side]} position in ${sym}.` };
  const m = multOf(p), shares = Math.min(p.shares, ord.all ? p.shares : size(ord.shares != null ? ord.shares : ord.amount / (px * m)));
  if (!(shares > 0)) return { error: "Order too small." };
  const amt = shares * px * m, pnl = (side === "SELL" ? px - p.cost : p.cost - px) * shares * m;
  p.shares = r4(p.shares - shares); if (p.shares < 1e-4) delete st.positions[sym];
  st.cash = r2(st.cash + (side === "SELL" ? amt : -amt));
  return rec({ shares, amount: r2(amt), cost: r2(shares * m * q.price * rate), pnl: r2(pnl), pnlPct: r4(side === "SELL" ? px / p.cost - 1 : 1 - px / p.cost) });
}
// The stop / target typed on the ticket must sit on the right side of the price the order is expected to fill at.
function badBrackets(ord, ref) {
  if (!(ref > 0) || !OPENS[ord.side]) return null; const long = OPENS[ord.side] === "long";
  if (ord.stop != null && (long ? ord.stop >= ref : ord.stop <= ref)) return `The stop loss must be ${long ? "below" : "above"} the price you ${long ? "buy" : "short"} at (about ${r4(ref)}).`;
  if (ord.target != null && (long ? ord.target <= ref : ord.target >= ref)) return `The take profit must be ${long ? "above" : "below"} the price you ${long ? "buy" : "short"} at (about ${r4(ref)}).`;
  return null;
}
// Has the market reached a waiting order? A limit also has to fill at its price or better after the modeled costs.
function reached(ord, q) {
  if (ord.trigger == null) return true; const pays = ord.side === "BUY" || ord.side === "COVER";
  if (ord.type === "stop") return pays ? q.price >= ord.trigger : q.price <= ord.trigger;
  const c = costOf(q), px = tickFill(instOf(ord.sym), q.price * (pays ? 1 + c : 1 - c), pays); return pays ? px <= ord.trigger + 1e-9 : px >= ord.trigger - 1e-9;
}
// a filled opening order puts its stop and target on the position in the same step
function attach(st, ord) { const p = st.positions[ord.sym]; if (!p || !OPENS[ord.side]) return; if (ord.stop != null) p.stop = ord.stop; if (ord.target != null) p.target = ord.target; }
// place: fills now when the market is open and the quote is fresh; otherwise waits for the first fresh quote after the order.
function place(st, raw, { now = Date.now(), open = false, quote = null, within = Infinity } = {}) { // within: how old a price may be for an immediate fill
  const v = validate(st, raw); if (!v.ok) return v;
  const ord = { ...v.order, id: "o" + (++st.seq), at: now }, isOpen = isOpenFor(open)(ord.sym);
  const bad = unreal(ord, quote) || badBrackets(ord, ord.trigger ?? (quote && quote.price)); if (bad) return { ok: false, error: bad };
  const night = nightOf(quote); if (night && ord.type === "limit" && !inBand(night, ord.trigger)) return { ok: false, error: `Overnight, ${ord.sym} can only trade between ${night.low} and ${night.high} (20% around the last prices). Choose a limit price inside that range.` };
  if (night && ord.type !== "limit") { st.pending.push(ord); return { ok: true, filled: false, order: ord, why: `Overnight trading takes limit orders only, so this waits until pre-market opens at 4 AM ET${ord.trigger != null ? " and the price is reached" : ""}. To trade now, cancel it and set a limit price.` }; }
  const old = isOpen && ord.trigger == null && usable(quote, now) && now - quote.marketTime > within;
  if (isOpen && !old && usable(quote, now) && nightOk(ord, quote) && reached(ord, quote)) { const f = fillPart(st, ord, quote, now), t = f.trade; if (f.error) return { ok: false, error: f.error }; attach(st, ord); if (f.rest) st.pending.push(f.rest); return { ok: true, filled: true, trade: t, ...(f.rest ? { rest: f.rest, why: `Filled ${t.shares} so far. The rest fills a piece at a time, because the order is large for how much ${ord.sym} trades.` } : {}) }; }
  st.pending.push(ord); return { ok: true, filled: false, order: ord, why: ord.trigger != null ? `Waiting for ${ord.sym} to reach ${ord.trigger}. The server watches it even with this page closed.` : old ? "It fills at the next trade, usually within seconds." : isOpen ? "No fresh price right now; it fills at the next fresh quote." : "The market is closed; it fills at the first fresh price after the next open." };
}
// called every minute: fill waiting orders with quotes stamped after they were placed, each in its own market's session.
// open: true/false for every symbol, or a function sym → whether that instrument's market is open now.
function work(st, quotes, { now = Date.now(), open = false } = {}) {
  const isOpen = isOpenFor(open);
  const done = [], keep = [];
  // safety: buy back any short that has lost half its entry price
  for (const [sym, p] of Object.entries(st.positions)) {
    const q = quotes[sym];
    if (dirOf(p) === "short" && isOpen(sym) && usable(q, now) && q.price >= p.cost * (1 + SHORT_STOP) && !st.pending.some((o) => o.sym === sym && o.side === "COVER")) {
      const t = fill(st, { side: "COVER", sym, all: true, note: "" }, q, now, `Automatic buy-back: the short lost ${Math.round(SHORT_STOP * 100)}% of its entry price`);
      done.push({ order: { side: "COVER", sym, auto: true }, result: t });
    }
  }
  // stop loss / take profit: a fresh quote at or through the level closes the whole position through the same fill
  // (fresh quote + modeled costs). A gap through the level fills at the quote, never at the level (no made-up price).
  for (const [sym, p] of Object.entries(st.positions)) {
    if (p.stop == null && p.target == null && !p.exit) continue;
    const q = quotes[sym]; if (!isOpen(sym) || !usable(q, now)) continue;
    const long = dirOf(p) === "long", side = long ? "SELL" : "COVER";
    if (st.pending.some((o) => o.sym === sym && o.side === side)) continue;
    const night = nightOf(q); if (night && !inBand(night, q.price)) continue;
    if (p.exit) { if (now - p.exit.partAt < PIECE_EVERY || (night && !p.exit.limit)) continue; const f = fillPart(st, p.exit, q, now, p.exit.why); if (st.positions[sym]) st.positions[sym].exit = f.rest ? { ...f.rest, why: p.exit.why, limit: p.exit.limit } : undefined; done.push({ order: { side, sym, auto: true }, result: f.trade }); continue; } // a stop or target that has started keeps going
    const hitStop = p.stop != null && (long ? q.price <= p.stop : q.price >= p.stop), hitTp = p.target != null && (long ? q.price >= p.target : q.price <= p.target);
    if ((!hitStop && !hitTp) || (night && hitStop)) continue; // a stop becomes a market order, which overnight trading doesn't take: it acts at 4 AM
    const say = hitStop ? `Stop loss: price ${q.price} reached the stop at ${p.stop}` : `Take profit: price ${q.price} reached the target at ${p.target}`, f = fillPart(st, { id: "x" + (++st.seq), side, sym, all: true, note: "" }, q, now, say), t = f.trade;
    if (f.rest && st.positions[sym]) st.positions[sym].exit = { ...f.rest, why: say, limit: !hitStop };
    done.push({ order: { side, sym, auto: true, bracket: hitStop ? "stop" : "target" }, result: t });
  }
  for (const o of st.pending) {
    const q = quotes[o.sym];
    if (!isOpen(o.sym) || !usable(q, now, o.at) || !nightOk(o, q) || !reached(o, q) || (o.partAt && now - o.partAt < PIECE_EVERY)) { keep.push(o); continue; }
    const f = fillPart(st, o, q, now), t = f.trade; if (f.rest) keep.push(f.rest);
    if (!t.error) attach(st, o);
    if (t.error) st.trades.unshift({ id: ++st.seq, t: now, side: "REJECTED", sym: o.sym, note: t.error, placedAt: o.at });
    done.push({ order: o, result: t });
  }
  st.pending = keep; return done;
}
// borrow fee on open shorts, charged once per New York day from the short's current value
function borrow(st, { day, px = {} }) {
  if (st.borrowDay === day) return 0; const prev = st.borrowDay; st.borrowDay = day; if (!prev) return 0;
  let fee = 0; for (const [s, p] of Object.entries(st.positions)) if (dirOf(p) === "short") fee += p.shares * multOf(p) * (Number.isFinite(px[s]) && px[s] > 0 ? px[s] : p.cost) * (p.borrowYr ?? BORROW_YR) / 360;
  fee = r2(fee); if (fee > 0) { st.cash = r2(st.cash - fee); st.borrowPaid = r2((st.borrowPaid || 0) + fee); } return fee;
}
// Set or clear a position's stop loss and take profit (prices). For a long the stop sits below the current price and the
// target above it; for a short, the reverse. Empty / null clears a level. ref = the latest price (the cost if none).
function setBrackets(st, sym, { stop = null, target = null } = {}, ref = null) {
  sym = String(sym || "").trim().toUpperCase(); const p = st.positions[sym];
  if (!p) return { ok: false, error: `No open position in ${sym || "that symbol"}.` };
  const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v)), s = num(stop), t = num(target);
  if (s != null && !(s > 0)) return { ok: false, error: "The stop loss must be a positive price." };
  if (t != null && !(t > 0)) return { ok: false, error: "The take profit must be a positive price." };
  const long = dirOf(p) === "long", px = Number.isFinite(ref) && ref > 0 ? ref : p.cost;
  if (s != null && (long ? s >= px : s <= px)) return { ok: false, error: `For a ${long ? "long" : "short"} the stop loss must be ${long ? "below" : "above"} the current price (${px}).` };
  if (t != null && (long ? t <= px : t >= px)) return { ok: false, error: `For a ${long ? "long" : "short"} the take profit must be ${long ? "above" : "below"} the current price (${px}).` };
  p.stop = s; p.target = t; return { ok: true, sym, stop: s, target: t };
}
// ---- currencies: the account is in US dollars. A quote in another currency is converted at the live rate before any
// fill or valuation (pence and other minor units first become their major currency). No rate → no usable price.
const MINOR = { GBp: ["GBP", 100], GBX: ["GBP", 100], ZAc: ["ZAR", 100], ZAC: ["ZAR", 100], ILA: ["ILS", 100] };
function quoteCcy(cur) {
  if (!cur || cur === "USD") return null;
  const m = MINOR[cur]; return m ? { ccy: m[0], div: m[1] } : { ccy: String(cur).toUpperCase(), div: 1 };
}
// usdPer: US dollars per one unit of the quote's major currency (e.g. 0.0062 for JPY)
function toUsd(q, usdPer) {
  const c = q && quoteCcy(q.currency); if (!c) return q;
  if (!(usdPer > 0)) return { ...q, price: null, fxMissing: c.ccy };
  const f = usdPer / c.div, cv = (v) => (Number.isFinite(v) ? v * f : v);
  return { ...q, price: cv(q.price), dayHigh: cv(q.dayHigh), dayLow: cv(q.dayLow), prevClose: cv(q.prevClose), open: cv(q.open), localPrice: q.price, localCurrency: q.currency, fx: f, priceCurrency: "USD" };
}
// a forex pair is valued correctly in this cash account only when it is quoted in US dollars (EURUSD, JPYUSD, …)
const fxTradable = (inst, q) => !(inst && inst.assetClass === "forex" && q && q.currency && q.currency !== "USD");
function cancel(st, id) { const n = st.pending.length; st.pending = st.pending.filter((o) => o.id !== id); return n !== st.pending.length; }
// account value from the latest prices (a mark, not a fill); positions without a price are valued at cost and flagged.
function value(st, px) {
  let v = st.cash; const missing = [];
  for (const [s, p] of Object.entries(st.positions)) { const x = px[s], sign = dirOf(p) === "short" ? -1 : 1, m = multOf(p); if (Number.isFinite(x) && x > 0) v += sign * p.shares * m * x; else { v += sign * p.shares * m * p.cost; missing.push(s); } }
  return { value: r2(v), missing };
}
// one equity point per New York day (today's is overwritten until the day ends), and intraday points every few minutes.
function mark(st, { day, value: v, spx, now = Date.now(), intradayEvery = 5 * 60_000 }) {
  if (!(st.firstTrade || st.race) || !(v > 0)) return;
  if (st.spx0 == null && spx > 0 && st.firstTrade) st.spx0 = spx;
  const last = st.equity[st.equity.length - 1];
  if (last && last.d === day) Object.assign(last, { v, spx: spx || last.spx }); else st.equity.push({ d: day, v, spx: spx || null });
  if (st.equity.length > 3000) st.equity.shift();
  const li = st.intraday[st.intraday.length - 1];
  if (li && new Date(li.t).toDateString() !== new Date(now).toDateString()) st.intraday = [];
  if (!li || now - li.t >= intradayEvery) st.intraday.push({ t: now, v, spx: spx || null });
  if (st.intraday.length > 400) st.intraday.shift();
}
// Shared S&P race (the bots restarted together, see server.js raceStart): the account is NOT reset — trades, cash and
// positions stay — but its race numbers run from its real value at the race start (base) against the same S&P baseline
// (spx0) as the bots. Base: the $30,000 start if it had not traded by then (exact); otherwise its own recorded intraday
// mark within 10 minutes of the start; otherwise its live mark now (baseAt says when). Never estimated.
function joinRace(st, race, { value: v, day, now = Date.now() } = {}) {
  if (!race || !(race.spx0 > 0) || !(race.at > 0) || !day) return false;
  if (st.race && st.race.id === race.id) return false;
  let base = null, baseAt = null;
  if (!st.firstTrade || st.firstTrade > race.at) { base = st.start; baseAt = race.at; }
  else {
    const near = (st.intraday || []).filter((p) => p && p.v > 0 && Math.abs(p.t - race.at) <= 10 * 60_000).sort((a, b) => Math.abs(a.t - race.at) - Math.abs(b.t - race.at))[0];
    if (near) { base = near.v; baseAt = near.t; } else if (v > 0) { base = v; baseAt = now; }
  }
  if (!(base > 0)) return false;
  st.race = { id: race.id || null, at: race.at, day, spx0: race.spx0, base: r2(base), baseAt };
  return true;
}
// What the S&P comparison uses: the race window when the account joined one, else its own lifetime from the first trade.
function raceView(st) {
  if (!st.race) return { startValue: st.start, spx0: st.spx0, since: st.firstTrade, equity: st.equity, race: false };
  return { startValue: st.race.base, spx0: st.race.spx0, since: st.race.at, equity: st.equity.filter((p) => p.d >= st.race.day), race: true };
}
function stats(st) {
  const closed = st.trades.filter((t) => (t.side === "SELL" || t.side === "COVER") && Number.isFinite(t.pnl)), w = closed.filter((t) => t.pnl > 0);
  const gw = w.reduce((a, t) => a + t.pnl, 0), gl = -closed.filter((t) => t.pnl <= 0).reduce((a, t) => a + t.pnl, 0);
  return { closed: closed.length, wins: w.length, winRate: closed.length ? w.length / closed.length : null, realized: r2(gw - gl), profitFactor: gl > 0 ? r2(gw / gl) : null,
    costs: r2(st.trades.reduce((a, t) => a + (t.cost || 0), 0)), borrow: r2(st.borrowPaid || 0), dividends: r2(st.divTotal || 0), interest: r2(st.interestTotal || 0), fills: st.trades.filter((t) => SIDES.includes(t.side)).length };
}
// Is anything waiting on the price it has right now? Lets the server look the moment a trade prints instead of once a minute.
function due(st, priceOf, isDollar = () => true, timeOf = () => Infinity) {
  for (const [sym, p] of Object.entries(st.positions)) { if ((p.stop == null && p.target == null) || !isDollar(sym)) continue; const x = priceOf(sym); if (!(x > 0)) continue; const long = dirOf(p) === "long";
    if ((p.stop != null && (long ? x <= p.stop : x >= p.stop)) || (p.target != null && (long ? x >= p.target : x <= p.target))) return sym; }
  for (const o of st.pending) { const x = isDollar(o.sym) ? priceOf(o.sym) : null; if (x > 0 && timeOf(o.sym) > (o.at || 0) && reached(o, { price: x })) return o.sym; }
  return null;
}
// Where a trader's results come from, in R (1R = what the stop risked). Trades without a stop have no R.
function practice(st) {
  const c = st.trades.filter((t) => CLOSES[t.side] && Number.isFinite(t.pnl)), w = c.filter((t) => t.pnl > 0), l = c.filter((t) => t.pnl <= 0), avg = (a) => (a.length ? r2(a.reduce((x, t) => x + t.pnl, 0) / a.length) : null);
  return { closed: c.length, avgWin: avg(w), avgLoss: avg(l), perTrade: avg(c), best: c.length ? r2(Math.max(...c.map((t) => t.pnl))) : null, worst: c.length ? r2(Math.min(...c.map((t) => t.pnl))) : null,
    stops: c.filter((t) => /^Stop loss/.test(t.auto || "")).length, targets: c.filter((t) => /^Take profit/.test(t.auto || "")).length, byHand: c.filter((t) => !t.auto).length };
}
module.exports = { nightBand, due, practice, reached, quoteCcy, toUsd, fxTradable, setBrackets, tickFill, multOf, START, COST, MAX_QUOTE_AGE, BORROW_YR, SHORT_STOP, SIDES, fresh, usable, validate, place, work, cancel, value, mark, joinRace, raceView, stats, borrow, buyingPower, shortReserve };
