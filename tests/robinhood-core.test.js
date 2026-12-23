// Overnight prices from Robinhood's 24 Hour Market (2026-12-03): window, parsing, login paste, read-only URL.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const RH = require("../robinhood-core.js");
const I = require("../public/instruments-core.js");

// 2026-12-03 is a Thursday. EST = UTC−5.
const et = (iso) => Date.parse(iso + "-05:00");

test("overnight session: 8 PM–4 AM ET, Sunday night through Friday morning", () => {
  assert.equal(RH.inOvernight(et("2026-12-03T22:30:00")), true); // Thu night
  assert.equal(RH.inOvernight(et("2026-12-04T03:59:00")), true); // Fri early
  assert.equal(RH.inOvernight(et("2026-12-04T04:00:00")), false); // pre-market starts
  assert.equal(RH.inOvernight(et("2026-12-03T19:59:00")), false); // after-hours
  assert.equal(RH.inOvernight(et("2026-12-04T21:00:00")), false); // Fri night: closed
  assert.equal(RH.inOvernight(et("2026-12-05T22:00:00")), false); // Sat night
  assert.equal(RH.inOvernight(et("2026-12-06T20:30:00")), true); // Sun night
  assert.equal(RH.overnightStart(et("2026-12-04T01:15:30")), et("2026-12-03T20:00:00"));
  assert.equal(RH.overnightStart(et("2026-12-03T12:00:00")), null);
});

test("quotes: read-only quotes URL; parse the latest non-regular trade", () => {
  const url = RH.quoteUrl(["aapl", "MSFT", "AAPL", "bad sym!"]);
  assert.equal(url, "https://api.robinhood.com/marketdata/quotes/?bounds=24_5&symbols=AAPL%2CMSFT");
  assert.equal(RH.quoteUrl([]), null);
  const got = RH.parseQuotes({ results: [
    { symbol: "AAPL", last_trade_price: "346.765", last_non_reg_trade_price: "344.27", venue_last_non_reg_trade_time: "2026-12-04T03:23:12.279Z", bid_price: "344.21", ask_price: "344.32", adjusted_previous_close: "346.85", state: "active" },
    { symbol: "HALT", last_non_reg_trade_price: "10", venue_last_non_reg_trade_time: "2026-12-04T03:00:00Z", trading_halted: true },
    { symbol: "NONE", last_non_reg_trade_price: null }, null] });
  assert.deepEqual(Object.keys(got), ["AAPL"]);
  assert.equal(got.AAPL.price, 344.27); assert.equal(got.AAPL.marketTime, Date.parse("2026-12-04T03:23:12.279Z"));
});

test("overnightOf: only prints made in tonight's session, change from the regular close", () => {
  const now = et("2026-12-03T22:30:00"), rh = { price: 344.27, marketTime: et("2026-12-03T22:23:00"), prevClose: 346.85 };
  const o = RH.overnightOf(rh, { now, refClose: 346.8 });
  assert.equal(o.price, 344.27); assert.equal(o.fresh, true); assert.ok(Math.abs(o.change - (344.27 - 346.8)) < 1e-9);
  assert.equal(RH.overnightOf({ ...rh, marketTime: et("2026-12-03T19:50:00") }, { now }), null, "an after-hours print is not overnight");
  assert.equal(RH.overnightOf(rh, { now: et("2026-12-03T15:00:00") }), null, "daytime");
  assert.equal(RH.overnightOf({ ...rh, marketTime: et("2026-12-03T20:05:00") }, { now }).fresh, false, "old print is shown but not fillable");
});

test("login paste: web:auth_state JSON, a bare token, or junk", () => {
  const a = "eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjE3OTY0MDAwMDB9.sig_part-123", r = "r3fr3shT0kenABCDEFGHIJ1234567890";
  const j = RH.parseLogin(JSON.stringify({ access_token: a, refresh_token: r, expires_in: 86400 }), 1000);
  assert.deepEqual(j, { access: a, refresh: r, expiresAt: 1000 + 86400e3 });
  assert.deepEqual(RH.parseLogin("Bearer " + a), { access: a, refresh: null, expiresAt: null });
  assert.equal(RH.parseLogin("hello"), null); assert.equal(RH.parseLogin(""), null);
  assert.equal(RH.needsRefresh({ refresh: r, expiresAt: 1000 + 10 * 60e3 }, 1000), true);
  assert.equal(RH.needsRefresh({ refresh: null, expiresAt: 1 }, 1000), false);
  assert.match(RH.refreshForm(r), /grant_type=refresh_token/);
});

