"use strict";

const G = require("./global-paper-core.js");
const MYT = require("./my-trader-core.js");
const BOTS = ["swing", "day", "quant"], SYMBOLS = Object.keys(G.MARKETS);
const REVIEW_ASSET = { zone: "America/New_York" };

function freshBook(now) {
  return { ...MYT.fresh(now), start: G.START, cash: G.START, orders: {}, consumed: {}, sessions: {}, events: [] };
}

function createGlobalPaper({ store, quotes, history, usdQuote, blocked, clock = Date.now }) {
  let state, source, write = Promise.resolve(), working = false, reviewing = false;
  const marks = {}, progress = {};

  function ready() {
    if (!source) source = Promise.resolve().then(() => store.get("book")).then((saved) => {
      state = saved?.v === 1 ? saved : { v: 1, reviewedAt: 0, books: Object.fromEntries(BOTS.map((bot) => [bot, freshBook(clock())])) };
    }).catch((error) => { source = null; throw error; });
    return source;
  }

  function transaction(apply) {
    const task = write.then(async () => {
      await ready();
      const next = structuredClone(state);
      if (!apply(next)) return;
      try { await store.set("book", next); }
      catch (error) { source = null; state = null; throw error; }
      state = next;
    });
    write = task.catch(() => {});
    return task;
  }

  const reviewState = (at = clock()) => G.marketReview(at, state?.reviewedAt);
  const allowsOrders = (at = clock()) => reviewState(at).allowsOrders;

  async function review() {
    await ready();
    if (reviewing || !reviewState().needsReview) return;
    reviewing = true;
    try {
      const periods = await history("SPY", false);
      const now = clock(), bars = G.completedBars(periods, REVIEW_ASSET, now);
      const close = bars.at(-1), previous = bars.at(-2);
      if (!close || !previous || now - close.time * 1000 > 4 * 24 * 60 * G.MINUTE) return;
      const change = (close.close / previous.close - 1) * 100;
      await transaction((next) => {
        if (!G.marketReview(now, next.reviewedAt).needsReview) return false;
        next.reviewedAt = now;
        next.reviewWhy = `Reviewed SPY's most recent completed session (${change >= 0 ? "+" : ""}${change.toFixed(2)}%) and cleared pre-review global orders. Each strategy checks its own market data before placing an order.`;
        for (const bot of BOTS) {
          for (const [sym, order] of Object.entries(next.books[bot].orders)) {
            if (order.bar && next.books[bot].consumed[sym] === order.bar) delete next.books[bot].consumed[sym];
            delete next.books[bot].orders[sym];
          }
          note(next.books[bot], now, "idle", "Daily market review completed", next.reviewWhy);
        }
        return true;
      });
    } finally { reviewing = false; }
  }

  function note(book, t, phase, title, why, sym) {
    book.events = [{ id: `global:${t}:${sym || "review"}:${title}`, t, phase, title, why, ...(sym ? { sym } : {}) }, ...book.events].slice(0, 24);
  }

  function applyOrders(bot, book, market, now) {
    let changed = false;
    for (const [sym, order] of Object.entries(book.orders)) {
      const q = market[sym];
      if (now >= order.until || (order.side === "BUY" && blocked(bot, sym))) {
        delete book.orders[sym]; changed = true;
        note(book, now, "blocked", `${G.MARKETS[sym].label} order expired or blocked`, "The order lost its strategy window or permission before a usable fill.", sym);
        continue;
      }
      if (!q || !G.eligibleQuote(G.MARKETS[sym], q, now, order.t)) continue;
      const oldPosition = book.positions[sym];
      const oldChartEntry = oldPosition?.chartEntry, oldShares = oldPosition?.shares || 0;
      const result = MYT.place(book, { ...order, note: order.why }, { now, open: true, quote: q });
      delete book.orders[sym]; changed = true;
      if (!result.ok || !result.filled) {
        if (result.order) MYT.cancel(book, result.order.id);
        note(book, now, "blocked", "Paper order skipped", result.error || "The quote was no longer usable.", sym);
        continue;
      }
      const trade = result.trade;
      trade.id = `global:${bot}:${trade.id}`;
      trade.why = order.why;
      trade.market = G.MARKETS[sym].label;
      const ratio = q.localPrice > 0 ? q.localPrice / q.price : 1;
      trade.chartPrice = trade.price * ratio;
      if (order.side === "BUY") {
        const p = book.positions[sym];
        p.why = order.why;
        if (!oldShares) p.chartEntry = trade.chartPrice;
        else if (Number.isFinite(oldChartEntry)) p.chartEntry = (oldChartEntry * oldShares + trade.chartPrice * trade.shares) / (oldShares + trade.shares);
        if (order.risk) { p.stop = p.cost * (1 - order.risk); p.target = p.cost * (1 + 2 * order.risk); p.expires = order.expires; }
        if (order.dayKey) book.sessions[sym] = order.dayKey;
      }
      book.trades.length = Math.min(book.trades.length, 150);
    }
    return changed;
  }

  function queueSignals(bot, book, market, bars, now) {
    let changed = false;
    const equity = MYT.value(book, Object.fromEntries(Object.entries(marks).map(([sym, q]) => [sym, q.price]))).value;
    for (const [sym, q] of Object.entries(market)) {
      if (book.orders[sym] || !G.eligibleQuote(G.MARKETS[sym], q, now)) continue;
      const asset = G.MARKETS[sym], p = book.positions[sym], candles = bars[sym]?.[bot === "day" ? "minute" : "daily"] || [];
      const signal = bot === "day" ? G.daySignal(asset, candles, p, q.price, now, q) : bot === "swing"
        ? G.swingSignal(asset, candles, p, q.price, now) : G.quantSignal(asset, candles, p, q.price, equity);
      if (!signal || (signal.bar && signal.bar <= (book.consumed[sym] || 0)) ||
          (signal.dayKey && signal.dayKey === book.sessions[sym]) || (signal.side === "BUY" && (blocked(bot, sym) || G.usHours(now)))) continue;
      const buy = signal.side === "BUY", requested = signal.amount ?? (signal.weight ?? 0) * equity;
      const amount = buy ? Math.min(requested, Math.max(0, book.cash - 1)) : requested;
      if (!signal.all && amount < 20) continue;
      book.orders[sym] = { ...signal, ...(signal.all ? {} : { amount }), sym, t: now,
        until: Math.min(now + 12 * G.MINUTE, buy && signal.expires ? signal.expires : Infinity, asset.type === "equity" ? q.periods.regular.end : Infinity) };
      if (signal.bar) book.consumed[sym] = signal.bar;
      changed = true;
      note(book, now, "queued", `${asset.label} paper ${signal.side.toLowerCase()} queued`, signal.why, sym);
    }
    return changed;
  }

  async function tick(only) {
    if (working) return false;
    working = true;
    const selected = only ? [only] : BOTS;
    try {
      await ready();
      if (reviewState().needsReview) await review().catch(() => {});
      if (!allowsOrders()) return false;
      const raw = await quotes(SYMBOLS);
      const market = {}, bars = {};
      await Promise.all(SYMBOLS.map(async (sym) => {
        const asset = G.MARKETS[sym], q = raw[sym], now = clock();
        if (!G.eligibleQuote(asset, q, now)) return;
        const usd = await usdQuote(sym, q, asset).catch(() => null);
        if (!usd || !G.eligibleQuote(asset, usd, clock())) return;
        market[sym] = usd; marks[sym] = usd; bars[sym] = {};
        const wants = selected.includes("day") ? ["minute"] : [];
        if (selected.some((bot) => bot !== "day")) wants.push("daily");
        await Promise.all(wants.map(async (frame) => {
          const intraday = frame === "minute";
          const data = await history(sym, intraday).catch(() => []);
          const completed = G.completedBars(data, asset, clock(), intraday);
          const recent = completed.at(-1);
          const maxAge = (asset.type === "crypto" ? 2 : 4) * 24 * 60 * G.MINUTE;
          if (intraday || recent && clock() - recent.time * 1000 <= maxAge) bars[sym][frame] = completed;
        }));
      }));
      const counts = Object.keys(market).length;
      await transaction((next) => {
        const now = clock();
        if (!G.marketReview(now, next.reviewedAt).allowsOrders) return false;
        let changed = false;
        for (const bot of selected) {
          const book = next.books[bot];
          // US session: a buy queued before 9:30 AM ET doesn't fill into the US session
          if (G.usHours(now)) for (const [sym, o] of Object.entries(book.orders)) if (o.side === "BUY") { delete book.orders[sym]; changed = true; note(book, now, "cancelled", "Global buy cancelled: 9:30 AM–4:00 PM ET is US-market time", "", sym); }
          const filled = applyOrders(bot, book, market, now);
          const queued = queueSignals(bot, book, market, bars, now);
          changed = changed || filled || queued;
          progress[bot] = { at: now, phase: counts ? "idle" : "waiting", title: counts ? "Global market check complete" : "Waiting for usable global quotes",
            why: counts ? `Checked ${counts} eligible symbols across open markets. New orders need a strategy signal and a fresh quote after the signal.` : "Global orders require an open instrument session and a fresh, undelayed quote. Foreign stocks also require a usable currency conversion." };
        }
        return changed;
      });
      return true;
    } finally { working = false; }
  }

  async function view(bot) {
    await ready();
    const book = state.books[bot], { day, active, needsReview } = reviewState(), at = clock();
    const activity = active || needsReview ? { at, phase: "waiting", title: active ? "9:00–9:30 AM ET market review" : "Waiting for today's market review",
      why: active ? state.reviewWhy && !needsReview ? state.reviewWhy : "Reviewing the latest completed U.S. market session. Automated paper orders resume after the review window." : "The bots are waiting for usable data to complete today's review before placing paper orders." } : progress[bot] || null;
    const positions = Object.entries(book.positions).map(([sym, p]) => ({ sym, dir: "long", shares: p.shares, entry: p.cost, chartEntry: p.chartEntry ?? null, price: marks[sym]?.price ?? null,
      pnl: marks[sym] ? (marks[sym].price - p.cost) * p.shares : null, market: G.MARKETS[sym].label, at: p.at }));
    const value = MYT.value(book, Object.fromEntries(Object.entries(marks).map(([sym, q]) => [sym, q.price]))).value;
    const watchlist = Object.entries(G.MARKETS).map(([sym, asset]) => {
      const q = marks[sym];
      return { sym, market: asset.label, price: q?.localPrice ?? q?.price ?? null, at: q?.marketTime ?? null, active: G.eligibleQuote(asset, q, at) };
    });
    return { cash: book.cash, value, start: book.start, day, reviewing: active || needsReview, activity, rules: G.RULES[bot], positions,
      trades: book.trades.slice(0, 30), pending: Object.values(book.orders), events: book.events, watchlist };
  }

  return { allowsOrders, reviewState, review, tick, view };
}

module.exports = { createGlobalPaper };
