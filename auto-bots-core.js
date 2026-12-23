// Rules for the news trader and the three portfolio bots. Pure: no clock, no network. Books and schedule are in
// auto-bots-runner.js; tests in tests/auto-bots.test.js. Paper money only. None of these rules has a published or
// backtested record: free data has no archive of headlines with the prices of that minute, so the live record is the test.
"use strict";

const START = 30_000;
// stock: the share of the account kept in stocks. slots: how many stocks. volCap: calmest-first limit on yearly volatility.
const BOTS = Object.freeze([
  { id: "news-wire", desk: "news", name: "News Trader", style: "Trades headlines", cost: 0.0005,
    summary: "Reads company headlines as they arrive, judges whether each is good or bad for the company, then buys or shorts the stock.",
    rules: ["Reads new headlines about every 20 seconds and matches them to S&P 500 companies", "Clear good news → buy, clear bad news → short; milder news only when the price already agrees",
      "Ignores opinion pieces, questions, lawsuit adverts, old stories and moves that already happened", "10% of the account per trade, at most 8 at once", "Leaves at −2%, +3%, after two hours, on opposite news, or before trading pauses at 8 PM",
      "A kind of news that keeps losing money after costs is paused for two weeks"],
    caveat: "Untested idea. Free feeds publish minutes after professional newswires, so much of a move can be over before it reads the headline. Word rules misread some headlines." },
  { id: "pf-aggressive", desk: "portfolio", name: "Aggressive Portfolio", style: "80% stocks / 20% safe", stock: 0.8, slots: 12, volCap: null, cost: 0.0005 },
  { id: "pf-average", desk: "portfolio", name: "Average Portfolio", style: "50% stocks / 50% safe", stock: 0.5, slots: 10, volCap: 0.45, cost: 0.0005 },
  { id: "pf-safety", desk: "portfolio", name: "Safety Portfolio", style: "20% stocks / 80% safe", stock: 0.2, slots: 8, volCap: 0.28, cost: 0.0005 },
].map((b) => (b.desk !== "portfolio" ? b : { ...b,
  summary: `Buys and sells by itself to keep ${Math.round(b.stock * 100)}% of the account in stocks and ${Math.round((1 - b.stock) * 100)}% in Treasury funds.`,
  rules: [`Checks the split every minute and trades back to ${Math.round(b.stock * 100)}/${Math.round((1 - b.stock) * 100)} when it drifts 2 points`, `Holds up to ${b.slots} stocks picked from the whole S&P 500: above their 200-day average, strongest 3 and 6-month gains for their risk, at most 3 per sector`,
    ...(b.volCap ? [`Skips stocks swinging more than ${Math.round(b.volCap * 100)}% a year`] : []), "Your linked holdings are kept first while they stay above their 200-day average", "Sells a stock on clearly bad company news and won't buy it back for a day",
    "The safe part is Treasury bills (BIL), with half in 7–10 year Treasuries (IEF) while those are rising faster"],
  caveat: "Untested combination. The split limits risk; it does not prevent losses, and 7–10 year Treasuries can fall too." })));
const byId = (id) => BOTS.find((b) => b.id === id) || null;
const SAFE = new Set(["BIL", "IEF", "SGOV", "SHV", "SHY", "TLT", "GOVT", "BND", "AGG", "TIP", "VGSH", "VGIT", "USFR", "TFLO", "BNDX", "VTIP", "STIP", "SCHO"]);

