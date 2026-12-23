// The news trader and the three portfolio bots: rules, books, and that nothing trades on a missing or older price.
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../auto-bots-core.js");
const { createAutoBots } = require("../auto-bots-runner.js");
const { createHeadlines, FEEDS } = require("../web/live-headlines.js");
const DM = require("../deploy-mode-core.js");

const ROWS = [["NVDA", "Nvidia", "Tech"], ["PFE", "Pfizer", "Health"], ["TGT", "Target Corporation", "Staples"], ["ISRG", "Intuitive Surgical", "Health"], ["MS", "Morgan Stanley", "Financials"], ["GOOGL", "Alphabet Inc. (Class A)", "Comm"], ["GOOG", "Alphabet Inc. (Class C)", "Comm"], ["BRK.B", "Berkshire Hathaway", "Financials"], ["GS", "Goldman Sachs", "Financials"], ["AAA", "Aaacorp", "Tech"], ["BBB", "Bbbcorp", "Energy"], ["CCC", "Ccccorp", "Tech"]];
const idx = C.companyIndex(ROWS), j = (title, tag) => C.judge({ title, tag }, idx);

test("headlines: clear events score, direction is right", () => {
  for (const [t, sym, tone, cat] of [["Nvidia beats third-quarter estimates", "NVDA", 2, "earnings"], ["Pfizer misses revenue expectations", "PFE", -2, "earnings"], ["Nvidia raises full-year guidance", "NVDA", 2, "guidance"],
    ["Pfizer cuts 2027 outlook on weak demand", "PFE", -2, "guidance"], ["Pfizer wins FDA approval for its new drug", "PFE", 2, "product"], ["Nvidia upgraded to buy at KBW", "NVDA", 1, "analyst"], ["SEC charges Pfizer over disclosures", "PFE", -2, "legal"]]) {
    const r = j(t); assert.deepEqual([r.sym, r.tone, r.cat], [sym, tone, cat], t);
  }
});
test("headlines: a beat with a guidance cut is bad news; other conflicts are left alone", () => {
  assert.equal(j("Nvidia beats estimates but cuts full-year guidance").tone, -1);
  assert.equal(j("Nvidia upgraded to buy as it misses revenue estimates").tone, 0);
});
test("headlines: opinion, questions, recaps, previews and law-firm adverts are never traded", () => {
  for (const t of ["Why Nvidia beat estimates", "Is Nvidia cut its outlook a buying chance?", "SHAREHOLDER ALERT: law firm says Pfizer fraud charges, class action deadline", "Pfizer stock plunged today after it cuts guidance", "3 stocks to buy as Nvidia raises guidance", "Nvidia could raise its guidance", "Nvidia preview: will results top estimates"])
    assert.ok(j(t).skip, t);
});
test("headlines: names one company or none", () => {
  assert.equal(j("Intuitive Machines raises full-year guidance").sym, null, "not Intuitive Surgical");
  assert.equal(j("Vera to speak at J.P. Morgan Healthcare Conference").sym, null);
  assert.equal(j("Company raises sales target for the year").sym, null, "target the word");
  assert.equal(j("Nvidia and Pfizer raise guidance").sym, null, "two companies");
  assert.equal(j("Alphabet beats estimates").sym, "GOOGL", "two share classes are one company");
  assert.equal(j("Small drugmaker gets FDA approval", "RICHMOND -- Smallco (NASDAQ: PFE) today said").sym, "PFE", "ticker in the release text");
  assert.equal(j("Goldman Sachs upgrades chip stock").tone, 0, "the firm giving the rating isn't the news");
});

