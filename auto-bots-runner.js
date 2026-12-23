// Books and schedule for the news trader and the three portfolio bots (rules in auto-bots-core.js). Paper money, one
// account each, stored in one document. Every fill is a real trade price printed AFTER the decision, plus modeled costs;
// if none arrives the order waits or lapses. Nothing here can reach a real brokerage account.
//   every 5 s   fills, news exits     every 20 s  headlines     every minute  portfolio split
//   every 30 min in every session, plus finished closes at 4:25 PM: the S&P 500 scan. 8-9 PM, while trading pauses: the day's review.
"use strict";
const C = require("./auto-bots-core.js"), H = require("./desk-traders-hours.js");
const BS = require("./bot-size-core.js"), DIV = require("./dividend-core.js");
const { freshBook, value, trade, summarize, guard, plainBench, paid, account } = require("./desk-traders-runner.js");

const positive = (x) => Number.isFinite(x) && x > 0;
const KEEP_NEWS = 200, NEWS_EVERY = 20_000, PLAN_EVERY = 60_000, RESCAN = 30 * 60_000, LAPSE = 5 * 60_000, STALE_ORDER = 10 * 60_000, BAN = 24 * 3600_000, DAY_STOP = 0.03, DAYS = 800, PORT_LIMIT = 0.01, END = 1200;
const book0 = (now) => ({ ...freshBook(), start: C.START, spx0: null, since: now, link: null, mine: [], target: null });
const fresh = (now) => ({ v: 1, books: Object.fromEntries(C.BOTS.map((b) => [b.id, book0(now)])), paused: {}, bans: {}, review: null });
const weightsOf = (b) => { const t = value(b); return t > 0 ? Object.fromEntries(Object.entries(b.positions).map(([s, p]) => [s, p.shares * p.mark / t])) : {}; };

