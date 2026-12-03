"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createDeskWork, WorkUnavailable } = require("../desk-work-core.js");

test("a weekend check runs once when due and reports the next check", async () => {
  let at = Date.parse("2026-12-06T07:00:00Z");
  const deskWork = createDeskWork({ enabled: true, onDuty: () => true, aroundTheClock: true, now: () => at });
  const { promise, resolve } = Promise.withResolvers();
  let runs = 0;
  deskWork.add("research", "Review stored sources", 600_000, 30_000, () => { runs++; return promise; });
  await deskWork.tick();
  assert.equal(runs, 0);
  at += 30_000;
  const check = deskWork.tick();
  await deskWork.tick();
  assert.equal(runs, 1);
  assert.equal(deskWork.view().desks.research.state, "running");
  assert.equal(deskWork.view().desks.research.nextAt, null);
  at += 1_000;
  const report = { answer: "One finding", citations: [] };
  resolve({ summary: "Read stored sources", report });
  await check;
  assert.equal(deskWork.view().aroundTheClock, true);
  assert.deepEqual(deskWork.view().desks.research, {
    task: "Review stored sources", state: "complete", summary: "Read stored sources", report,
    lastStartedAt: at - 1_000, lastFinishedAt: at, nextAt: at + 600_000,
  });
});

test("a failed check can recover and a disabled runner never starts work", async () => {
  let at = 0, duty = false, attempts = 0;
  const deskWork = createDeskWork({ enabled: true, onDuty: () => duty, aroundTheClock: false, now: () => at });
  deskWork.add("risk", "Check risk", 60_000, 0, async () => {
    if (++attempts === 1) throw new WorkUnavailable("Market mark unavailable.");
    return { summary: "Risk checked" };
  });
  await deskWork.tick();
  assert.equal(attempts, 0);
  assert.equal(deskWork.view().desks.risk.nextAt, null);
  duty = true;
  await deskWork.tick();
  assert.equal(deskWork.view().desks.risk.state, "error");
  assert.equal(deskWork.view().desks.risk.summary, "Market mark unavailable.");
  at += 60_000;
  await deskWork.tick();
  assert.equal(deskWork.view().desks.risk.state, "complete");
  const disabled = createDeskWork({ enabled: false, onDuty: () => true, aroundTheClock: true, now: () => at });
  disabled.add("risk", "Check risk", 60_000, 0, () => { attempts++; });
  await disabled.tick();
  assert.equal(disabled.view().aroundTheClock, false);
  assert.equal(disabled.view().desks.risk.nextAt, null);
  assert.equal(attempts, 2);
});