const NOW = Date.UTC(2026, 11, 23, 15, 0), item = { title: "x", time: NOW - 60_000 }, book = () => ({ positions: {}, pending: [] });
const decide = (o) => C.newsDecision({ read: { sym: "NVDA", tone: 2, cat: "earnings" }, item, quote: { price: 101, prev: 100 }, book: book(), now: NOW, ...o });
test("news decisions: old, chased, unconfirmed, paused and priceless news is refused with a reason", () => {
  assert.equal(decide({}).side, 1); assert.equal(decide({ read: { sym: "NVDA", tone: -2, cat: "legal" } }).side, -1);
  assert.match(decide({ item: { time: NOW - 11 * 60_000 } }).no, /old/); assert.match(decide({ item: { time: null } }).no, /old/);
  assert.match(decide({ quote: { price: 106, prev: 100 } }).no, /moved/); assert.match(decide({ quote: null }).no, /price/);
  assert.match(decide({ read: { sym: "NVDA", tone: 1, cat: "analyst" }, quote: { price: 99, prev: 100 } }).no, /agree/); assert.equal(decide({ read: { sym: "NVDA", tone: 1, cat: "analyst" } }).side, 1);
  assert.match(decide({ paused: { earnings: "2026-12-30" }, day: "2026-12-23" }).no, /paused/);
  assert.equal(decide({ book: { positions: { NVDA: { shares: -5 } }, pending: [] } }).exit, true);
});
test("news exits: stop, target and time, long and short", () => {
  const p = { shares: 10, entry: 100, at: NOW };
  assert.match(C.newsExit(p, 97.9, NOW), /Stopped/); assert.match(C.newsExit(p, 103.1, NOW), /gain/); assert.equal(C.newsExit(p, 101, NOW), null); assert.match(C.newsExit(p, 101, NOW + 3 * 3600e3), /two hours/);
  assert.match(C.newsExit({ ...p, shares: -10 }, 102.1, NOW), /Stopped/);
});
test("a kind of news is judged a loser only after 20 closed trades", () => {
  const t = (n, pnl) => Array.from({ length: n }, () => ({ cat: "deal", pnl }));
  assert.deepEqual(C.losingKinds(t(19, -5)).losing, []); assert.deepEqual(C.losingKinds(t(20, -5)).losing, ["deal"]); assert.deepEqual(C.losingKinds(t(30, 5)).losing, []);
});

const path = (drift, n = 251, wig = 0.01) => Array.from({ length: n }, (_, i) => 100 * Math.exp(drift * i + wig * Math.sin(i)));
test("scan: only uptrends rank, risk-adjusted, and short histories are left out", () => {
  const r = C.rankStocks({ A: path(0.002), B: path(0.001), D: path(-0.002), E: path(0.002, 100), BIL: path(0.0001) });
  assert.deepEqual(r.rows.map((x) => x.sym), ["A", "B"]); assert.equal(r.scanned, 3);
});
test("picks: keeps the owner's names, holds through small rank changes, caps sectors, respects bans", () => {
  const closes = Object.fromEntries("ABCDEFGH".split("").map((s, i) => [s, path(0.003 - i * 0.0002)])), sec = { A: "T", B: "T", C: "T", D: "T", E: "X" }, r = C.rankStocks(closes, sec);
  assert.deepEqual(C.pickStocks(r, { slots: 4 }).map((x) => x.sym), ["A", "B", "C", "E"]);
  assert.equal(C.pickStocks(r, { slots: 2, mine: ["H"] })[0].sym, "H"); assert.equal(C.pickStocks(r, { slots: 2, held: ["F"] })[0].sym, "F");
  assert.ok(!C.pickStocks(r, { slots: 8, banned: new Set(["A"]) }).some((x) => x.sym === "A"));
});
test("targets: always the promised split, even with too few stocks", () => {
  for (const bot of C.BOTS.filter((b) => b.stock)) for (const n of [0, 3, bot.slots]) {
    const { w } = C.portfolioTarget(bot, "ABCDEFGHIJKL".split("").slice(0, n).map((sym) => ({ sym, why: "" })));
    assert.ok(Math.abs(C.stockShare(w) - bot.stock) < 1e-9); assert.ok(Math.abs(Object.values(w).reduce((a, x) => a + x, 0) - 1) < 1e-9);
  }
});
test("rebalance: small drift is left alone; 2 points off puts every stock back", () => {
  const bot = C.byId("pf-aggressive"), t = C.portfolioTarget(bot, "ABCDEFGHIJKL".split("").map((sym) => ({ sym, why: "" })));
  assert.equal(C.rebalance(bot, t.w, t).orders.length, 0);
  const low = Object.fromEntries(Object.entries(t.w).map(([s, x]) => [s, C.isSafe(s) ? x + 0.022 : x * (0.778 / 0.8)])), r = C.rebalance(bot, low, t);
  assert.ok(r.off); assert.equal(r.orders.length, 13);
});
test("linked holdings are cleaned: stocks and funds only, duplicates merged", () => {
  const r = C.cleanHoldings([{ symbol: "aapl", shares: 1 }, { symbol: "AAPL", shares: "2" }, { symbol: "BRK.B", shares: 1 }, { symbol: "BTC-USD", shares: 1 }, { symbol: "X", shares: -1 }, null]);
  assert.deepEqual(r.holdings, [{ symbol: "AAPL", shares: 3 }, { symbol: "BRK-B", shares: 1 }]); assert.deepEqual(r.left, ["BTC-USD"]);
});

