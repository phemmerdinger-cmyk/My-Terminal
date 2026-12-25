"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../doctor-core.js");

const T = (h, m = 0) => Date.UTC(2026, 10, 25, h + 5, m); // ET → UTC
const rs = { start: T(9, 30), end: T(16) };

test("phase follows New York trading hours", () => {
  assert.equal(D.phase({ wd: "Wed", min: 6 * 60 }), "pre");
  assert.equal(D.phase({ wd: "Wed", min: 10 * 60 }), "regular");
  assert.equal(D.phase({ wd: "Wed", min: 17 * 60 }), "after");
  assert.equal(D.phase({ wd: "Sun", min: 10 * 60 }), "closed");
});

test("catches this morning's pre-market baseline bug, and passes the fixed math", () => {
  const now = T(8, 40);
  const wrong = { price: 155.38, marketTime: T(-8), regularSession: rs, preMarket: { price: 147.1, changePct: -10.88, marketTime: T(8, 35) } };
  const bug = D.checkQuote("NVDA", wrong, { now, phase: "pre" });
  assert.equal(bug[0].key, "premarket-baseline"); assert.equal(bug[0].fix, "code"); assert.equal(bug[0].evidence.expected, -5.33);
  const right = { ...wrong, preMarket: { ...wrong.preMarket, changePct: -5.329 } };
  assert.deepEqual(D.checkQuote("NVDA", right, { now, phase: "pre" }), []);
});

test("stale quotes in session heal by clearing the cache", () => {
  const x = D.checkQuote("SPY", { price: 700, marketTime: T(10), regularSession: rs }, { now: T(10, 30), phase: "regular" });
  assert.equal(x[0].key, "quote-stale:SPY"); assert.deepEqual(D.healFor(x[0]), { action: "clear-quote", sym: "SPY" });
});

test("catches a 1D chart that covers only 4 hours, is out of order, or lacks extended bars", () => {
  const now = T(8, 45);
  const short = { extended: true, candles: [{ time: T(4) / 1000, ext: "pre" }, { time: T(8, 44) / 1000, ext: "pre" }] };
  assert.ok(D.checkChart("SPY", short, { now, phase: "pre" }).some((x) => x.key === "chart-24h"));
  const back = { extended: true, candles: [{ time: T(-14) / 1000 }, { time: T(-15) / 1000 }, { time: T(8, 44) / 1000, ext: "pre" }] };
  assert.ok(D.checkChart("SPY", back, { now, phase: "pre" }).some((x) => x.key === "chart-order"));
  const unmarked = { extended: true, candles: [{ time: T(-14) / 1000 }, { time: T(8, 44) / 1000 }] };
  const u = D.checkChart("SPY", unmarked, { now, phase: "pre" }).map((x) => x.key);
  assert.ok(u.includes("chart-ext-mark") && u.includes("chart-no-ext"));
  const good = { extended: true, candles: [{ time: T(-14) / 1000 }, { time: T(-8) / 1000, ext: "post" }, { time: T(8, 44) / 1000, ext: "pre" }] };
  assert.deepEqual(D.checkChart("SPY", good, { now, phase: "pre" }), []);
});

test("4:00 ET, before the first pre-market bar: only 'stale', not a 16 h span or unmarked pre-market (#92, #93)", () => {
  const now = T(4, 0) + 29e3; // Tue 4:00:29 ET; window starts Mon 4:00, newest bar is Mon 19:59 after-hours
  const h = { extended: true, candles: [{ time: T(-20) / 1000, ext: "pre" }, { time: T(-10) / 1000 }, { time: (T(-4) - 60e3) / 1000, ext: "post" }] };
  const keys = D.checkChart("SPY", h, { now, phase: "pre" }).map((x) => x.key);
  assert.deepEqual(keys, ["chart-stale:SPY"]);
});

test("stalled bots restart; repeated bot errors and server 5xx need code", () => {
  const now = T(11);
  const b = D.checkBots({ swingTick: T(10, 40), dayTick: T(10, 59), errors: { swing: Array(5).fill({ t: T(10, 50), e: "boom" }) } }, { now, phase: "regular", awake: true });
  assert.deepEqual(b.map((x) => x.key), ["bot-swing-stalled", "bot-errors:swing"]);
  assert.deepEqual(D.healFor(b[0]), { action: "restart-swing" }); assert.equal(D.healFor(b[1]), null);
  const s = D.checkServer([1, 2, 3].map(() => ({ t: T(10, 55), path: "/api/history", status: 502, msg: "no data" })), { now });
  assert.equal(s[0].key, "server-5xx:/api/history"); assert.equal(s[0].fix, "code");
  assert.deepEqual(D.checkServer([{ t: T(10, 55), path: "/api/x", status: 500 }], { now }), []);
});