test("extended-hours line shows the overnight print after the close, newest first", () => {
  const rs = { start: et("2026-12-03T09:30:00"), end: et("2026-12-03T16:00:00") };
  const q = { price: 346.85, regularSession: rs, postMarket: { price: 346.1, marketTime: et("2026-12-03T19:59:00") }, overnight: { price: 344.27, marketTime: et("2026-12-03T22:23:00"), fresh: true } };
  const e = I.extendedNow(q, et("2026-12-03T22:30:00"));
  assert.equal(e.session, "overnight"); assert.equal(e.label, "Overnight"); assert.equal(e.price, 344.27);
  assert.equal(I.extendedNow({ ...q, overnight: undefined }, et("2026-12-03T22:30:00")).session, "post");
  assert.equal(I.premarketView(q, et("2026-12-03T22:30:00")), q, "overnight never replaces the main price");
});

// ---- overnight candles
const RHB = require("../robinhood-core.js");
const etNight = Date.parse("2026-12-03T02:00:00Z"); // Wed 9:00 PM ET, overnight session
test("prints build 1-minute bars, a repeated trade time counts once, daytime prints are ignored", () => {
  const bars = {};
  assert.equal(RHB.addPrint(bars, { price: 10, marketTime: etNight + 5_000 }, etNight + 6_000), true);
  assert.equal(RHB.addPrint(bars, { price: 10, marketTime: etNight + 5_000 }, etNight + 20_000), false);
  RHB.addPrint(bars, { price: 12, marketTime: etNight + 30_000 }, etNight + 31_000);
  RHB.addPrint(bars, { price: 9, marketTime: etNight + 50_000 }, etNight + 51_000);
  RHB.addPrint(bars, { price: 11, marketTime: etNight + 65_000 }, etNight + 66_000);
  const t = etNight / 1000;
  assert.deepEqual(bars[t], { time: t, open: 10, high: 12, low: 9, close: 9 });
  assert.equal(bars[t + 60].close, 11);
  const noon = Date.parse("2026-12-03T17:00:00Z");
  assert.equal(RHB.addPrint({}, { price: 10, marketTime: noon }, noon), false);
});
test("historicals keep real overnight bars only", () => {
  const j = { results: [{ historicals: [
    { begins_at: "2026-12-03T02:00:00Z", open_price: "10", high_price: "11", low_price: "9.5", close_price: "10.5", volume: 100, interpolated: false },
    { begins_at: "2026-12-03T02:05:00Z", open_price: "10.5", high_price: "10.5", low_price: "10.5", close_price: "10.5", volume: 0, interpolated: true },
    { begins_at: "2026-12-03T17:00:00Z", open_price: "10", high_price: "11", low_price: "9", close_price: "10", volume: 5, interpolated: false },
  ] }] };
  assert.deepEqual(RHB.parseHistoricals(j), [{ time: etNight / 1000, open: 10, high: 11, low: 9.5, close: 10.5, volume: 100 }]);
  assert.match(RHB.histUrl("AAPL"), /bounds=24_5/); assert.equal(RHB.histUrl("bad sym"), null);
});
test("overnight bars join the chart after the day's candles, grouped to the chart's bar length", () => {
  const t = etNight / 1000, day = [{ time: t - 3600, open: 1, high: 1, low: 1, close: 1 }];
  const minuteBars = [0, 60, 120, 300].map((d, i) => ({ time: t + d, open: 10 + i, high: 10 + i, low: 10 + i, close: 10 + i }));
  const one = RHB.mergeNight(day, { minuteBars, intervalSec: 60 });
  assert.equal(one.length, 5); assert.equal(one[1].ext, "night");
  const five = RHB.mergeNight(day, { minuteBars, intervalSec: 300 });
  assert.deepEqual(five.slice(1).map((b) => [b.time - t, b.open, b.close, b.high]), [[0, 10, 12, 12], [300, 13, 13, 13]]);
  const histBars = [{ time: t, open: 20, high: 21, low: 19, close: 20.5, volume: 7 }];
  const both = RHB.mergeNight(day, { minuteBars, histBars, intervalSec: 300 });
  assert.equal(both[1].open, 20); assert.equal(both[2].open, 13); // Robinhood's own 5-minute bar wins its bucket
  assert.equal(RHB.mergeNight(day, { histBars, intervalSec: 60 }), day); // a 1-minute chart never shows 5-minute bars
  assert.equal(RHB.mergeNight([{ time: t, open: 1, high: 1, low: 1, close: 1 }], { minuteBars: minuteBars.slice(0, 1), intervalSec: 60 }).length, 1);
});
test("the newest trade in any session is available for live prices", () => {
  const g = RH.parseQuotes({ results: [{ symbol: "SPY", last_trade_price: "729.5", venue_last_trade_time: "2026-12-22T15:00:01Z", last_non_reg_trade_price: "728", venue_last_non_reg_trade_time: "2026-12-22T14:20:00Z" }, { symbol: "NEW", last_trade_price: "5", venue_last_trade_time: "2026-12-22T15:00:01Z", last_non_reg_trade_price: null }] });
  assert.deepEqual(g.SPY.last, { price: 729.5, t: Date.parse("2026-12-22T15:00:01Z") }); assert.equal(g.NEW.last.price, 5); assert.equal(RH.overnightOf(g.NEW, { now: et("2026-12-03T22:30:00") }), null);
});
