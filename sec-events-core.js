// Market Desk — earnings-release events from SEC EDGAR submissions (pure; tested in tests/sec-events-core.test.js).
// Used by /api/pub/events. id = secCik() result ({ sym, cik, name }) or null when the symbol isn't an SEC filer
// (foreign listings, funds, indexes) — then the answer says so with no events instead of crashing.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SECEV = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const SOURCE = "SEC EDGAR submissions (8-K Item 2.02: results of operations)";
  const edgarUrl = (cik, acc, doc) => `https://www.sec.gov/Archives/edgar/data/${cik}/${String(acc).replace(/-/g, "")}/${doc}`;
  function earningsEvents(sym, id, recent, max = 40) {
    if (!id || id.cik == null) return { symbol: sym, available: false, reason: "Not an SEC filer.", source: SOURCE, events: [] };
    const r = recent || {}, form = r.form || [], ev = [];
    for (let i = 0; i < form.length && ev.length < max; i++) {
      if ((form[i] === "8-K" || form[i] === "6-K") && /2\.02/.test((r.items && r.items[i]) || "")) {
        ev.push({ accepted: (r.acceptanceDateTime && r.acceptanceDateTime[i]) || null, filed: r.filingDate[i], url: edgarUrl(id.cik, r.accessionNumber[i], r.primaryDocument[i]) });
      }
    }
    return { symbol: sym, name: id.name, source: SOURCE, events: ev };
  }
  return { earningsEvents, SOURCE };
});
