const { test } = require("node:test");
const assert = require("node:assert");
const { earningsEvents } = require("../sec-events-core.js");

test("a symbol that isn't an SEC filer answers 'not available' instead of crashing (issue #87)", () => {
  const out = earningsEvents("SAP.DE", null, undefined);
  assert.equal(out.available, false);
  assert.deepEqual(out.events, []);
});

test("picks 8-K / 6-K Item 2.02 filings with acceptance time and EDGAR link", () => {
  const recent = {
    form: ["8-K", "10-Q", "8-K", "6-K"],
    items: ["2.02,9.01", "", "5.07", "2.02"],
    acceptanceDateTime: ["2026-10-30T16:05:00.000Z", null, null, ""],
    filingDate: ["2026-10-30", "2026-10-31", "2026-09-01", "2026-08-01"],
    accessionNumber: ["0000320193-26-000101", "x", "y", "0000320193-26-000050"],
    primaryDocument: ["a.htm", "b.htm", "c.htm", "d.htm"],
  };
  const out = earningsEvents("AAPL", { sym: "AAPL", cik: 320193, name: "Apple Inc." }, recent);
  assert.equal(out.name, "Apple Inc.");
  assert.equal(out.events.length, 2);
  assert.equal(out.events[0].accepted, "2026-10-30T16:05:00.000Z");
  assert.equal(out.events[0].url, "https://www.sec.gov/Archives/edgar/data/320193/000032019326000101/a.htm");
  assert.equal(out.events[1].accepted, null);
  assert.equal(out.events[1].filed, "2026-08-01");
});