// deps: store; clock() → { day, min, trading, close }; prevSession(day); news() → [{ id, title, link, source, time, tag }];
// rows() → S&P 500 [symbol, name, sector]; print(sym) → { price, at } newest real trade; quotes(syms) → { SYM: { price, prev } };
// closes(syms, day) → { SYM: [closes through day] }; liveAll() → { SYM: price } for the whole index
function createAutoBots({ store, clock, prevSession, news, rows, print, quotes, closes, liveAll = async () => ({}), sizing = false, now = Date.now, bench = plainBench, splits = () => false }) {
  let state = null, serial = Promise.resolve(), busy = false, fault = null, index = null, indexN = 0;
  const feed = [], seen = new Map(), flow = [], at = { news: 0, plan: 0, scan: 0, scanFail: 0 };
  let scan = { day: null, closes: null, ranking: null, at: null }, newsState = { at: null, error: null, read: 0, matched: 0 };
  const run = (fn) => { const next = serial.then(async () => {
    if (!state) { state = (await store.get("books")) || fresh(now()); state.bans ||= {}; state.paused ||= {}; for (const b of C.BOTS) state.books[b.id] ||= book0(now()); }
    return fn(state); }); serial = next.catch(() => {}); return next; };
  // Work on a copy and swap it in only once saved, so a failed write never leaves a trade half recorded.
  const update = (fn) => run(async (s) => { const copy = structuredClone(s), cut = Object.values(copy.books).map(splits).some(Boolean); if (!fn(copy) && !cut) { state = copy; return false; } await store.set("books", copy); state = copy; return true; });
  const pass = (from, to, what) => { flow.unshift({ t: now(), from, to, what: String(what).slice(0, 160) }); flow.length = Math.min(flow.length, 80); };
  const names = () => { const r = rows(); if (!index || indexN !== r.length) { index = C.companyIndex(r); indexN = r.length; } return index; };
  const sectors = () => Object.fromEntries(names().list.map((x) => [x.sym, x.sector]));
  const sizeOf = (b) => { const m = bench(b.spx0, b.since, b.equity); return BS.ofBook({ ...b, equity: m.points }, b.start, m.spx0); };
  const session = (t) => H.sessionAt(t);
  const pfs = C.BOTS.filter((b) => b.desk === "portfolio");

  async function begin() {
    if (await run((s) => Object.values(s.books).every((b) => b.spx0))) return;
    const q = (await quotes(["^GSPC"]))["^GSPC"]; if (!q || !positive(q.price)) return;
    await update((s) => { let c = false; for (const b of Object.values(s.books)) if (!b.spx0) { b.spx0 = q.price; b.since = now(); c = true; } return c; });
  }

  // ---- fills. One newest real trade per symbol; it has to be later than the decision.
  async function fillTick(t, sess) {
    const syms = await run((s) => [...new Set(Object.values(s.books).flatMap((b) => [...b.pending.map((o) => o.sym), ...(b === s.books["news-wire"] ? Object.keys(b.positions) : [])]))]);
    if (!syms.length) return;
    const px = {}; await Promise.all(syms.map(async (s) => { try { const p = await print(s); if (p && positive(p.price) && now() - p.at < LAPSE) px[s] = p; } catch { /* no price, no fill */ } }));
    await update((s) => { let c = false; for (const bot of C.BOTS) c = (bot.desk === "news" ? newsBook(s.books[bot.id], bot, t, sess, px) : portBook(s.books[bot.id], bot, t, sess, px)) || c; return c; });
  }
  function newsBook(b, bot, t, sess, px) {
    let c = false; const cost = bot.cost + (sess.extra || 0), at0 = now();
    for (const [s, p] of Object.entries(b.positions)) if (px[s]) p.mark = px[s].price;
    if (!b.today || b.today.d !== t.day) { b.today = { d: t.day, v: value(b), stopped: false }; c = true; }
    if (!b.today.stopped && value(b) <= b.today.v * (1 - DAY_STOP)) { b.today.stopped = true; c = true; }
    const last = t.close < 960 ? 1020 : END, ending = t.min >= last - 15; // everything closes before the pause
    for (const [s, p] of Object.entries(b.positions)) {
      if (b.pending.some((o) => o.sym === s && !o.weight)) continue;
      const why = ending ? "Closed before trading pauses" : b.today.stopped ? "Lost 3% today, so it is done until tomorrow" : px[s] ? C.newsExit(p, px[s].price, at0) : at0 - p.at >= C.NEWS.holdMs ? "Held two hours" : null;
      if (why) { b.pending.push({ sym: s, weight: 0, why, decidedAt: at0, cat: p.cat }); c = true; }
    }
    for (const o of [...b.pending]) {
      const p = px[o.sym], entry = o.weight !== 0, drop = (note) => { b.pending = b.pending.filter((x) => x !== o); b.note = note; c = true; };
      if (entry && (ending || b.today.stopped)) { drop(`${o.sym}: too late in the day to open`); continue; }
      if (entry && at0 - o.decidedAt > LAPSE) { drop(`${o.sym}: no trade printed in five minutes, so the order lapsed`); continue; }
      if (!p || p.at <= o.decidedAt) continue;
      if (entry && Math.sign(o.weight) * (p.price / o.ref - 1) > C.NEWS.limit) { drop(`${o.sym}: ran past its price limit before the order could fill`); continue; }
      const size = entry ? Math.min(Math.abs(o.weight) * value(b), Math.max(0, b.cash)) * Math.sign(o.weight) / p.price : 0;
      trade(b, o.sym, size, p.price, { cost, at: p.at, day: t.day, why: o.why, extra: entry ? { cat: o.cat, link: o.link } : {} });
      if (!entry && b.trades[0] && b.trades[0].pnl != null) b.trades[0].cat = o.cat || null;
      b.pending = b.pending.filter((x) => x !== o); c = true;
    }
    return c;
  }
  function portBook(b, bot, t, sess, px) {
    if (!b.pending.length) return false; let c = false; const cost = bot.cost + (sess.extra || 0);
    const old = b.pending.filter((o) => now() - o.decidedAt > STALE_ORDER); if (old.length) { b.pending = b.pending.filter((o) => !old.includes(o)); c = true; } // planned again from fresh prices
    for (const o of b.pending) if (px[o.sym] && b.positions[o.sym]) b.positions[o.sym].mark = px[o.sym].price;
    const total = value(b), held = (s) => (b.positions[s] ? b.positions[s].shares : 0), ready = b.pending.filter((o) => px[o.sym] && px[o.sym].at > o.decidedAt);
    const isSell = (o) => o.weight === 0 || o.weight * total / (px[o.sym] ? px[o.sym].price : o.ref) < held(o.sym);
    const one = (o, shares) => { trade(b, o.sym, shares, px[o.sym].price, { cost, at: px[o.sym].at, day: t.day, why: o.why }); b.pending = b.pending.filter((x) => x !== o); c = true; };
    for (const o of ready.filter(isSell)) if (px[o.sym].price >= o.ref * (1 - PORT_LIMIT)) one(o, o.weight * total / px[o.sym].price);
    for (const o of ready.filter((x) => !isSell(x))) { // a buy never spends more cash than there is
      const p = px[o.sym].price, want = o.weight * total / p, room = Math.max(0, b.cash) / (p * (1 + cost)), add = Math.min(want - held(o.sym), room);
      if (p > o.ref * (1 + PORT_LIMIT)) continue;
      if (add * p < Math.min(25, 0.5 * (want - held(o.sym)) * p) && b.pending.some(isSell)) continue; // wait for the sales that pay for it
      one(o, held(o.sym) + add);
    }
    return c;
  }

  // ---- headlines
  async function newsTick(t, sess) {
    at.news = now(); let items; try { items = await news(); newsState.error = null; } catch (e) { newsState.error = String(e.message || e).slice(0, 140); return; }
    const first = !newsState.at; newsState.at = now(); // the first look after a start finds old headlines: when they arrived is unknown
    const add = []; for (const i of items) { if (!i || !i.title || !i.id || seen.has(i.id)) continue; seen.set(i.id, now()); add.push(i); }
    if (seen.size > 6000) for (const k of [...seen.keys()].slice(0, seen.size - 5000)) seen.delete(k);
    if (!add.length) return;
    const idx = names(), judged = add.sort((a, b) => (a.time || 0) - (b.time || 0)).map((item) => ({ item, read: C.judge(item, idx) })).filter((j) => j.read.sym || !j.item.company);
    newsState.read += add.length; newsState.matched += judged.filter((j) => j.read.sym).length;
    const live = judged.filter((j) => j.read.sym && j.read.tone && Number.isFinite(j.item.time) && now() - j.item.time <= C.NEWS.freshMs);
    const q = live.length && sess ? await quotes([...new Set(live.map((j) => j.read.sym))]).catch(() => ({})) : {}, bans = [];
    await update((s) => {
      let c = false; const b = s.books["news-wire"];
      for (const { item, read } of judged) {
        let result = null;
        if (read.sym && read.tone <= -2 && Number.isFinite(item.time) && now() - item.time < BAN) { s.bans[read.sym] = Math.max(s.bans[read.sym] || 0, item.time + BAN); bans.push([read.sym, item.title]); c = true; }
        if (read.sym) {
          const d = !sess ? { no: "Trading is paused" } : b.today && b.today.stopped && b.today.d === t.day ? { no: "Stopped for today after losing 3%" } : C.newsDecision({ read, item, quote: q[read.sym], book: b, now: now(), paused: s.paused, day: t.day });
          if (d.no) result = d.no;
          else {
            const o = { sym: read.sym, weight: d.exit ? 0 : d.side * C.NEWS.size * guard(b) * (sizing ? sizeOf(b).x : 1), why: `${d.exit ? "Opposite news: " : ""}“${item.title.slice(0, 140)}” (${item.source})`, decidedAt: now(), ref: q[read.sym] ? q[read.sym].price : null, cat: d.exit ? b.positions[read.sym].cat : read.cat, link: item.link };
            b.pending = b.pending.filter((x) => x.sym !== read.sym); b.pending.push(o); c = true; result = d.exit ? "Closing its position" : d.side > 0 ? "Buying" : "Shorting"; pass("news", "news-wire", `${result} ${read.sym}: ${item.title}`);
          }
        }
        feed.unshift({ id: item.id, title: item.title, link: item.link, source: item.source, time: item.time || null, seen: now(), caught: !first, sym: read.sym, tone: read.tone, cat: read.cat, result });
      }
      for (const [k, until] of Object.entries(s.bans)) if (until < now()) delete s.bans[k];
      return c;
    });
    feed.sort((a, b) => (b.time || b.seen) - (a.time || a.seen)); feed.length = Math.min(feed.length, KEEP_NEWS);
    if (bans.length) { // bad news on something a portfolio bot holds: choose again now instead of at the next scan
      const hit = await run((s) => pfs.filter((p) => bans.some(([sym]) => s.books[p.id].positions[sym])).map((p) => p.id));
      for (const id of hit) { pass("news", id, `Bad news on a holding: ${bans.map((x) => x[0]).join(", ")}`); }
      if (hit.length && scan.ranking) await retarget(hit);
    }
  }

  // ---- the scan and the portfolio targets
  async function scanTick(t, sess) {
    const done = t.trading && t.min >= t.close + 25 ? t.day : prevSession(t.day), fullDue = scan.day !== done && now() - at.scanFail > 5 * 60_000;
    const liveDue = !fullDue && scan.closes && sess && now() - at.scan > RESCAN;
    if (!fullDue && !liveDue) return;
    if (fullDue) {
      const mine = await run((s) => pfs.flatMap((p) => [...s.books[p.id].mine, ...Object.keys(s.books[p.id].positions)])), syms = [...new Set([...names().list.map((x) => x.sym), "SPY", "BIL", "IEF", ...mine])];
      const got = await closes(syms, done), n = Object.keys(got).length;
      if (n < syms.length * 0.8 || !got.SPY) { at.scanFail = now(); throw new Error(`the S&P 500 scan got ${n} of ${syms.length} price histories; trying again in five minutes`); }
      scan = { day: done, closes: got, ranking: null, at: null };
    }
    scan.ranking = C.rankStocks(scan.closes, sectors(), liveDue ? await liveAll().catch(() => ({})) : {}); scan.at = at.scan = now(); scan.live = !!liveDue;
    for (const p of pfs) pass("scan", p.id, `Ranked ${scan.ranking.scanned} stocks; #1 is ${scan.ranking.rows[0] ? scan.ranking.rows[0].sym : "none"}`);
    await retarget(pfs.map((p) => p.id));
  }
  const retarget = (ids) => update((s) => {
    const banned = new Set(Object.keys(s.bans).filter((k) => s.bans[k] > now())), safe = { BIL: C.measure(scan.closes.BIL), IEF: C.measure(scan.closes.IEF) };
    for (const id of ids) { const bot = C.byId(id), b = s.books[id];
      const picks = C.pickStocks(scan.ranking, { slots: bot.slots, volCap: bot.volCap, held: Object.keys(b.positions), mine: b.mine, banned }); b.target = C.portfolioTarget(bot, picks, safe); }
    return ids.length > 0;
  });
  async function planTick(t) {
    at.plan = now();
    const syms = await run((s) => [...new Set(["^GSPC", ...pfs.flatMap((p) => [...Object.keys(s.books[p.id].positions), ...Object.keys((s.books[p.id].target || { w: {} }).w)])])]);
    const q = await quotes(syms);
    await update((s) => { let c = false;
      for (const bot of pfs) { const b = s.books[bot.id]; if (!b.target) continue;
        for (const [k, p] of Object.entries(b.positions)) if (q[k] && positive(q[k].price)) p.mark = q[k].price;
        if (b.pending.length) continue;
        if (Object.keys(b.positions).some((k) => !(q[k] && positive(q[k].price)))) { b.error = "A live price is missing, so it isn't rebalancing until it returns"; continue; }
        b.error = null;
        const r = C.rebalance(bot, weightsOf(b), b.target), orders = r.orders.filter((o) => q[o.sym] && positive(q[o.sym].price)).map((o) => ({ ...o, weight: o.weight * 0.998, ref: q[o.sym].price, decidedAt: now() }));
        const note = `${(r.stock * 100).toFixed(1)}% in stocks, target ${Math.round(bot.stock * 100)}%`; b.note = note;
        if (orders.length) { b.pending = orders; b.planned = t.day; c = true; }
      } return c; });
  }

  // ---- 8 to 9 PM: score the day, pause what isn't working, and get tomorrow's list ready
  async function reviewTick(t) {
    if (t.min < 1205 || t.min >= 1260 || !t.trading || scan.day !== t.day) return;
    if (await run((s) => s.review && s.review.day === t.day)) return;
    const until = H.addDay(t.day, 14);
    await update((s) => {
      const lines = [], kinds = C.losingKinds(s.books["news-wire"].trades);
      for (const k of kinds.losing) if (!(s.paused[k] > t.day)) { s.paused[k] = until; lines.push(`Paused ${k} news until ${until}: ${kinds.by[k].n} trades lost $${Math.abs(kinds.by[k].pnl).toFixed(0)} after costs`); }
      for (const k of Object.keys(s.paused)) if (s.paused[k] <= t.day) delete s.paused[k];
      const bots = C.BOTS.map((bot) => { const b = s.books[bot.id], today = b.trades.filter((x) => x.day === t.day), closed = today.filter((x) => x.pnl != null), v = value(b), before = b.equity.filter((p) => p.d < t.day).at(-1);
        return { id: bot.id, name: bot.name, trades: today.length, costs: +today.reduce((a, x) => a + x.cost, 0).toFixed(2), closed: closed.length, wins: closed.filter((x) => x.pnl > 0).length, pnl: +(v - (before ? before.v : b.start)).toFixed(2) }; });
      const top = scan.ranking.rows.slice(0, 10).map((r) => r.sym); lines.unshift(`Scanned ${scan.ranking.scanned} stocks; ${scan.ranking.rows.length} are in an uptrend. Strongest: ${top.slice(0, 5).join(", ")}`);
      s.review = { day: t.day, at: now(), lines, bots, top, kinds: kinds.by }; return true; });
    for (const b of C.BOTS) pass("review", b.id, "Tonight's review of the day's trades");
  }
  async function recordTick(t) {
    const syms = await run((s) => (Object.values(s.books).every((b) => b.equity.at(-1)?.d === t.day) ? null : ["^GSPC", ...new Set(Object.values(s.books).flatMap((b) => Object.keys(b.positions)))]));
    if (!syms) return; const q = await quotes(syms); if (syms.some((s) => !(q[s] && positive(q[s].price)))) return;
    await update((s) => { for (const b of Object.values(s.books)) { for (const [k, p] of Object.entries(b.positions)) p.mark = q[k].price; if (b.equity.at(-1)?.d !== t.day) b.equity = [...b.equity, { d: t.day, v: +value(b).toFixed(2), s: q["^GSPC"].price, ...(sizing && b === s.books["news-wire"] ? { x: sizeOf(b).x } : {}) }].slice(-DAYS); } return true; });
  }

  async function tick() {
    if (busy) return; busy = true; const faults = [], step = async (name, fn) => { try { await fn(); } catch (e) { faults.push(`${name}: ${String(e.message || e).slice(0, 160)}`); } };
    try {
      const t = clock(), sess = t.trading ? session(t) : null;
      if (now() - at.news >= NEWS_EVERY) await step("headlines", () => newsTick(t, sess));
      if (t.trading) await step("start", begin);
      if (sess) await step("fills", () => fillTick(t, sess));
      if (now() - at.plan >= PLAN_EVERY) {
        await step("scan", () => scanTick(t, sess));
        if (sess && scan.ranking) await step("rebalance", () => planTick(t)); else at.plan = now();
        if (t.trading && t.min >= t.close + 20) await step("closing values", () => recordTick(t));
        await step("review", () => reviewTick(t));
        slow = faults.filter((f) => /^(scan|rebalance|closing|review)/.test(f));
      }
    } finally { const all = [...new Set([...faults, ...slow])]; fault = all.length ? all.join(" · ") : null; busy = false; }
  }
  let slow = []; // faults of the once-a-minute steps stay visible until those steps run again

  // Copy one of the owner's portfolios into a bot's paper account. The owner's portfolio itself is never changed.
  async function link(id, { name, holdings } = {}) {
    const bot = C.byId(id); if (!bot || bot.desk !== "portfolio") throw new Error("Pick one of the three portfolio bots");
    const clean = C.cleanHoldings(holdings), q = await quotes(["^GSPC", ...clean.holdings.map((h) => h.symbol)]), spx = q["^GSPC"] && q["^GSPC"].price;
    const good = clean.holdings.filter((h) => q[h.symbol] && positive(q[h.symbol].price)), left = [...clean.left, ...clean.holdings.filter((h) => !good.includes(h)).map((h) => h.symbol)];
    const total = good.reduce((a, h) => a + h.shares * q[h.symbol].price, 0), reset = !Array.isArray(holdings) || !holdings.length;
    if (!positive(spx)) throw new Error("The S&P 500 price is unavailable, so the comparison can't start. Try again in a minute");
    if (!reset && !(total >= 100)) throw new Error("That portfolio has no stocks or funds with a live price worth at least $100");
    await update((s) => { const b = book0(now()); b.spx0 = spx;
      if (!reset) { b.start = +total.toFixed(2); b.cash = b.start - total; const day = clock().day;
        for (const h of good) { const p = q[h.symbol].price; b.positions[h.symbol] = { at: now(), day, shares: h.shares, entry: p, mark: p }; }
        b.mine = good.map((h) => h.symbol).filter((x) => !C.isSafe(x)); b.link = { name: String(name || "Portfolio").slice(0, 60), at: now(), left }; }
      s.books[id] = b; return true; });
    scan.day = null; at.scanFail = 0; at.plan = 0; // its holdings join the scan on the next pass
    pass("owner", id, reset ? "Started again with $30,000" : `Copied ${good.length} holdings`);
    return { ok: true, copied: good.length, start: reset ? C.START : +total.toFixed(2), left };
  }

  async function view({ full = false } = {}) {
    const s = await run((x) => structuredClone(x)); let q = {};
    try { q = await quotes(["^GSPC", ...new Set(Object.values(s.books).flatMap((b) => Object.keys(b.positions)))]); } catch { /* saved marks, flagged below */ }
    const spx = q["^GSPC"] && positive(q["^GSPC"].price) ? q["^GSPC"].price : null, t = clock(), sess = t.trading ? session(t) : null;
    const traders = C.BOTS.map((bot) => {
      const b = s.books[bot.id], m = bench(b.spx0, b.since, b.equity), px = Object.fromEntries(Object.entries(q).map(([k, x]) => [k, x.price])), v = value(b, px), sum = summarize({ id: bot.id, name: bot.name, value: v, start: b.start, spx0: m.spx0, spx, trades: b.fills, closed: b.closed, wins: b.wins, since: b.since });
      const pos = Object.entries(b.positions).map(([sym, p]) => { const m = positive(px[sym]) ? px[sym] : p.mark; return { sym, shares: +p.shares.toFixed(4), entry: p.entry, price: m, value: p.shares * m, pnl: p.shares * (m - p.entry), weight: v > 0 ? p.shares * m / v : null, safe: C.isSafe(sym), cat: p.cat || null }; }).sort((x, y) => Math.abs(y.value) - Math.abs(x.value));
      const share = bot.stock ? pos.filter((p) => !p.safe).reduce((a, p) => a + p.weight, 0) : null;
      return { ...sum, desk: bot.desk, style: bot.style, summary: bot.summary, rules: bot.rules, caveat: bot.caveat, costBps: bot.cost * 1e4, stockTarget: bot.stock ?? null, stockShare: share, mixRet: bot.stock && sum.spxRet != null ? bot.stock * sum.spxRet : null, link: b.link,
        profitFactor: b.lost > 0 ? b.won / b.lost : null, costs: +b.costs.toFixed(2), dividends: b.divTotal || 0, note: b.note, error: b.error, guard: bot.desk === "news" ? guard(b) : 1, size: sizing && bot.desk === "news" ? sizeOf(b) : null, stoppedToday: !!(b.today && b.today.stopped && b.today.d === t.day), stale: pos.some((p) => !positive(px[p.sym])),
        positions: pos, pending: b.pending.map((o) => ({ sym: o.sym, weight: o.weight, openDay: null, why: o.why })), log: full ? b.trades : b.trades.slice(0, 15), curve: m.points.map((p) => ({ d: p.d, r: p.v / b.start - 1, s: m.spx0 ? p.s / m.spx0 - 1 : null })).slice(-260) };
    });
    return { at: now(), session: sess ? sess.name : null, traders, fault, flow: flow.slice(0, 40), review: s.review, paused: s.paused,
      scan: { day: scan.day, at: scan.at, live: !!scan.live, scanned: scan.ranking ? scan.ranking.scanned : null, uptrend: scan.ranking ? scan.ranking.rows.length : null, top: scan.ranking ? scan.ranking.rows.slice(0, 15).map(({ sym, sector, r3, r6, vol, rank }) => ({ sym, sector, r3, r6, vol, rank })) : [] }, news: { ...newsState } };
  }
  const latest = (n = 60) => ({ at: now(), ...{ checked: newsState.at, error: newsState.error, read: newsState.read }, items: feed.slice(0, n) });
  // symbols whose next trade matters: they get a place on the live price stream
  const watch = () => (state ? [...new Set(Object.values(state.books).flatMap((b) => [...b.pending.map((o) => o.sym), ...Object.keys(b.positions)]))] : []);
  const fills = () => run((s) => Object.fromEntries(C.BOTS.map((b) => [b.id, s.books[b.id].trades.map((x) => ({ t: x.t, sym: x.sym, side: x.side }))])));
  const accounts = async () => { const s = await run((x) => structuredClone(x)); return (await view()).traders.map((t) => { const b = s.books[t.id]; return account(b, t, t.desk, bench(b.spx0, b.since, b.equity).points); }); };
  async function credit(divsOf, today, interest = () => 0) {
    const divs = await divsOf(await run((s) => [...new Set(Object.values(s.books).flatMap(DIV.symbolsOf))]));
    return update((s) => Object.values(s.books).map((b) => DIV.credit(b, { divs, since: b.since, today }).length | paid(b, today, interest)).some(Boolean));
  }
  return { tick, view, latest, link, watch, fills, accounts, credit };
}
module.exports = { createAutoBots };
