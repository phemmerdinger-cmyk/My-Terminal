"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const T = require("../public/sell-tax-core.js");

const at = (s) => Date.parse(s + "T15:00:00Z"); // midday in New York
const pf = () => ({ id: "p", name: "P", cash: 10, holdings: [
  { symbol: "AAPL", shares: 10, cost: 100, added: at("2025-01-15") },
  { symbol: "SPY", shares: 2, cost: 500, added: at("2026-06-01") },
] });

test("holding period: more than one year is long-term", () => {
  assert.equal(T.holdingTerm(at("2025-01-15"), at("2026-01-15")), "short"); // exactly one year
  assert.equal(T.holdingTerm(at("2025-01-15"), at("2026-01-16")), "long");
  assert.equal(T.holdingTerm(at("2024-02-29"), at("2025-02-28")), "short");
  assert.equal(T.holdingTerm(at("2024-02-29"), at("2025-03-01")), "long");
});

test("partial sale keeps the rest, adds proceeds to cash, and does not touch the original", () => {
  const p = pf(), r = T.previewSale(p, { index: 0, shares: 4, price: 150, now: at("2026-12-03") });
  assert.equal(r.ok, true);
  assert.equal(r.sale.proceeds, 600); assert.equal(r.sale.basis, 400); assert.equal(r.sale.gain, 200);
  assert.equal(r.sale.term, "long");
  assert.equal(r.holdings[0].shares, 6); assert.equal(r.holdings[0].cost, 100);
  assert.equal(r.cash, 610);
  assert.deepEqual(p, pf());
});

test("selling every share removes the holding", () => {
  const r = T.previewSale(pf(), { index: 1, shares: 2, price: 450, now: at("2026-12-03") });
  assert.equal(r.holdings.length, 1); assert.equal(r.sale.gain, -100); assert.equal(r.sale.term, "short");
});

test("invalid sales are rejected", () => {
  assert.equal(T.previewSale(pf(), { index: 0, shares: 11, price: 1 }).ok, false);
  assert.equal(T.previewSale(pf(), { index: 0, shares: 1, price: 0 }).ok, false);
  assert.equal(T.previewSale(pf(), { index: 5, shares: 1, price: 1 }).ok, false);
  assert.equal(T.previewSale(pf(), { index: 0, shares: 1, price: 1, boughtAt: at("2027-01-01"), now: at("2026-12-03") }).ok, false);
});

test("MA tax: 8.5% short-term, 5% long-term, losses cross-net, other years ignored", () => {
  const s = [
    { gain: 1000, term: "short", soldAt: at("2026-03-01") },
    { gain: 2000, term: "long", soldAt: at("2026-04-01") },
    { gain: 5000, term: "long", soldAt: at("2025-04-01") },
  ];
  const t = T.maTax(s, 2026);
  assert.equal(t.taxShort, 85); assert.equal(t.taxLong, 100); assert.equal(t.surtax, 0); assert.equal(t.total, 185);
  assert.equal(t.afterTax, 2815); assert.equal(t.count, 2);
  const loss = T.maTax([...s, { gain: -1500, term: "long", soldAt: at("2026-05-01") }], 2026);
  assert.equal(loss.netLong, 500); assert.equal(loss.netShort, 1000); assert.equal(loss.total, 110);
  const big = T.maTax([{ gain: -3000, term: "short", soldAt: at("2026-05-01") }, { gain: 1000, term: "long", soldAt: at("2026-05-02") }], 2026);
  assert.equal(big.total, 0); assert.equal(big.carryLoss, -2000);
});

test("4% surtax only on income above the year's threshold", () => {
  const s = [{ gain: 100000, term: "long", soldAt: at("2026-03-01") }];
  const t = T.maTax(s, 2026, { otherIncome: 1057750 }); // 50,000 above 1,107,750
  assert.equal(t.surtax, 2000); assert.equal(t.thresholdKnown, true);
  assert.equal(T.maTax(s, 2026).surtax, 0);
  assert.equal(T.maTax([{ ...s[0], soldAt: at("2027-03-01") }], 2027).thresholdKnown, false);
});

test("sale impact is the extra tax this sale adds to the year", () => {
  const prior = [{ gain: -500, term: "short", soldAt: at("2026-02-01") }];
  const r = T.saleTaxImpact(prior, { gain: 1000, term: "short", soldAt: at("2026-06-01") });
  assert.equal(r.tax, 42.5); assert.equal(r.afterTax, 957.5);
});
