const test = require("node:test");
const assert = require("node:assert/strict");
const { usableQuote, paperFill, completedCloses } = require("../paper-execution-core.js");

test("paper execution requires a fresh quote strictly after the decision", () => {
  const decision = 1_000_000, now = decision + 60_000;
  assert.equal(usableQuote({ price: 100, marketTime: decision }, now, decision), false);
  assert.equal(usableQuote({ price: 100, marketTime: decision + 1 }, now, decision), true);
  assert.equal(usableQuote({ price: 100, marketTime: now + 1 }, now, decision), false);
  assert.equal(usableQuote({ price: 100, marketTime: now - 180_001 }, now), false);
  assert.equal(usableQuote({ price: 0, marketTime: now }, now), false);
});

test("both sides incur adverse execution costs", () => {
  assert.equal(paperFill("BUY", 100, 0.00075).toFixed(3), "100.075");
  assert.equal(paperFill("SELL", 100, 0.00075).toFixed(3), "99.925");
});

test("swing daily features discard current and future sessions", () => {
  const bars = [{ time: 1, close: 100 }, { time: 2, close: 200 }, { time: 3, close: 300 }];
  assert.deepEqual(completedCloses(bars, "2026-11-17", (t) => `2026-11-${15 + t}`), [100]);
});

test("a missing daily close is reported once per symbol and session, then retried later", () => {
  const { createCloseGaps } = require("../paper-execution-core.js");
  let t = 0; const g = createCloseGaps(10 * 60_000, () => t);
  assert.equal(g.waiting("GE", "2026-12-22"), false);
  assert.equal(g.miss("GE", "2026-12-22"), true); // first time: log it
  assert.equal(g.waiting("GE", "2026-12-22"), true); // no refetch every scan
  t += 10 * 60_000;
  assert.equal(g.waiting("GE", "2026-12-22"), false); // try again after the cache window
  assert.equal(g.miss("GE", "2026-12-22"), false); // still missing: not a new error
  assert.equal(g.miss("CAT", "2026-12-22"), true); // a different symbol is its own report
  assert.equal(g.miss("GE", "2026-12-23"), true); // and so is the next session
  g.found("GE", "2026-12-22");
  assert.equal(g.waiting("GE", "2026-12-22"), false);
  assert.equal(g.miss("GE", "2026-12-22"), true);
});