// ================================================================ headlines
const MONEY = "(?:estimates?|expectations?|forecasts?|views?|consensus)", OUT = "(?:guidance|outlook|forecasts?|view|targets? for the year)";
// [category, tone, pattern]: ±2 is a clear event, ±1 is milder. First match in each direction counts.
const EVENTS = [
  ["bankruptcy", -2, /\b(files? for (chapter 11|bankruptcy)|bankruptcy (filing|protection)|going[- ]concern doubt)\b/i],
  ["guidance", -2, new RegExp(`\\b(cuts?|lowers?|lowered|slash(es|ed)?|trims?|trimmed|withdraws?|suspends?|reduces?)\\b[^,;]{0,40}\\b${OUT}\\b|\\b${OUT}\\b[^,;]{0,25}\\b(below|short of|miss(es)?|disappoints?)\\b|profit warning`, "i")],
  ["guidance", 2, new RegExp(`\\b(raises?|raised|lifts?|lifted|boosts?|boosted|hikes?|increases?)\\b[^,;]{0,40}\\b${OUT}\\b|\\b${OUT}\\b[^,;]{0,25}\\b(above|tops?|beats?)\\b`, "i")],
  ["earnings", -2, new RegExp(`\\b(miss(es|ed)?|falls? short of|lags?|trails?)\\b[^;]{0,45}\\b${MONEY}\\b|\\b(earnings|revenue|sales|eps|profit)\\b[^;]{0,25}\\b(miss(es)?|below ${MONEY})\\b`, "i")],
  ["earnings", 2, new RegExp(`\\b(beats?|tops?|topped|crush(es|ed)?|exceeds?|exceeded|surpass(es|ed)?)\\b[^;]{0,45}\\b${MONEY}\\b|\\brecord (quarterly )?(revenue|sales|profit|earnings)\\b|\\bearnings beat\\b`, "i")],
  ["deal", 2, /\b(to be acquired by|agrees? to be (acquired|bought)|receives? (a )?(buyout|takeover|acquisition) (offer|bid|proposal)|in (advanced )?talks to be (acquired|bought)|takeover (bid|offer) for)\b/i],
  ["product", -2, /\b(complete response letter|fda (rejects?|declines?|places?)|clinical hold|fails? (to meet|late-stage|phase)|trial (fails?|failure)|halts? (the )?(trial|study)|did not meet)\b/i],
  ["product", 2, /\b(fda (approves?|clears?|grants?)|(wins?|receives?|gets?|secures?) (u\.?s\.? )?fda (approval|clearance)|(meets?|met) (its |the )?primary endpoints?)\b/i],
  ["legal", -2, /\b(sec|doj|justice department|ftc)\b[^;]{0,30}\b(charges?|sues?|probe|investigat\w+|subpoenas?)\b|\baccounting (fraud|irregularities|probe)\b|\bfraud charges\b/i],
  ["dividend", -2, /\b(cuts?|suspends?|slashes|eliminates?|halts?)\b[^,;]{0,25}\bdividend\b/i],
  ["dividend", 1, /\b(raises?|increases?|hikes?|boosts?)\b[^,;]{0,25}\bdividend\b|\b(announces?|authorizes?|expands?)\b[^;]{0,40}\b(buyback|share repurchase|stock repurchase)\b/i],
  ["analyst", 1, /\bupgrade[sd]?\b/i],
  ["analyst", -1, /\bdowngrade[sd]?\b/i],
  ["offering", -1, /\b(prices?|announces?|launches|proposes?)\b[^;]{0,40}\b(public offering|stock offering|convertible (senior )?notes|secondary offering)\b/i],
  ["leadership", -1, /\b(ceo|cfo|chief executive|chief financial officer)\b[^;]{0,30}\b(resigns?|steps? down|ousted|fired|departs?|to leave)\b/i],
  ["safety", -1, /\b(recalls?|data breach|cyberattack|grounds? (its )?(fleet|jets?)|plant (fire|explosion))\b/i],
  ["contract", 1, /\b(wins?|awarded|secures?|lands?)\b[^;]{0,40}\b(contracts?|orders?|deal)\b/i],
];
// Not news about what just happened: opinion, previews, recaps of a move, adverts from law firms, questions.
const NOISE = [
  [/\b(class action|shareholder alert|investor alert|investors? who (lost|purchased|suffered)|deadline (alert|reminder)|law (firm|offices?)|llp\b|securities fraud (lawsuit|investigation) (on behalf|against)|lead plaintiff)/i, "law-firm advert"],
  [/^\s*(why|how|what|should|is|are|can|will|could|does|do|did|where|when|which)\b|\?\s*$/i, "question or explainer"],
  [/\b(stocks? to (buy|watch|sell)|top picks?|best stocks?|here'?s (why|what|how)|jim cramer|motley fool|price prediction|if you(?:'d)? (?:had )?invested|better buy|dividend stocks|millionaire)\b/i, "opinion piece"],
  [/\b(preview|ahead of|what to expect|to (report|announce|host|present)|earnings (call )?transcript|conference call|could|might|may|rumou?rs?|reportedly considering)\b/i, "not something that has happened"],
  [/\b(stock|shares)\b[^;]{0,30}\b(today|this week|this year|this month|on (monday|tuesday|wednesday|thursday|friday))\b|\b(flopped|popped|soared|sank|plunged|jumped|tumbled) today\b/i, "recap of a move that already happened"],
];
function readHeadline(title) {
  const t = String(title || "").replace(/\s+/g, " ").trim(); if (t.length < 12) return { tone: 0, cat: null, skip: "too short" };
  const noise = NOISE.find(([re]) => re.test(t)); if (noise) return { tone: 0, cat: null, skip: noise[1] };
  const hits = EVENTS.map(([cat, tone, re]) => { const m = re.exec(t); return m ? { cat, tone, at: m.index } : null; }).filter(Boolean);
  if (!hits.length) return { tone: 0, cat: null, skip: null };
  const up = Math.max(0, ...hits.map((h) => h.tone)), down = Math.min(0, ...hits.map((h) => h.tone));
  if (up && down) { // "beats estimates but cuts guidance": guidance decides, everything else that conflicts is mixed
    const g = hits.find((h) => h.cat === "guidance"); if (!g || hits.some((h) => h.cat === "guidance" && h.tone !== g.tone)) return { tone: 0, cat: hits[0].cat, skip: "mixed news" };
    return { tone: Math.sign(g.tone), cat: "guidance", skip: null, at: g.at };
  }
  const best = hits.sort((a, b) => Math.abs(b.tone) - Math.abs(a.tone))[0];
  return { tone: best.tone, cat: best.cat, skip: null, at: best.at };
}