test("browser errors group by message; issues have stable titles", () => {
  const c = D.checkClient([{ t: T(10), kind: "js", msg: "x is not defined", page: "desk#data" }, { t: T(10, 1), kind: "js", msg: "x is not defined", page: "desk#data" }], { now: T(10, 5) });
  assert.equal(c.length, 1); assert.match(c[0].text, /×2/);
  const i = D.issueFor({ ...c[0], first: T(10) });
  assert.ok(i.title.startsWith(`[doctor] ${c[0].key}:`)); assert.deepEqual(i.labels, ["doctor"]); assert.match(i.body, /npm test/);
  assert.deepEqual(D.checkAi({ on: true, lastError: "503" }).map((x) => D.healFor(x).action), ["repick-ai-model"]);
});

test("client checks: a one-off 502/503/504 (server restarting after a deploy) is not filed; repeats and real errors are", () => {
  const T = (m) => Date.parse("2026-12-04T04:00:00Z") + m * 60e3, now = T(30);
  const api = (msg, m) => ({ t: T(m), kind: "api", msg, page: "desk#portfolio" });
  // issues #84-#86: one 502 each from /api/news, /api/quotes, /api/sync right after a push redeployed the site
  assert.deepEqual(D.checkClient([api("502 from /api/sync", 19), api("502 from /api/news", 19), api("503 from /api/quotes", 19)], { now }), []);
  const rep = D.checkClient([api("502 from /api/sync", 10), api("502 from /api/sync", 15), api("502 from /api/sync", 20)], { now });
  assert.equal(rep.length, 1); assert.match(rep[0].text, /×3/);
  assert.equal(D.checkClient([api("500 from /api/sync", 19)], { now }).length, 1); // app errors still filed on first sight
  assert.equal(D.checkClient([api("404 from /api/x", 19)], { now }).length, 1);
});

test("intent checks: a bot that runs but doesn't do its job is reported, with the owner's expectations", () => {
  const now = Date.parse("2026-12-01T18:30:00Z"), day = 864e5; // Tue 1:30 PM ET
  const base = { now, phase: "regular", today: "2026-12-01", etMin: 13 * 60 + 30 };
  const keys = (s, o) => D.checkIntent({ ...base, ...s }, o).map((x) => x.key);
  // quiet bots: Quant last traded 7 days ago (5 weekdays) > 4; day trader traded yesterday
  const s = { quant: { start: now - 30 * day, lastTrade: now - 7 * day }, day: { start: now - 30 * day, lastTrade: now - day, barsOk: 500, barsFail: 3, scans: 200 } };
  assert.deepEqual(keys(s), ["intent-quant-quiet"]);
  assert.deepEqual(keys(s, { quant: { maxQuietWeekdays: 10 } }), [], "the owner can loosen an expectation");
  // day trader scanning but getting no price bars during market hours = a real bug for the fixer
  const nb = D.checkIntent({ ...base, day: { start: now - day, lastTrade: now - day, barsOk: 0, barsFail: 40, scans: 120 } });
  assert.equal(nb[0].key, "intent-day-no-bars"); assert.equal(nb[0].fix, "code");
  // quant: planned rebalance from yesterday still pending during today's session; a stored error
  assert.ok(keys({ quant: { start: now - day, lastTrade: now - day, pending: { executeDay: "2026-11-30" }, lastError: "Missed window" } }).includes("intent-quant-missed"));
  assert.ok(keys({ quant: { start: now - day, lastTrade: now, lastError: "x" } }).includes("intent-quant-error"));
  // all cash outside risk-off
  assert.ok(keys({ quant: { start: now - 5 * day, lastTrade: now, cashPct: 97, regime: "Risk-on" } }).includes("intent-quant-cash"));
  assert.ok(!keys({ quant: { start: now - 5 * day, lastTrade: now, cashPct: 97, regime: "Risk-off" } }).includes("intent-quant-cash"));
  // the Spider sitting on a queue for an hour on duty; a mostly-failing data source; a second live server
  assert.ok(keys({ spider: { queue: 5, idleMin: 75, onDuty: true } }).includes("intent-spider-stuck"));
  assert.ok(!keys({ spider: { queue: 5, idleMin: 75, onDuty: false } }).includes("intent-spider-stuck"));
  assert.deepEqual(keys({ sources: [{ name: "SEC EDGAR", ok: 22, fail: 62 }, { name: "Yahoo", ok: 99, fail: 1 }] }), ["intent-source:SEC EDGAR"]);
  const two = D.checkIntent({ ...base, otherServer: { host: "my-terminal-28tq.onrender.com", ageMin: 3 } });
  assert.equal(two[0].key, "intent-two-servers"); assert.match(two[0].text, /onrender/);
  // the shared risk desk locked after a drawdown: every bot is blocked until the owner reviews it
  const lk = D.checkIntent({ ...base, desk: { mode: "locked", reason: "Desk drawdown lock — owner review required" } });
  assert.equal(lk[0].key, "intent-desk-locked"); assert.match(lk[0].text, /Review drawdown lock/);
  assert.deepEqual(D.checkIntent({ ...base, desk: { mode: "armed" } }), []);
  // outside market hours nothing about bars is said
  assert.deepEqual(D.checkIntent({ ...base, phase: "closed", day: { start: now - day, lastTrade: now, barsOk: 0, scans: 0 } }), []);
});

