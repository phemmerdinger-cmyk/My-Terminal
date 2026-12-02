// Head of Finance runbook: fixes bot problems itself (limited retries), hands code problems to the fixer, never touches
// owner-only safety decisions, and closes problems that went away.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const H = require("../head-of-finance-core.js");
const MIN = 60_000, t0 = Date.parse("2026-12-02T15:00:00Z");
const F = (key, fix = "code", text = key) => ({ key, fix, text });

test("a stalled day trader is restarted, then retried at most 3 times 15 minutes apart, then handed to the code fixer", () => {
  const mem = H.fresh(), x = [F("intent-day-not-scanning")];
  let r = H.review(x, mem, t0);
  assert.deepEqual(r.actions.map((a) => [a.action, a.attempt]), [["restart-day", 1]]);
  assert.equal(r.status.level, "fixing");
  r = H.review(x, mem, t0 + 5 * MIN);
  assert.equal(r.actions.length, 0, "no second try inside 15 minutes");
  assert.equal(r.status.level, "watching");
  r = H.review(x, mem, t0 + 16 * MIN); assert.equal(r.actions[0].attempt, 2);
  r = H.review(x, mem, t0 + 32 * MIN); assert.equal(r.actions[0].attempt, 3);
  r = H.review(x, mem, t0 + 48 * MIN);
  assert.equal(r.actions.length, 0);
  assert.deepEqual(r.escalate.map((e) => e.key), ["intent-day-not-scanning"]);
  assert.match(r.escalate[0].why, /after 3 automatic fixes/);
  assert.equal(H.review(x, mem, t0 + 64 * MIN).escalate.length, 0, "escalated once, not every run");
});

test("each bot problem gets its own runbook fix", () => {
  const r = H.review([F("bot-errors:swing"), F("intent-quant-missed"), F("intent-quant-error"), F("bot-day-stalled", "auto")], H.fresh(), t0);
  assert.deepEqual(r.actions.map((a) => a.action).sort(), ["quant-clear-missed", "quant-retry", "restart-swing"]);
  assert.ok(!r.actions.some((a) => a.key === "bot-day-stalled"), "the Doctor's own quick heals are left to the Doctor");
});

test("owner-only safety calls are never acted on; a code bug goes straight to the fixer", () => {
  const r = H.review([F("intent-desk-locked", "none", "Desk drawdown lock"), F("intent-two-servers", "none"), F("server-5xx:/api/x")], H.fresh(), t0);
  assert.equal(r.actions.length, 0);
  assert.deepEqual(r.owner.map((o) => o.key), ["intent-desk-locked", "intent-two-servers"]);
  assert.deepEqual(r.escalate.map((e) => e.key), ["server-5xx:/api/x"]);
  assert.equal(r.status.level, "owner");
  assert.match(r.status.text, /Desk drawdown lock/);
});

test("a data-source outage is watched, and only handed off after a full day", () => {
  const mem = H.fresh(), x = [F("intent-source:SEC EDGAR", "review")];
  assert.equal(H.review(x, mem, t0).escalate.length, 0);
  assert.equal(H.review(x, mem, t0 + 23 * 60 * MIN).escalate.length, 0);
  assert.deepEqual(H.review(x, mem, t0 + 25 * 60 * MIN).escalate.map((e) => e.key), ["intent-source:SEC EDGAR"]);
});

test("a fixed problem is closed in the log and the status returns to all good", () => {
  const mem = H.fresh();
  H.review([F("intent-quant-error", "code", "Quant failed")], mem, t0);
  const r = H.review([], mem, t0 + 12 * MIN);
  assert.equal(r.status.level, "ok");
  assert.equal(Object.keys(mem.open).length, 0);
  assert.equal(mem.log[0].kind, "resolved");
  assert.match(mem.log[0].text, /Resolved after 12 min and 1 automatic fix: Quant failed/);
});