// ---- which company a headline is about. rows: [symbol, name, sector]
const COMMON = new Set("american general first united national international global digital advanced applied bank energy health public capital financial technologies solutions group systems service services communications pacific atlantic southern western eastern northern royal target gap ball block visa match key dover crown aon best home texas ford host global fox news cooper state church delta southwest progressive universal realty simon hunt smith martin boston kansas illinois lab laboratory charter constellation dominion entergy principal regions republic quest monster corning edison skyworks trade expand edwards federal air allegion nasdaq".split(" "));
const SUFFIX = /,?\s+(inc\.?|incorporated|corp\.?|corporation|co\.?|company|companies|holdings?|plc|ltd\.?|limited|group|n\.?v\.?|s\.?a\.?|the|\(the\)|class [a-c]|\(class [a-c]\))(?=\s|$)/gi;
const quoteRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function companyIndex(rows) {
  const seen = new Set(), out = [];
  for (const [raw, name, sector] of rows) {
    const sym = String(raw).replace(".", "-"); if (seen.has(sym)) continue; seen.add(sym);
    const clean = String(name || "").replace(/\(.*?\)/g, " ").replace(SUFFIX, " ").replace(/[,&]\s*$/, "").replace(/\s+/g, " ").trim(), first = clean.split(" ")[0] || "", names = [];
    if (clean.length >= 3 && !(clean.split(" ").length === 1 && COMMON.has(clean.toLowerCase()))) names.push(clean);
    const short = first.length >= 5 && first !== clean && !COMMON.has(first.toLowerCase()) ? `${quoteRe(first)}(?=['’]s|[,:]|\\s+[a-z]|\\s*$)` : null; // "Intuitive Machines" is not Intuitive Surgical, so a lone first word can't be followed by another name
    // names are matched with their capital letters, so "target" the word is not Target the shop
    out.push({ sym, name, sector: sector || "", names: names.length || short ? new RegExp(`(?<![A-Za-z0-9.])(?:${[...names.map(quoteRe), ...(short ? [short] : [])].join("|")})(?![A-Za-z0-9])`) : null });
  }
  return { list: out, by: new Map(out.map((x) => [x.sym, x])) };
}
const TAG = /\((?:NYSE|NASDAQ|Nasdaq|NYSE American|NasdaqGS|Nasdaq(?:GS|GM|CM)?|NYSE:?)\s*:?\s*([A-Z][A-Z.\-]{0,5})\)|\(([A-Z]{1,5}(?:[.\-][A-Z])?)\)|\$([A-Z]{1,5})\b/g;
// Returns the one company the headline is about, or null when it names none or several.
function companyOf(item, index) {
  const t = String(item.title || ""), found = new Map();
  for (const m of t.matchAll(TAG)) { const s = (m[1] || m[2] || m[3]).replace(".", "-"); if (index.by.has(s)) found.set(s, m.index); }
  if (!found.size) for (const c of index.list) { const m = c.names && c.names.exec(t); if (m) found.set(c.sym, m.index); }
  if (!found.size && item.tag) { for (const m of String(item.tag).matchAll(TAG)) { const s = (m[1] || m[2] || m[3]).replace(".", "-"); if (index.by.has(s)) found.set(s, 0); } }
  if (found.size > 1) { // two share classes of one company are one company
    const names = new Set([...found.keys()].map((s) => index.by.get(s).name.replace(/\(.*?\)/g, "").trim())); if (names.size > 1) return null;
  }
  const first = [...found.entries()].sort((a, b) => a[1] - b[1])[0];
  return first ? { sym: first[0], at: first[1] } : null;
}
// A research firm's own rating changes ("Goldman upgrades Nvidia") are about the second name, which companyOf refuses
// when both are listed companies; "Goldman Sachs downgraded" is about the first. Same for "X to acquire Y".
function judge(item, index) {
  const read = readHeadline(item.title), who = companyOf(item, index);
  if (!who) return { ...read, sym: null };
  if (read.cat === "analyst" && read.at > who.at && /\b(upgrades|downgrades)\b/i.test(item.title)) return { ...read, tone: 0, skip: "names the analyst's firm, not the stock", sym: who.sym };
  return { ...read, sym: who.sym };
}

