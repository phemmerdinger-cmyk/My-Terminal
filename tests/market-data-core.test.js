const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../market-data-core.js");

test("the gate limits concurrency, spaces calls and backs off after a 429", async () => {
  let t = 0; const slept = [];
  const g = M.createGate({ concurrency: 2, minGapMs: 100, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
  let active = 0, peak = 0;
  const job = () => g.run(async () => { active++; peak = Math.max(peak, active); await Promise.resolve(); active--; return 1; });
  await Promise.all([job(), job(), job(), job()]);
  assert.ok(peak <= 2, "never more than 2 at once");
  assert.ok(slept.every((ms) => ms > 0) && slept.length >= 3, "calls are spaced out");
  await assert.rejects(g.run(async () => { throw new Error("HTTP 429 for https://query1.finance.yahoo.com/x"); }));
  assert.ok(g.stats().coolingDownMs >= 2000, "a 429 starts a cool-down");
  assert.equal(g.stats().throttled, 1);
});

test("search rows carry the normalised schema and the old fields", () => {
  const rows = M.searchRows([{ symbol: "ES=F", quoteType: "FUTURE", shortname: "E-Mini S&P 500 Dec 26", exchDisp: "Chicago Mercantile Exchange", typeDisp: "Futures" },
    { symbol: "BTC-USD", quoteType: "CRYPTOCURRENCY", shortname: "Bitcoin USD", exchDisp: "CCC", typeDisp: "Cryptocurrency" }, { foo: 1 }]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].assetClass, "future"); assert.equal(rows[0].badge, "FUTURE"); assert.equal(rows[0].typeDisp, "Futures"); assert.equal(rows[0].spec.root, "ES");
  assert.equal(rows[1].badge, "CRYPTO"); assert.equal(rows[1].displaySymbol, "BTC/USD");
});

test("Coinbase ticks and quotes (public feed, same ids as Yahoo)", () => {
  const now = Date.parse("2026-11-25T03:42:41Z");
  const tick = M.coinbaseTick({ type: "ticker", product_id: "BTC-USD", price: "59344.87", time: "2026-11-25T03:42:40.217Z", volume_24h: "13101.9", open_24h: "60257.27" }, now);
  assert.deepEqual([tick.sym, tick.p, tick.t], ["BTC-USD", 59344.87, Date.parse("2026-11-25T03:42:40.217Z")]);
  assert.equal(M.coinbaseTick({ type: "ticker", product_id: "BTC-USD", price: "1", time: "2026-11-25T03:50:00Z" }, now).t, now, "never stamped in the future");
  assert.equal(M.coinbaseTick({ type: "heartbeat" }), null);
  assert.equal(M.coinbaseTick({ type: "ticker", product_id: "X", price: "0", time: "x" }), null);
  const q = M.coinbaseQuote("BTC-USD", { price: "59344.87", time: "2026-11-25T03:42:40Z" }, { open: "60257.27", high: "60706.2", low: "58852.86", volume: "13080.3" }, now);
  assert.equal(q.provider, "coinbase"); assert.equal(q.changeBasis, "24h"); assert.ok(q.changePct < 0); assert.equal(q.volume, 13080.3);
  const products = M.coinbaseProducts([{ id: "BTC-USD", quote_increment: "0.01", status: "online" }, { id: "OLD-USD", status: "delisted" }]);
  assert.deepEqual(Object.keys(products), ["BTC-USD"]); assert.equal(products["BTC-USD"].quoteIncrement, 0.01);
});

test("Binance.US fallback (Binance.com refuses US addresses, so it isn't used)", () => {
  assert.equal(M.binanceUsSymbol("BTC-USD"), "BTCUSD"); assert.equal(M.binanceUsSymbol("AAPL"), null);
  const q = M.binanceUsQuote("BTC-USD", { lastPrice: "59378.36", openPrice: "60232.19", highPrice: "60702.33", lowPrice: "58877.87", volume: "115.79", closeTime: 1795578193284 }, 1795578200000);
  assert.equal(q.price, 59378.36); assert.equal(q.provider, "binance.us"); assert.ok(q.change < 0);
});

test("Frankfurter is labelled a daily reference rate, never a live price", () => {
  assert.equal(M.frankfurterUrl("USD", "EUR"), "https://api.frankfurter.dev/v2/rate/usd/eur");
  const q = M.frankfurterQuote("EUR=X", { date: "2026-11-25", base: "USD", quote: "EUR", rate: 0.91336 });
  assert.equal(q.price, 0.91336); assert.equal(q.reference, true); assert.match(q.note, /not a live market price/);
  assert.throws(() => M.frankfurterQuote("AAPL", {}));
});

test("FRED CSV gives the latest yield and skips missing days", () => {
  const csv = "observation_date,DGS10\n2026-11-20,4.31\n2026-11-21,.\n2026-11-24,4.28\n";
  assert.deepEqual(M.fredLatest(csv), { date: "2026-11-24", value: 4.28, prev: 4.31 });
  const q = M.fredQuote("^TNX", csv); assert.equal(q.provider, "fred"); assert.match(q.note, /DGS10/);
  assert.throws(() => M.fredLatest("observation_date,DGS10\n"));
});

test("options chains keep the provider's numbers and the 100-share multiplier", () => {
  const j = { optionChain: { result: [{ underlyingSymbol: "AAPL", expirationDates: [1767916800], quote: { regularMarketPrice: 190, currency: "USD" },
    options: [{ expirationDate: 1767916800, calls: [{ contractSymbol: "AAPL260109C00190000", strike: 190, lastPrice: 3.2, bid: 3.1, ask: 3.3, impliedVolatility: 0.24, openInterest: 1000, volume: 50, inTheMoney: false }], puts: [] }] }] } };
  const c = M.optionChain(j);
  assert.equal(c.underlying, "AAPL"); assert.equal(c.expiry, "2026-01-09"); assert.equal(c.calls[0].iv, 0.24); assert.equal(c.multiplier, 100);
  assert.throws(() => M.optionChain({}));
});

test("Yahoo session times become PRE / OPEN / AFTER windows", () => {
  const p = M.tradingPeriods({ currentTradingPeriod: { pre: { start: 1, end: 2 }, regular: { start: 2, end: 3 }, post: { start: 3, end: 4 } } });
  assert.deepEqual(p.regular, { start: 2000, end: 3000 });
  assert.equal(M.tradingPeriods({}), null);
});

test("the live-price stream opens without a Finnhub key (crypto comes from Coinbase)", async () => {
  const { spawn } = require("node:child_process"), path = require("node:path"), fs = require("node:fs"), os = require("node:os");
  const port = 39000 + Math.floor(Math.random() * 500), TMP = fs.mkdtempSync(path.join(os.tmpdir(), "md-stream-"));
  const env = { ...process.env, PORT: String(port), SITE_PASSWORD: "stream-test-pw-123", FINNHUB_API_KEY: "", ANTHROPIC_API_KEY: "", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "", SPIDER_OFF: "1", AP_TEST: "closed", TMPDIR: TMP };
  const srv = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { env, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(base + "/api/health"); break; } catch { await new Promise((ok) => setTimeout(ok, 200)); } }
    const login = await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.9.9.8" }, body: JSON.stringify({ password: "stream-test-pw-123" }) });
    const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
    const res = await fetch(base + "/api/stream?symbols=AAPL", { headers: { cookie }, signal: AbortSignal.timeout(4000) });
    assert.equal(res.status, 200, "no 'owner before initialization' error");
    assert.match(res.headers.get("content-type"), /event-stream/);
    const r = res.body.getReader(), first = new TextDecoder().decode((await r.read()).value);
    assert.match(first, /event: hello/); await r.cancel();
  } finally { srv.kill(); }
});

