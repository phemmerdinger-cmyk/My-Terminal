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