const NEWS = Object.freeze({ size: 0.1, max: 8, stop: 0.02, take: 0.03, holdMs: 120 * 60_000, freshMs: 10 * 60_000, chase: 0.05, agree: 0.003, limit: 0.005, minSample: 20 });
// Should this judged headline become a trade? quote: { price, prev } with real prices. Returns { side } or { no: reason }.
function newsDecision({ read, item, quote, book, now, paused = {}, day = "" }) {
  if (!read.sym) return { no: "Names no single S&P 500 company" };
  if (read.skip) return { no: `Skipped: ${read.skip}` };
  if (!read.tone) return { no: "Neither clearly good nor bad" };
  if (!Number.isFinite(item.time) || now - item.time > NEWS.freshMs) return { no: "Too old to trade" };
  if (paused[read.cat] && paused[read.cat] > day) return { no: `${read.cat} news is paused after losing money` };
  const side = Math.sign(read.tone), held = book.positions[read.sym];
  if (held && Math.sign(held.shares) === side) return { no: "Already holding it that way" };
  if (held) return { exit: true, side };
  if (book.pending.some((o) => o.sym === read.sym)) return { no: "Order already waiting" };
  if (!quote || !(quote.price > 0)) return { no: "No live price" };
  const move = quote.prev > 0 ? quote.price / quote.prev - 1 : null;
  if (move != null && side * move > NEWS.chase) return { no: `Already moved ${(move * 100).toFixed(1)}%` };
  if (Math.abs(read.tone) < 2 && !(move != null && side * move >= NEWS.agree)) return { no: "Mild news and the price doesn't agree" };
  if (Object.keys(book.positions).length + book.pending.filter((o) => o.weight).length >= NEWS.max) return { no: "Already at 8 positions" };
  return { side };
}
function newsExit(p, price, now) {
  const r = Math.sign(p.shares) * (price / p.entry - 1);
  return r <= -NEWS.stop ? `Stopped out at ${(r * 100).toFixed(1)}%` : r >= NEWS.take ? `Took a ${(r * 100).toFixed(1)}% gain` : now - p.at >= NEWS.holdMs ? "Held two hours" : null;
}
// Kinds of news that lost money after costs over enough trades. trades carry { cat, pnl }.
function losingKinds(trades) {
  const by = {}; for (const t of trades) if (t.pnl != null && t.cat) { const b = (by[t.cat] = by[t.cat] || { n: 0, pnl: 0, wins: 0 }); if (b.n >= 40) continue; b.n++; b.pnl += t.pnl; b.wins += t.pnl > 0; }
  return { by, losing: Object.keys(by).filter((k) => by[k].n >= NEWS.minSample && by[k].pnl < 0) };
}