test("1D chart: last 24 h on a weekday, the previous session too after a weekend (issue #89)", () => {
  // 1-minute bars 4:00 AM–8:00 PM ET each trading day (ET = UTC-5 in December)
  const day = (iso) => { const t0 = Date.parse(iso + "T09:00:00Z") / 1000, out = []; for (let m = 0; m < 16 * 60; m++) out.push({ time: t0 + m * 60, close: 1 }); return out; };
  const fri = day("2026-12-04"), mon = day("2026-12-07").slice(0, 9); // Monday so far: 4:00–4:08 AM
  const spanH = (c) => (c[c.length - 1].time - c[0].time) / 3600;
  // Monday 4:08 AM ET: the last 24 h are almost empty → keep Friday's whole session as well
  const monNow = Date.parse("2026-12-07T09:08:30Z") / 1000, a = M.last24h([...fri, ...mon], monNow);
  assert.equal(a[0].time, fri[0].time); assert.ok(spanH(a) >= 18); assert.equal(a[a.length - 1].time, mon[mon.length - 1].time);
  // Tuesday 9:00 AM ET: plain last 24 h (nothing older than Monday 9:00)
  const monFull = day("2026-12-07"), tue = day("2026-12-08").slice(0, 5 * 60), tueNow = Date.parse("2026-12-08T14:00:00Z") / 1000;
  const b = M.last24h([...fri, ...monFull, ...tue], tueNow);
  assert.ok(b[0].time >= tueNow - 86400); assert.ok(spanH(b) >= 23);
  // nothing in the last 24 h at all → the newest 390 bars; no bars → empty
  assert.equal(M.last24h(fri, monNow + 5 * 86400).length, 390);
  assert.deepEqual(M.last24h([], monNow), []);
});