// ---- the runner on a simulated clock
function rig() {
  const w = { T: Date.UTC(2026, 11, 23, 15, 0), min: 600, day: "2026-12-23", trading: true, news: [], px: { AAA: 100, BBB: 50, CCC: 20, NVDA: 200, PFE: 30, SPY: 700, BIL: 91, IEF: 95, "^GSPC": 7000, "BRK-B": 500 }, lag: 0, saved: null, fail: false };
  const store = { get: async () => null, set: async (_, v) => { if (w.fail) throw new Error("disk"); w.saved = structuredClone(v); } };
  w.bots = createAutoBots({ store, now: () => w.T, clock: () => ({ day: w.day, min: w.min, trading: w.trading, close: 960 }), prevSession: () => "2026-12-22", rows: () => ROWS, news: async () => w.news,
    print: async (s) => (w.px[s] ? { price: w.px[s], at: w.T - w.lag } : null), quotes: async (l) => Object.fromEntries(l.map((s) => [s, { price: w.px[s], prev: w.px[s] }])),
    closes: async (l) => Object.fromEntries(l.map((s, i) => [s, path(0.001 + i * 1e-5).map((x) => x * (w.px[s] || 10) / 130)])) });
  w.step = async (n = 1, ms = 5000) => { for (let i = 0; i < n; i++) { w.T += ms; await w.bots.tick(); } };
  w.bot = async (id) => (await w.bots.view()).traders.find((t) => t.id === id);
  return w;
}
test("runner: portfolios reach their split and keep it after a crash", async () => {
  const w = rig(); for (const s of ["TGT", "ISRG", "MS", "GOOGL", "GOOG", "GS"]) w.px[s] = 100; await w.step(60);
  for (const [id, x] of [["pf-aggressive", 0.8], ["pf-average", 0.5], ["pf-safety", 0.2]]) assert.ok(Math.abs((await w.bot(id)).stockShare - x) < 0.02, id);
  for (const s of Object.keys(w.px)) if (!["BIL", "IEF", "^GSPC"].includes(s)) w.px[s] *= 0.7;
  await w.step(60); for (const [id, x] of [["pf-aggressive", 0.8], ["pf-average", 0.5], ["pf-safety", 0.2]]) assert.ok(Math.abs((await w.bot(id)).stockShare - x) <= 0.0205, id);
  assert.ok(Object.values(w.saved.books).every((b) => b.cash > -1), "never borrows");
});
test("runner: news trades fill only on a price printed after the decision, then exit at the stop", async () => {
  const w = rig(); await w.step(1); w.news = [{ id: "1", title: "Nvidia beats third-quarter estimates", source: "Test", link: "https://example.com", time: w.T }]; w.lag = 60_000;
  await w.step(8); let b = await w.bot("news-wire"); assert.equal(b.positions.length, 0); assert.equal(b.pending.length, 1);
  w.lag = 0; await w.step(1); b = await w.bot("news-wire"); assert.equal(b.positions[0].sym, "NVDA"); assert.ok(Math.abs(b.positions[0].value - 3000) < 5);
  assert.equal(w.bots.latest().items[0].result, "Buying"); assert.ok(w.bots.watch().includes("NVDA"));
  w.px.NVDA = 195; await w.step(3); b = await w.bot("news-wire"); assert.equal(b.positions.length, 0); assert.ok(b.log[0].pnl < 0); assert.match(b.log[0].why, /Stopped/);
  await w.step(20); assert.equal((await w.bot("news-wire")).trades, 2, "the same headline is never traded twice");
});
test("runner: while trading is paused it reads news but opens nothing, and positions close before 8 PM", async () => {
  const w = rig(); await w.step(1); w.news = [{ id: "1", title: "Pfizer cuts full-year guidance", source: "T", link: "https://example.com", time: w.T }]; await w.step(6);
  assert.ok((await w.bot("news-wire")).positions[0].shares < 0); w.min = 1186; await w.step(3); assert.equal((await w.bot("news-wire")).positions.length, 0);
  w.min = 1230; w.news = [{ id: "2", title: "Nvidia raises full-year guidance", source: "T", link: "https://example.com", time: w.T }]; await w.step(6);
  assert.match(w.bots.latest().items.find((i) => i.sym === "NVDA").result, /paused/); assert.equal((await w.bot("news-wire")).pending.length, 0);
});
test("runner: the evening review runs once, after the day's scan", async () => {
  const w = rig(); await w.step(20); w.min = 1210; await w.step(30); const v = await w.bots.view(); assert.equal(v.review.day, "2026-12-23"); assert.match(v.review.lines[0], /Scanned/); assert.equal(v.review.bots.length, 4);
});
test("runner: bad news removes a holding from the portfolio bots", async () => {
  const w = rig(); for (const s of ["TGT", "ISRG", "MS", "GOOGL", "GOOG", "GS"]) w.px[s] = 100; await w.step(60); assert.ok((await w.bot("pf-aggressive")).positions.some((p) => p.sym === "PFE"));
  w.news = [{ id: "1", title: "SEC charges Pfizer over disclosures", source: "T", link: "https://example.com", time: w.T }]; await w.step(40);
  assert.ok(!(await w.bot("pf-aggressive")).positions.some((p) => p.sym === "PFE"));
});
test("runner: linking copies a portfolio at real prices and rejects one without prices", async () => {
  const w = rig(); const r = await w.bots.link("pf-average", { name: "Mine", holdings: [{ symbol: "NVDA", shares: 10 }, { symbol: "NOPE", shares: 5 }] });
  assert.deepEqual([r.start, r.copied, r.left], [2000, 1, ["NOPE"]]); const b = await w.bot("pf-average"); assert.equal(b.value, 2000); assert.equal(b.link.name, "Mine");
  await w.step(60); assert.ok((await w.bot("pf-average")).positions.some((p) => p.sym === "NVDA"), "kept while it trends up");
  await assert.rejects(w.bots.link("pf-average", { holdings: [{ symbol: "NOPE", shares: 5 }] }), /live price/); await assert.rejects(w.bots.link("news-wire", { holdings: [] }), /portfolio/);
});
test("runner: a failed save never leaves a trade half recorded", async () => {
  const w = rig(); await w.step(1); w.fail = true; await w.step(30); assert.equal((await w.bot("pf-aggressive")).trades, 0); w.fail = false; await w.step(40); assert.ok((await w.bot("pf-aggressive")).trades > 0);
});
test("headline feeds: https only, one failing feed doesn't stop the rest, all failing is an error", async () => {
  assert.ok(FEEDS.every((f) => f.url.startsWith("https://")));
  const H = createHeadlines({ symbols: () => ["A"], now: () => NOW, read: async (u) => { if (/cnbc/.test(u)) throw new Error("HTTP 500"); return [{ title: "Hello there", link: "https://a.com", summary: "", time: NOW + 5000 }, { title: "Bad link", link: "javascript:1", time: NOW }, { title: "Ancient", link: "https://a.com", time: NOW - 9e8 }]; } });
  const got = await H.poll(); assert.deepEqual(got.map((x) => x.title), ["Hello there"]); assert.equal(got[0].time, NOW); assert.ok(H.status().some((s) => s.error));
  await assert.rejects(createHeadlines({ symbols: () => ["A"], read: async () => { throw new Error("x"); } }).poll());
});
test("the new routes are owner-only, and Bot HQ can only read them", () => {
  for (const p of ["/api/auto-bots", "/api/latest-news"]) { assert.equal(DM.hqAccess({ path: p, owner: false }), "deny"); assert.equal(DM.hqAccess({ path: p, owner: true }), "proxy"); assert.ok(DM.isRemoteRoute(p)); }
  assert.equal(DM.hqAccess({ path: "/api/auto-bots/link", method: "POST", owner: true }), "notfound");
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../server.js"), "utf8"), pub = /const PUBLIC_API = new Set\(\[([\s\S]*?)\]\)/.exec(src)[1];
  assert.ok(!/auto-bots|latest-news/.test(pub));
});