test("a restart of the same server is not 'another server'; a different host still is", () => {
  const now = Date.parse("2026-12-02T17:40:00Z"), me = { id: "new", host: "marketdesk.duckdns.org", now };
  assert.equal(D.otherServer({ id: "old", host: "marketdesk.duckdns.org", at: now - 8 * 60e3 }, me), null, "own earlier process after a restart");
  assert.equal(D.otherServer({ id: "old", host: "MarketDesk.duckdns.org", at: now - 60e3 }, me), null, "host compare ignores case");
  assert.equal(D.otherServer({ id: "new", host: "x.onrender.com", at: now - 60e3 }, me), null, "own heartbeat");
  assert.equal(D.otherServer({ id: "r", host: "my-terminal-28tq.onrender.com", at: now - 20 * 60e3 }, me), null, "stale heartbeat");
  const other = D.otherServer({ id: "r", host: "my-terminal-28tq.onrender.com", at: now - 3 * 60e3 }, me);
  assert.equal(other.host, "my-terminal-28tq.onrender.com"); assert.ok(Math.abs(other.ageMin - 3) < 1e-9);
});

test("day-trader counters after a restart count from 0, not from the first check", () => {
  const first = D.dayBase(null, "2026-12-02", { barsOk: 89, barsFail: 0, scans: 7 });
  assert.deepEqual(first, { day: "2026-12-02", barsOk: 0, barsFail: 0, scans: 0 }, "this process's own scans today count");
  assert.equal(D.dayBase(first, "2026-12-02", { barsOk: 200, barsFail: 1, scans: 30 }), first, "same day keeps the baseline");
  assert.deepEqual(D.dayBase(first, "2026-12-03", { barsOk: 200, barsFail: 1, scans: 30 }), { day: "2026-12-03", barsOk: 200, barsFail: 1, scans: 30 }, "a new day starts from yesterday's totals");
  // with the 0 baseline, 7 scans since the restart do not read as "hasn't scanned today"
  const now = Date.parse("2026-12-02T17:40:00Z"), b = first;
  const f = D.checkIntent({ now, phase: "regular", today: "2026-12-02", etMin: 760, day: { start: now - 864e5, lastTrade: now, barsOk: 89 - b.barsOk, barsFail: 0, scans: 7 - b.scans } });
  assert.ok(!f.some((x) => x.key === "intent-day-not-scanning"));
});

test("a failed request in the health log names the path but never the query string", async () => {
  const { createHealth, pathOf } = require("../data/health.js");
  assert.equal(pathOf("https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json?token=abc"), " · /api/xbrl/companyfacts/CIK0000320193.json");
  assert.equal(pathOf("https://finnhub.io/"), "");
  const H = createHealth(() => 1000), f = H.track(async () => ({ ok: false, status: 400 }), (u) => u);
  await f("https://data.sec.gov/submissions/CIK000000null.json?key=secret");
  const e = H.view().errors[0];
  assert.equal(e.source, "SEC EDGAR"); assert.equal(e.error, "HTTP 400 · /submissions/CIK000000null.json"); assert.ok(!/secret/.test(e.error));
});

test("the GitHub token box accepts only real-looking GitHub tokens", () => {
  const fine = "github_pat_" + "A1b2_".repeat(12), classic = "ghp_" + "x9".repeat(18);
  assert.equal(D.githubTokenShape("  " + fine + "\n"), fine, "trimmed fine-grained token");
  assert.equal(D.githubTokenShape(classic), classic);
  for (const bad of ["", null, "github_pat_short", "hello world", "8308-3226", fine + " extra", "sk-ant-api03-" + "x".repeat(40)]) assert.equal(D.githubTokenShape(bad), null, String(bad));
});

test("a quiet day trader's finding shows where its ideas stopped, last 5 days", () => {
  const now = Date.parse("2026-12-16T15:00:00Z"), days = Array.from({ length: 7 }, (_, i) => ({ d: "2026-12-" + (10 + i), orbSignals: 2, queued: 2, expired: 2, trades: 0 }));
  const recent = D.dayFunnel([...days, null], "vwap");
  assert.equal(recent.days.length, 5); assert.equal(recent.strategy, "vwap");
  assert.deepEqual(recent.days[4], { day: "2026-12-16", signals: 2, queued: 2, expired: 2, riskBlocked: 0, ownerSkipped: 0, coachSkipped: 0, trades: 0, halted: false });
  const x = D.checkIntent({ now, phase: "closed", day: { start: now - 30 * 864e5, lastTrade: now - 6 * 864e5, recent } }).find((f) => f.key === "intent-day-quiet");
  assert.deepEqual(x.evidence.recent, recent);
});