require("node:test").test("a quote still showing the previous close gives way to today's bars, and only then", () => {
  const assert = require("node:assert/strict"), { staleMeta } = require("../market-data-core.js"), reg = { start: 1797949800, end: 1797973200 }, bar = { t: 1797972900, c: 7318.07 };
  assert.deepEqual(staleMeta({ regularMarketPrice: 7349.16, regularMarketTime: 1797886800 }, reg, bar), { price: 7318.07, time: 1797973200, prevClose: 7349.16 });
  assert.equal(staleMeta({ regularMarketPrice: 7318, regularMarketTime: 1797973200 }, reg, bar), null, "current quote is left alone");
  assert.equal(staleMeta({ regularMarketPrice: 7349.16, regularMarketTime: 1797886800 }, reg, null), null, "before the open there is nothing newer");
});

test("FRED: with a key every request uses the official API, and both answers read the same", () => {
  const key = "a".repeat(32);
  assert.match(M.fredUrl("DFF", "2026-12-01", ""), /^https:\/\/fred\.stlouisfed\.org\/graph\/fredgraph\.csv\?id=DFF&cosd=2026-12-01$/);
  const u = new URL(M.fredUrl("DGS10", "", key)); assert.equal(u.hostname, "api.stlouisfed.org"); assert.equal(u.searchParams.get("api_key"), key); assert.equal(u.searchParams.has("observation_start"), false);
  const json = JSON.stringify({ observations: [{ date: "2026-12-21", value: "4.31" }, { date: "2026-12-22", value: "." }, { date: "2026-12-23", value: "4.28" }] });
  assert.deepEqual(M.fredLatest(M.fredCsvText("DGS10", json, key)), { date: "2026-12-23", value: 4.28, prev: 4.31 });
  assert.equal(M.fredCsvText("DGS10", "raw csv", ""), "raw csv");
  assert.throws(() => M.fredCsvText("DGS10", '{"observations":[]}', key));
});

test("Fed funds rate: the New York Fed's answer reads like FRED's, oldest first, gaps skipped", () => {
  const want = [{ d: "2026-12-21", r: 4.14 / 100 }, { d: "2026-12-22", r: 4.14 / 100 }];
  assert.deepEqual(M.dffRates("observation_date,DFF\n2026-12-21,4.14\n2026-12-22,4.14\n2026-12-23,.\n"), want);
  assert.deepEqual(M.effrRates({ refRates: [{ effectiveDate: "2026-12-22", percentRate: 4.14 }, { effectiveDate: "2026-12-21", percentRate: 4.14 }, { effectiveDate: "2026-12-18", percentRate: null }] }), want);
  assert.deepEqual(M.effrRates({}), []); assert.deepEqual(M.dffRates("<html>blocked</html>"), []);
});
