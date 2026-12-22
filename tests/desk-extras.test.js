// My day, menu grouping, decision journal, economic calendar, encrypted secrets and compressed storage. No network.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const N = require("../public/nav-core.js"), C = require("../public/my-day-core.js"), J = require("../public/journal-core.js"), E = require("../econ-calendar-core.js"), B = require("../secret-box-core.js");
const { createStore } = require("../web/store.js");

test("menu: related pages fold into one entry, every page stays reachable", () => {
  const items = [["research", "Stock Research"], ["fin", "Financials"], ["dcf", "DCF"], ["quant", "Quant Lab"], ["backtest", "Backtest"], ["studio-strategies", "S"], ["studio-quant", "Q"]];
  const m = N.menu(items);
  assert.deepEqual(m.map((x) => x.label), ["Stock Research", "Financials & DCF", "Quant & Backtests"]);
  assert.deepEqual(m.flatMap((x) => x.pages).sort(), items.map(([k]) => k).sort());
  assert.deepEqual(N.tabs("dcf", items).map((t) => [t.key, t.on]), [["fin", false], ["dcf", true]]);
  assert.deepEqual(N.tabs("research", items), []);
  assert.deepEqual(N.tabs("nyse", [["nyse", "Heatmap"]]), [], "no tab row for a page on its own");
});
test("my day: totals leave out unpriced holdings and add up across portfolios", () => {
  const s = C.summary([{ holdings: [{ symbol: "AAPL", shares: 2 }] }, { holdings: [{ symbol: "AAPL", shares: 1 }, { symbol: "ZZZ", shares: 5 }] }], { AAPL: { price: 110, change: 10, changePct: 10 }, ZZZ: { error: true } });
  assert.equal(s.value, 330); assert.equal(s.day, 30); assert.equal(+s.dayPct.toFixed(2), 10); assert.equal(s.unpriced, 1);
  assert.equal(C.summary([{ holdings: [{ symbol: "ZZZ", shares: 5 }] }], {}).day, null, "no price → no number");
  const t = Date.parse("2026-12-22T15:00:00Z"), ev = [{ t: t + 3600e3, impact: "low", title: "x" }, { t: t + 864e5, impact: "high", title: "CPI" }];
  assert.deepEqual([C.releases(ev, t).today, C.releases(ev, t).day], [false, "2026-12-23"]);
  assert.deepEqual(C.alerts([{ symbol: "A", price: 120 }, { symbol: "B", price: 101 }, { symbol: "C", price: 5, hit: 1 }], { A: { price: 100 }, B: { price: 100 } }).map((a) => a.symbol), ["C", "B", "A"]);
});
test("journal: needs a reason and an exit, and works out results for buys and shorts", () => {
  const ok = { symbol: "nvda", dir: "long", entry: "100", stop: "90", target: "130", why: "Data center demand is growing", confidence: "4" };
  assert.match(J.make({ ...ok, why: "" }).error, /reason/); assert.match(J.make({ ...ok, stop: "" }).error, /prove you wrong/); assert.match(J.make({ ...ok, stop: "110" }).error, /below/);
  const { entry } = J.make(ok, 1000); assert.equal(entry.symbol, "NVDA"); assert.equal(J.planRatio(entry), 3);
  const long = J.close(entry, { exit: "110", followed: "yes" }).entry; assert.equal(long.closed.ret, 10);
  const short = J.close(J.make({ ...ok, dir: "short", stop: "110", target: "70" }, 1000).entry, { exit: "110", followed: "no" }).entry; assert.equal(short.closed.ret, -10);
  const s = J.stats([long, short, entry]); assert.deepEqual([s.open, s.closed, s.winRate, s.followed.avg, s.broke.avg, s.enough], [1, 2, 50, 10, -10, false]);
  assert.match(J.close({ ...entry, entry: null }, { exit: "5" }).error, /entry price/);
});
test("journal: suggests only My Trader opening fills that aren't written up", () => {
  const tr = [{ id: 3, side: "SELL", sym: "AMD", price: 12, t: 30 }, { id: 2, side: "SHORT", sym: "F", price: 9, t: 20 }, { id: 1, side: "BUY", sym: "AMD", price: 10, t: 10 }];
  assert.deepEqual(J.unlogged(tr, [{ tradeId: 2 }]).map((t) => t.id), [1]);
  assert.equal(J.exitFill(tr, { symbol: "AMD", dir: "long", at: 10 }).price, 12); assert.equal(J.exitFill(tr, { symbol: "F", dir: "short", at: 20 }), null);
});
const T = Date.parse("2026-12-10T13:30:00Z");
test("calendar: keeps U.S. rows, freezes the forecast at release time, captures the first actual only", () => {
  const feed = [{ title: "Core CPI m/m", country: "USD", date: "2026-12-10T08:30:00-05:00", impact: "High", forecast: "0.3%", previous: "0.2%" }, { title: "CPI m/m", country: "CAD", date: "2026-12-10T08:30:00-05:00", impact: "High" }, { title: "Bank Holiday", country: "USD", date: "2026-12-25T00:00:00-05:00", impact: "Holiday" }];
  let ev = E.merge([], E.parseFeed(feed), T - 1e6); assert.equal(ev.length, 1);
  ev = E.merge(ev, [{ ...ev[0], forecast: "0.4%" }], T - 1); assert.equal(ev[0].forecast, "0.4%");
  ev = E.merge(ev, [{ ...ev[0], forecast: "0.9%" }], T + 1); assert.equal(ev[0].forecast, "0.4%", "no rewriting after the release");
  const rows = [["2026-10-01", 300], ["2026-11-01", 300.6]];
  assert.equal(E.fill(ev, { CORECPI: rows }, T - 1)[0].actual, undefined, "nothing before the release");
  const done = E.fill(ev, { CORECPI: rows }, T + 6e4)[0]; assert.deepEqual([done.actual, done.surprise, done.actualSrc], [0.2, -0.2, "BLS"]);
  assert.equal(E.fill([done], { CORECPI: [["2026-10-01", 300], ["2026-11-01", 303]] }, T + 9e4)[0].actual, 0.2, "revisions don't overwrite it");
});
test("calendar: no matching month or forecast → no invented number", () => {
  const e = { id: "a", t: T, title: "Non-Farm Employment Change", forecast: "", impact: "high" };
  assert.equal(E.fill([e], { PAYROLLS: [["2026-09-01", 1], ["2026-10-01", 2]] }, T + 1)[0].actual, undefined);
  const f = E.fill([e], { PAYROLLS: [["2026-10-01", 159000], ["2026-11-01", 159175]] }, T + 1)[0]; assert.deepEqual([f.actual, f.unit, f.surprise], [175, "K", null]);
  assert.equal(E.ruleFor("ISM Manufacturing PMI"), null);
  assert.deepEqual(["0.3%", "175K", "1.2M", "", "-0.1%"].map(E.num), [0.3, 175, 1200, null, -0.1]);
});
test("stored secrets are encrypted, and a wrong key or edited value fails", () => {
  const x = B.seal('{"access":"tok-123"}', "pw"); assert.ok(B.isSealed(x) && !x.includes("tok-123"));
  assert.equal(B.open(x, "pw"), '{"access":"tok-123"}'); assert.throws(() => B.open(x, "other")); assert.throws(() => B.open(x.slice(0, -6) + "AAAAAA", "pw")); assert.throws(() => B.seal("a", ""));
});
test("storage: large research memory is compressed, reads back the same, and old plain values still load", async () => {
  const kv = new Map(), fetchImpl = async (u, o = {}) => { const [, op, k] = new URL(u).pathname.split("/"); if (op === "set") { kv.set(k, o.body); return { ok: true }; } return { ok: true, json: async () => ({ result: kv.get(k) ?? null }) }; };
  const s = createStore({ url: "http://x", token: "t", dir: fs.mkdtempSync(path.join(os.tmpdir(), "md-")), fetchImpl });
  const big = Array.from({ length: 9000 }, (_, i) => ({ id: i, headline: "Company " + i + " reported quarterly results above estimates", sources: ["https://example.com/" + i], n: i * 7919 % 10007 }));
  assert.ok(JSON.stringify(big).length > 1_100_000);
  await s.set("disc", big); assert.ok([...kv.values()][0].length < 900_000); assert.deepEqual(await s.get("disc"), big);
  await s.set("small", { a: 1 }); assert.equal(kv.get("pft%3Aweb%3Av1%3Asmall"), '{"a":1}');
  kv.set("pft%3Aweb%3Av1%3Aold", '{"b":2}'); assert.deepEqual(await s.get("old"), { b: 2 });
});
test("no password material is in the public code", () => {
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8"), /SITE_CHECK = "[0-9a-f]{64}"/);
});
test("the portfolio's sector lookup isn't replaced by a second function of the same name", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  assert.equal((html.match(/function sectorOf\(/g) || []).length, 1);
  assert.ok(html.lastIndexOf('rel="stylesheet"') < html.indexOf("</head>") || html.indexOf("/layout.css") > html.indexOf("/desk-extras.css"), "layout.css loads last");
});
