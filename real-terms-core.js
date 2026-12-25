// The parts of a real brokerage account that paper trading usually leaves out: real short fees and shares to borrow, the real
// bid-ask gap, stock splits, interest on cash, taxes, and what the same trades would do with borrowed money.
// Pure; server.js fetches the data. Tests: tests/real-terms-core.test.js.
"use strict";
const ok = Number.isFinite, pos = (x) => ok(x) && x > 0, r2 = (x) => Math.round(x * 100) / 100, DAY = 864e5, US = /^[A-Z][A-Z\-]{0,6}$/;
const nyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }), nyDay = (t) => nyFmt.format(new Date(t));

// ---- short selling: Interactive Brokers' public list (SYM|CUR|NAME|CON|ISIN|REBATERATE|FEERATE|AVAILABLE|FIGI|)
function parseBorrow(text) {
  const out = new Map(); if (!/^#EOF\|/m.test(text)) throw new Error("the short list arrived incomplete");
  for (const line of text.split("\n")) { const c = line.split("|"); if (line[0] === "#" || c.length < 8 || c[1] !== "USD") continue;
    const sym = c[0].trim().replace(/ /g, "-"), fee = Number(c[6]), shares = Number(c[7].replace(/[>,]/g, "")); if (US.test(sym) && ok(fee) && fee >= 0 && ok(shares)) out.set(sym, { fee: fee / 100, shares }); }
  if (out.size < 3000) throw new Error("the short list arrived incomplete"); return out;
}

// ---- half the real gap between buyers and sellers, as a share of the price; null when the quote can't be trusted
function halfSpread({ bid, ask } = {}, price, modeled = 0) {
  if (!pos(bid) || !pos(ask) || ask < bid || !pos(price)) return null; const mid = (bid + ask) / 2, half = (ask - bid) / 2 / mid;
  return half <= Math.max(0.003, modeled * 6) && Math.abs(mid / price - 1) <= 0.01 + half ? half : null;
}

// ---- stock splits. factor: new shares for each old one ("10 : 1" → 10, "1:20" → 0.05, "5%" → 1.05)
function ratioOf(s) {
  const p = /^\s*([\d.]+)\s*%/.exec(s || ""), m = /^\s*([\d.]+)\s*(?::|for|-)\s*([\d.]+)/i.exec(s || ""), f = p ? 1 + p[1] / 100 : m ? m[1] / m[2] : null;
  return pos(f) && f !== 1 && f <= 1000 && f >= 0.0005 ? f : null;
}
function parseSplitCalendar(j) {
  return ((j && j.data && j.data.rows) || []).map((r) => { const d = /^(\d+)\/(\d+)\/(\d{4})$/.exec(r.executionDate || ""), factor = ratioOf(r.ratio), sym = String(r.symbol || "").trim().replace(/[./]/g, "-");
    return d && factor && US.test(sym) ? { sym, day: `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}`, factor } : null; }).filter(Boolean);
}
const splitCut = (day) => Date.parse(day + "T01:00:00Z"); // 8 PM New York the evening before (9 PM in summer)
// Has the price on screen already been split? It has when it sits nearer to the split price than to the old one.
const hasSplit = (price, ref, factor) => pos(price) && pos(ref) && Math.abs(Math.log(price * factor / ref)) < Math.abs(Math.log(price / ref));
const PRICES = ["cost", "entry", "mark", "stop", "stop0", "target", "peak", "top", "low", "high"], ORDER = ["trigger", "stop", "target", "ref", "referencePrice", "approvalPrice", "riskPerShare"];
const scale = (x, f, keys) => { if (ok(x.shares)) x.shares = +(x.shares * f).toFixed(6); for (const k of keys) if (ok(x[k])) x[k] = x[k] / f; };
// splits: { SYM: { day, factor, ref, sure } }; priceOf(sym) → newest price seen. force(sym): the day has opened and the split is confirmed.
function applySplits(b, splits, priceOf, { now = Date.now(), force = () => false } = {}) {
  const done = []; b.splits = b.splits || [];
  for (const [sym, s] of Object.entries(splits)) {
    const p = b.positions[sym], cut = splitCut(s.day), key = sym + "|" + s.day, orders = [...(Array.isArray(b.pending) ? b.pending : (b.pending && b.pending.orders) || [])].filter((o) => o.sym === sym && (o.at || o.decidedAt || (b.pending && b.pending.at) || 0) < cut);
    const was = b.splits.find((x) => x.key === key);
    if (was) { // calendars round ("1:4" for 0.266): the exchange's confirmed figure corrects it
      const fix = s.sure ? s.factor / was.factor : 1; if (Math.abs(fix - 1) > 0.001) { if (p && !(p.at >= cut)) scale(p, fix, PRICES); was.factor = s.factor; done.push(was); } continue;
    }
    if (now < cut || (!p && !orders.length)) continue;
    if (p && (p.at >= cut || (!p.at && b.trades && b.trades.length && !b.trades.some((t) => t.sym === sym && t.t < cut)))) continue; // bought after it: already in new shares
    const px = priceOf(sym), ref = s.ref || (p && (p.mark || p.cost || p.entry)); if (!hasSplit(px, ref, s.factor) && !force(sym)) continue;
    if (p) scale(p, s.factor, PRICES);
    for (const o of orders) scale(o, s.factor, ORDER);
    const rec = { key, sym, day: s.day, factor: s.factor, at: now }; b.splits.unshift(rec); done.push(rec);
  }
  return done;
}
// how many of today's shares one share in an old trade has become
const unitsSince = (b, sym, t) => (b.splits || []).reduce((f, s) => (s.sym === sym && t < splitCut(s.day) ? f * s.factor : f), 1);

// ---- interest, on Interactive Brokers' published terms: nothing on the first $10,000 of cash, the Fed's overnight rate less
// 0.5% above it, scaled down for accounts under $100,000. Borrowed money costs that rate plus 1.5%.
const FREE = 10_000, cashRate = (ffr, nav) => Math.max(0, ffr - 0.005) * Math.min(1, Math.max(0, nav) / 100_000), marginRate = (ffr) => ffr + 0.015;
function interest(b, { day, ffr, nav, cash = b.cash }) {
  if (!b.interestDay) { b.interestDay = day; return 0; } const days = Math.min(14, Math.round((Date.parse(day) - Date.parse(b.interestDay)) / DAY)); if (!(days > 0) || !ok(ffr)) return 0;
  const amt = r2((cash >= 0 ? Math.max(0, cash - FREE) * cashRate(ffr, nav) : cash * marginRate(ffr)) * days / 360); b.interestDay = day; if (!amt) return 0;
  b.cash += amt; b.interestTotal = r2((b.interestTotal || 0) + amt); const y = day.slice(0, 4); b.interestBy = { ...b.interestBy, [y]: r2(((b.interestBy || {})[y] || 0) + amt) }; return amt;
}

// ---- taxes. Federal bracket is the owner's choice; Massachusetts rates are the ones the Portfolio page already uses.
const BRACKETS = [10, 12, 22, 24, 32, 35, 37];
function ratesFor(fed = 22) { const f = BRACKETS.includes(+fed) ? +fed : 22, lt = f <= 12 ? 0 : f >= 37 ? 0.2 : 0.15; return { fed: f, short: f / 100 + 0.085, long: lt + 0.05, income: f / 100 + 0.05 }; }
const OPEN = { BUY: 1, SHORT: -1 }, CLOSE = { SELL: 1, COVER: -1 }, YEAR = 365.25 * DAY, WASH = 30 * DAY;
// trades newest first, as the books keep them. Realized gains by year, holding period (first in, first out) and the wash-sale
// rule: a loss doesn't count while the same stock was bought within 30 days either side; it waits for the next sale instead.
function gains({ trades, splits = [] }) {
  const lots = {}, losses = {}, wash = {}, years = {}, one = (y) => (years[y] = years[y] || { short: 0, long: 0 }), stock = (s) => US.test(s) && !/-USD$/.test(s), list = trades.filter((t) => OPEN[t.side] || CLOSE[t.side]).slice().sort((a, b) => a.t - b.t);
  for (const t of list) {
    const u = unitsSince({ splits }, t.sym, t.t), n = Math.abs(t.shares) * u, L = (lots[t.sym] = lots[t.sym] || []), y = nyDay(t.t).slice(0, 4);
    if (OPEN[t.side]) {
      L.push({ n, t: t.t }); let left = n;
      if (stock(t.sym)) for (const x of losses[t.sym] || []) { if (!(left > 0) || !(x.n > 0) || t.t - x.t > WASH) continue; const k = Math.min(1, left / x.n), back = x.loss * k; one(x.y)[x.term] += back; wash[t.sym] = (wash[t.sym] || 0) + back; left -= x.n * k; x.loss -= back; x.n *= 1 - k; }
      continue;
    }
    if (!ok(t.pnl)) continue; let left = n, longN = 0; while (left > 1e-6 && L.length) { const l = L[0], k = Math.min(left, l.n); if (t.t - l.t > YEAR) longN += k; l.n -= k; left -= k; if (l.n < 1e-6) L.shift(); }
    const future = /=F$/.test(t.sym), frac = future ? 0.6 : CLOSE[t.side] < 0 ? 0 : n ? longN / n : 0, rest = L.reduce((a, l) => a + l.n, 0), rel = (wash[t.sym] || 0) * Math.min(1, n / (n + rest)); if (rel) wash[t.sym] -= rel;
    const pnl = t.pnl - rel; let keep = pnl;
    if (pnl < 0 && stock(t.sym)) { const recent = L.filter((l) => t.t - l.t <= WASH).reduce((a, l) => a + l.n, 0), k = Math.min(1, recent / n), held = -pnl * k; if (held) { wash[t.sym] = (wash[t.sym] || 0) + held; keep = pnl + held; } if (keep < 0) (losses[t.sym] = losses[t.sym] || []).unshift({ t: t.t, n: n * (1 - k), loss: -keep, y, term: frac > 0.5 ? "long" : "short" }); }
    if (keep < 0 && !future) one(y)[frac > 0.5 ? "long" : "short"] += keep; else { one(y).long += keep * frac; one(y).short += keep * (1 - frac); }
  }
  return { years, washed: r2(Object.values(wash).reduce((a, x) => a + x, 0)), oldest: Math.min(Infinity, ...Object.values(lots).flat().filter((l) => l.n > 1e-6).map((l) => l.t)) };
}
// Tax on each year's net gain; a net loss carries into the next year. income: { "2026": dollars of dividends and interest }
function owed(years, income, rates) {
  let tax = 0, cs = 0, cl = 0; for (const y of [...new Set([...Object.keys(years), ...Object.keys(income)])].sort()) {
    let s = ((years[y] || {}).short || 0) + cs, l = ((years[y] || {}).long || 0) + cl; if (s < 0 && l > 0) { l += s; s = Math.min(0, l); l = Math.max(0, l); } else if (l < 0 && s > 0) { s += l; l = Math.min(0, s); s = Math.max(0, s); }
    tax += Math.max(0, s) * rates.short + Math.max(0, l) * rates.long + Math.max(0, income[y] || 0) * rates.income; cs = Math.min(0, s); cl = Math.min(0, l);
  }
  return r2(tax);
}
// a: { trades, realized, splits, divs, interestBy, start, value, since, spxRet }. Everything is compared as if sold today.
function afterTax(a, rates, now = Date.now()) {
  const g = gains(a), year = nyDay(now).slice(0, 4), income = { ...(a.interestBy || {}) }; for (const d of a.divs || []) if (d.amount > 0) income[d.day.slice(0, 4)] = (income[d.day.slice(0, 4)] || 0) + d.amount;
  const listed = a.trades.reduce((x, t) => x + (CLOSE[t.side] && ok(t.pnl) ? t.pnl : 0), 0), gap = ok(a.realized) ? a.realized - listed : 0; // sales older than the kept list
  if (Math.abs(gap) > 0.5) { const y = a.trades.length ? nyDay(a.trades[a.trades.length - 1].t).slice(0, 4) : year; g.years[y] = g.years[y] || { short: 0, long: 0 }; g.years[y].short += gap; }
  const now1 = owed(g.years, income, rates), earned = Object.values(income).reduce((x, y) => x + y, 0), open = a.value - a.start - listed - gap - earned, all = structuredClone(g.years), cur = (all[year] = all[year] || { short: 0, long: 0 });
  cur[now - g.oldest > YEAR ? "long" : "short"] += open - g.washed; const sold = owed(all, income, rates), spx = ok(a.spxRet) ? a.spxRet - Math.max(0, a.spxRet) * (now - a.since > YEAR ? rates.long : rates.short) : null;
  return { owed: now1, ifSold: sold, washed: g.washed, ret: (a.value - sold) / a.start - 1, spxRet: spx };
}

// ---- the same trades with borrowed money, reset to `x` times each day. points: [{ d, v }] closing values; ffr(day) → yearly rate
function levered({ start, points, value, sinceDay, today, ffr, x = 1.5 }) {
  const list = [...points.filter((p) => pos(p.v) && p.d < today).map((p) => ({ d: p.d, v: p.v })), { d: today, v: value }]; let last = { d: sinceDay || list[0].d, v: start }, v = 1, top = 1, worst = 0, base = 1, plainTop = 1, plainWorst = 0, paid = 0;
  for (const p of list) { const days = Math.max(0, Math.round((Date.parse(p.d) - Date.parse(last.d)) / DAY)), r = p.v / last.v - 1, fee = (x - 1) * marginRate(ffr(p.d)) * days / 360; paid += v * fee; v = Math.max(0, v * (1 + x * r - fee)); base = p.v / start; top = Math.max(top, v); worst = Math.min(worst, v / top - 1); plainTop = Math.max(plainTop, base); plainWorst = Math.min(plainWorst, base / plainTop - 1); last = p; if (!v) break; }
  return { x, ret: v - 1, worst, plainWorst, interest: r2(paid * start), days: list.length };
}
// the New York Fed's own effective federal funds rate (what FRED republishes as DFF), oldest first: [{ d, r }]
const effrRows = (j) => ((j && j.refRates) || []).filter((x) => x.type === "EFFR" && /^\d{4}-\d\d-\d\d$/.test(x.effectiveDate) && Number.isFinite(x.percentRate)).map((x) => ({ d: x.effectiveDate, r: x.percentRate / 100 })).sort((a, b) => (a.d < b.d ? -1 : 1));
module.exports = { effrRows, parseBorrow, halfSpread, ratioOf, parseSplitCalendar, splitCut, hasSplit, applySplits, unitsSince, cashRate, marginRate, interest, BRACKETS, ratesFor, gains, owed, afterTax, levered, nyDay };