// ================================================================ the S&P 500 scan
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
function measure(closes) {
  const c = (closes || []).filter((x) => x > 0); if (c.length < 200) return null;
  const last = c.at(-1), m200 = mean(c.slice(-200)), r3 = last / c.at(-64) - 1, r6 = last / c.at(-127) - 1, rets = c.slice(-64).map((x, i, a) => (i ? Math.log(x / a[i - 1]) : 0)).slice(1), m = mean(rets);
  const vol = Math.sqrt(rets.reduce((a, x) => a + (x - m) ** 2, 0) / (rets.length - 1)) * Math.sqrt(252);
  return { last, up: last > m200, r3, r6, vol, score: vol > 0 ? (r3 + r6) / 2 / vol : 0 };
}
// closes: { SYM: [oldest … newest] }; live: { SYM: price } replaces today's value. Best first; only names in an uptrend rank.
function rankStocks(closes, sectors = {}, live = {}) {
  const rows = [];
  for (const [sym, c] of Object.entries(closes)) { if (SAFE.has(sym)) continue; const m = measure(live[sym] > 0 ? [...c, live[sym]] : c); if (m && Number.isFinite(m.score)) rows.push({ sym, sector: sectors[sym] || "", ...m }); }
  const up = rows.filter((r) => r.up && r.score > 0).sort((a, b) => b.score - a.score); up.forEach((r, i) => { r.rank = i + 1; });
  return { rows: up, by: new Map(rows.map((r) => [r.sym, r])), scanned: rows.length };
}
// Keep what still qualifies so small rank changes don't cause trades, then fill the gaps from the top.
function pickStocks(ranking, { slots, volCap = null, held = [], mine = [], banned = new Set() }) {
  const sector = {}, out = [], ok = (r) => r && r.up && !banned.has(r.sym) && (!volCap || r.vol <= volCap);
  const take = (sym, why, capped) => { const r = ranking.by.get(sym); if (out.length >= slots || out.some((x) => x.sym === sym) || !ok(r)) return; if (capped && r.sector && (sector[r.sector] || 0) >= 3) return; sector[r.sector] = (sector[r.sector] || 0) + 1; out.push({ sym, why }); };
  for (const s of mine) take(s, "Your holding, still above its 200-day average", false);
  for (const s of held) { const r = ranking.by.get(s); if (r && r.rank && r.rank <= slots * 4) take(s, `Still ranks #${r.rank} of ${ranking.scanned}`, true); }
  for (const r of ranking.rows) { if (out.length >= slots) break; take(r.sym, `Ranks #${r.rank} of ${ranking.scanned} scanned`, true); }
  return out;
}
// Full target weights. Empty stock slots go to SPY, so the stock share is always the promised one.
function portfolioTarget(bot, picks, safe = {}) {
  const each = bot.stock / bot.slots, w = {}, why = {}, put = (s, x, y) => { if (x > 1e-6) { w[s] = (w[s] || 0) + x; why[s] = y; } };
  for (const p of picks) put(p.sym, each, p.why);
  put("SPY", bot.stock - each * picks.length, "S&P 500 fund fills the empty stock slots");
  const half = safe.IEF && safe.BIL && safe.IEF.r3 > safe.BIL.r3 ? 0.5 : 0;
  put("BIL", (1 - bot.stock) * (1 - half), "Treasury bills for the safe part"); put("IEF", (1 - bot.stock) * half, "7–10 year Treasuries are rising faster than bills");
  return { w, why };
}
const isSafe = (sym) => SAFE.has(sym);
const stockShare = (weights) => Object.entries(weights).reduce((a, [s, x]) => a + (isSafe(s) ? 0 : x), 0);
// What has to trade to get from the current weights to the target. Small drifts inside each part are left alone; when the
// stock share itself is 2 points off, everything goes back to target.
function rebalance(bot, weights, target, { band = 0.02 } = {}) {
  const now = stockShare(weights), off = Math.abs(now - bot.stock) > band, orders = [];
  for (const sym of new Set([...Object.keys(weights), ...Object.keys(target.w)])) {
    const have = weights[sym] || 0, want = target.w[sym] || 0, gap = Math.abs(want - have);
    if (!want && have) orders.push({ sym, weight: 0, why: "No longer selected" });
    else if (want && !have) orders.push({ sym, weight: want, why: target.why[sym] });
    else if (gap >= (off ? 0.0003 : Math.max(0.01, want * 0.35))) orders.push({ sym, weight: want, why: off ? `Stocks were ${(now * 100).toFixed(1)}% of the account; back to ${Math.round(bot.stock * 100)}%` : "Back to its normal size" });
  }
  return { orders, stock: now, off };
}

// A copied portfolio from the owner's page → clean holdings the bot can manage. Never the other way round.
function cleanHoldings(list) {
  const by = new Map(), left = [];
  for (const h of Array.isArray(list) ? list.slice(0, 200) : []) {
    const sym = String((h && h.symbol) || "").trim().toUpperCase().replace(".", "-"), shares = Number(h && h.shares);
    if (!sym || !(shares > 0) || shares > 1e9) continue;
    if (/^[A-Z]{1,5}(-[A-Z])?$/.test(sym)) by.set(sym, (by.get(sym) || 0) + shares); else left.push(sym.slice(0, 24));
  }
  return { holdings: [...by.entries()].slice(0, 60).map(([symbol, shares]) => ({ symbol, shares })), left: [...new Set(left)] };
}

module.exports = { START, BOTS, byId, SAFE, isSafe, NEWS, readHeadline, companyIndex, companyOf, judge, newsDecision, newsExit, losingKinds, measure, rankStocks, pickStocks, portfolioTarget, stockShare, rebalance, cleanHoldings };
