// Selling shares from a Portfolio and estimating the Massachusetts tax on the gain (2026-12-03).
// ESTIMATES ONLY, not tax advice. Federal tax is not included. Rules used (mass.gov "Tax rates", "4% surtax"):
//   - short-term gains (held one year or less): 8.5%   - long-term gains (held more than one year): 5%
//   - short- and long-term losses offset gains in the other group within the same year; leftover losses are shown
//     but carryforwards and the $2,000 interest/dividend offset are not modeled
//   - 4% surtax on the part of total taxable income above the year's threshold (needs the owner's other income)
// Pure functions; public/index.html does the UI. Tests: tests/sell-tax-core.test.js
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MDSellTax = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const RATES = { short: 0.085, long: 0.05, surtax: 0.04 };
  // 4% surtax threshold by tax year (indexed each year by the MA Department of Revenue)
  const SURTAX_THRESHOLD = { 2023: 1000000, 2024: 1053750, 2025: 1083150, 2026: 1107750 };
  const r2 = (x) => Math.round(x * 100) / 100 + 0;
  const r6 = (x) => Math.round(x * 1e6) / 1e6 + 0;
  const pos = (x) => Number.isFinite(x) && x > 0;

  // New York calendar date "YYYY-MM-DD" for a time
  function nyDate(t) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  }
  // "long" when sold after the one-year anniversary of the purchase date (IRS/MA rule: held more than one year)
  function holdingTerm(boughtAt, soldAt) {
    if (!Number.isFinite(boughtAt) || !Number.isFinite(soldAt)) return null;
    const b = nyDate(boughtAt), s = nyDate(soldAt);
    let anniv = `${+b.slice(0, 4) + 1}${b.slice(4)}`;
    if (anniv.endsWith("-02-29")) anniv = anniv.slice(0, 5) + "02-28";
    return s > anniv ? "long" : "short";
  }
  const taxYear = (t) => +nyDate(t).slice(0, 4);

  // Sell `shares` of holding `index` at `price`. Returns { ok, error } or { ok, sale, holdings, cash } on a detached copy.
  function previewSale(portfolio, { index, shares, price, boughtAt, now = Date.now() } = {}) {
    const h = portfolio && Array.isArray(portfolio.holdings) ? portfolio.holdings[index] : null;
    if (!h) return { ok: false, error: "That holding is no longer in this portfolio." };
    if (!pos(price)) return { ok: false, error: "Enter the sale price." };
    if (!pos(shares)) return { ok: false, error: "Enter how many shares to sell." };
    const held = h.shares;
    if (shares > held + 1e-9) return { ok: false, error: `You only have ${r6(held)} shares.` };
    const bought = Number.isFinite(boughtAt) ? boughtAt : h.added;
    if (Number.isFinite(bought) && bought > now) return { ok: false, error: "The purchase date is after the sale date." };
    const all = held - shares < 1e-6, sold = all ? held : r6(shares);
    const proceeds = r2(sold * price), basis = r2(sold * h.cost), gain = r2(proceeds - basis);
    const sale = { id: "s" + now.toString(36) + Math.random().toString(36).slice(2, 6), symbol: h.symbol, shares: sold, cost: h.cost, price,
      proceeds, basis, gain, boughtAt: Number.isFinite(bought) ? bought : null, soldAt: now,
      term: Number.isFinite(bought) ? holdingTerm(bought, now) : "short" };
    const holdings = structuredClone(portfolio.holdings);
    if (all) holdings.splice(index, 1); else holdings[index] = { ...holdings[index], shares: r6(held - sold) };
    return { ok: true, sale, holdings, cash: r2((Number(portfolio.cash) || 0) + proceeds), unknownDate: !Number.isFinite(bought) };
  }

  // Massachusetts tax estimate for one tax year's sales. otherIncome = other MA taxable income (only for the surtax).
  function maTax(sales, year, { otherIncome = 0 } = {}) {
    let st = 0, lt = 0, n = 0;
    for (const s of Array.isArray(sales) ? sales : []) {
      if (!s || !Number.isFinite(s.gain) || taxYear(s.soldAt) !== year) continue;
      n++; if (s.term === "long") lt += s.gain; else st += s.gain;
    }
    st = r2(st); lt = r2(lt);
    // cross-netting: a loss in one group reduces a gain in the other
    let netST = st, netLT = lt;
    if (netST < 0 && netLT > 0) { const u = Math.min(-netST, netLT); netST += u; netLT -= u; }
    if (netLT < 0 && netST > 0) { const u = Math.min(-netLT, netST); netLT += u; netST -= u; }
    netST = r2(netST); netLT = r2(netLT);
    const taxST = r2(Math.max(0, netST) * RATES.short), taxLT = r2(Math.max(0, netLT) * RATES.long);
    const known = SURTAX_THRESHOLD[year] != null, years = Object.keys(SURTAX_THRESHOLD).map(Number);
    const threshold = known ? SURTAX_THRESHOLD[year] : SURTAX_THRESHOLD[Math.max(...years)];
    const gains = Math.max(0, netST) + Math.max(0, netLT), other = Math.max(0, Number(otherIncome) || 0);
    const above = Math.max(0, other + gains - threshold), surtax = r2(Math.min(above, gains) * RATES.surtax);
    const total = r2(taxST + taxLT + surtax), realized = r2(st + lt);
    return { year, count: n, shortGain: st, longGain: lt, netShort: netST, netLong: netLT, realized,
      taxShort: taxST, taxLong: taxLT, surtax, threshold, thresholdKnown: known, total,
      afterTax: r2(realized - total), carryLoss: r2(Math.min(0, netST) + Math.min(0, netLT)) };
  }

  // Tax on one sale on its own (for the sell preview): what this sale adds to the year's MA estimate
  function saleTaxImpact(sales, sale, opts) {
    const y = taxYear(sale.soldAt), before = maTax(sales, y, opts), after = maTax([...(sales || []), sale], y, opts);
    return { year: y, tax: r2(after.total - before.total), afterTax: r2(sale.gain - (after.total - before.total)), yearTotal: after };
  }

  return { RATES, SURTAX_THRESHOLD, nyDate, holdingTerm, taxYear, previewSale, maTax, saleTaxImpact };
});
