// What is worth a phone alert. Pure: the server hands over live prices, the paper account's trades, judged headlines and
// earnings dates; this returns the messages and remembers what was already sent. tests/alerts-core.test.js.
"use strict";
const KINDS = Object.freeze({ price: "My price alerts", trades: "Paper trades: stops, targets and waiting orders", moves: "Big moves in what I hold or watch", news: "Clear good or bad news on what I hold or watch", earnings: "Earnings the day before" });
const LIMITS = Object.freeze({ move: 5, perDay: { moves: 8, news: 10 } });
const SYM = /^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$/;
const fresh = () => ({ v: 1, prefs: { price: true, trades: true, moves: true, news: true, earnings: true, quiet: true }, alerts: [], hits: {}, held: [], watch: [], last: {}, sent: {}, lastTrade: null, log: [] });
const syms = (a, n) => [...new Set((Array.isArray(a) ? a : []).map((s) => String(s).toUpperCase()).filter((s) => SYM.test(s)))].slice(0, n);

// What the owner's browser sends: price alerts, holdings and watchlist. A new or changed alert starts fresh.
function sync(st, b) {
  if (Array.isArray(b.alerts)) {
    const next = b.alerts.filter((a) => a && SYM.test(String(a.symbol)) && (a.dir === "above" || a.dir === "below") && a.price > 0 && !a.hit).slice(0, 100).map((a) => ({ id: String(a.id).slice(0, 30), symbol: a.symbol, dir: a.dir, price: +a.price }));
    const ids = new Set(b.alerts.map((a) => String(a && a.id))); for (const k of Object.keys(st.hits)) if (!ids.has(k)) delete st.hits[k];
    st.alerts = next.filter((a) => !st.hits[a.id]);
  }
  if (b.held) st.held = syms(b.held, 120); if (b.watch) st.watch = syms(b.watch, 120);
  if (b.prefs) for (const k of Object.keys(st.prefs)) if (typeof b.prefs[k] === "boolean") st.prefs[k] = b.prefs[k];
  return st;
}
const money = (n) => (n < 0 ? "−$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const px = (n) => (n < 1 ? n.toFixed(4) : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

// quotes: { SYM: { price, at, prev } } real trades; trades: the paper account's newest first; news: [{ id, title, sym, tone, time, link }];
// earnings: [{ symbol, date, hour }]; day/min: New York; next: the next trading day
function check(st, { quotes = {}, trades = [], news = [], earnings = [], now, day, min, next }) {
  const out = [], p = st.prefs, mine = new Set([...st.held, ...st.watch]), asleep = p.quiet && (min >= 22 * 60 || min < 7 * 60), once = (k) => { if (st.sent[k]) return false; st.sent[k] = day; return true; };
  for (const [k, d] of Object.entries(st.sent)) if (d < day) delete st.sent[k];
  const count = (kind) => Object.keys(st.sent).filter((k) => k.startsWith(kind + ":")).length;
  st.alerts = st.alerts.filter((a) => {
    const q = quotes[a.symbol]; if (!q || !(q.price > 0) || now - q.at > 10 * 60_000 || !(a.dir === "above" ? q.price >= a.price : q.price <= a.price)) return true;
    st.hits[a.id] = now; if (p.price) out.push({ kind: "price", title: `${a.symbol} ${a.dir === "above" ? "rose above" : "fell below"} ${px(a.price)}`, body: `Now ${px(q.price)}.`, url: "/#portfolio", tag: "al" + a.id }); return false;
  });
  if (st.lastTrade == null) st.lastTrade = trades.length ? Math.max(...trades.map((t) => t.id || 0)) : 0;
  for (const t of [...trades].reverse()) if ((t.id || 0) > st.lastTrade) {
    st.lastTrade = t.id; if (!p.trades || !(t.auto || t.waited || t.t - t.placedAt > 30_000)) continue; // orders you just clicked don't need an alert
    const how = /^stop/i.test(t.auto || "") ? "Stop loss hit" : /^(take|target)/i.test(t.auto || "") ? "Target reached" : "Order filled";
    out.push({ kind: "trades", title: `${how}: ${t.side} ${t.sym}`, body: `Paper trade at ${px(t.price)}${t.pnl != null ? `, ${t.pnl >= 0 ? "made" : "lost"} ${money(Math.abs(t.pnl))}` : ""}.`, url: "/trade", tag: "tr" + t.id });
  }
  if (p.moves && !asleep) for (const s of mine) { const q = quotes[s]; if (!q || !(q.price > 0) || !(q.prev > 0) || now - q.at > 10 * 60_000) continue; const ch = (q.price / q.prev - 1) * 100;
    if (Math.abs(ch) >= LIMITS.move && count("moves") < LIMITS.perDay.moves && once(`moves:${s}:${ch > 0 ? "up" : "down"}`)) out.push({ kind: "moves", title: `${s} is ${ch > 0 ? "up" : "down"} ${Math.abs(ch).toFixed(1)}%`, body: `${px(q.price)}, against ${px(q.prev)} at the last close. ${st.held.includes(s) ? "You hold it." : "It's on your watchlist."}`, url: "/#news", tag: "mv" + s }); }
  if (p.news && !asleep) for (const n of news) if (n.sym && mine.has(n.sym) && Math.abs(n.tone) >= 2 && now - n.time < 30 * 60_000 && count("news") < LIMITS.perDay.news && once("news:" + n.id)) out.push({ kind: "news", title: `${n.sym}: ${n.tone > 0 ? "good" : "bad"} news`, body: String(n.title).slice(0, 180), url: "/#news", tag: "nw" + n.id.slice(0, 30) });
  if (p.earnings && min >= 15 * 60 && min < 22 * 60) for (const e of earnings) if (e.date === next && mine.has(e.symbol) && once("earnings:" + e.symbol)) out.push({ kind: "earnings", title: `${e.symbol} reports earnings ${next === e.date ? "next trading day" : e.date}`, body: `${e.hour === "bmo" ? "Before the market opens" : e.hour === "amc" ? "After the market closes" : "Time not given"}. Prices often jump past a stop on earnings.`, url: "/#earnings", tag: "er" + e.symbol });
  if (out.length) { st.log.unshift(...out.map((m) => ({ t: now, kind: m.kind, title: m.title, body: m.body }))); st.log.length = Math.min(st.log.length, 40); }
  return out;
}
module.exports = { KINDS, LIMITS, fresh, sync, check };
