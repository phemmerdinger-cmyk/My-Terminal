"use strict";

function createDeskWork({ enabled, onDuty, aroundTheClock, now = Date.now }) {
  const desks = new Map();
  let timer;

  function add(id, task, everyMs, delayMs, work) {
    desks.set(id, {
      everyMs, work, view: {
        task, state: "scheduled", summary: null, lastStartedAt: null, lastFinishedAt: null,
        nextAt: enabled ? now() + delayMs : null,
      },
    });
  }

  async function run(desk) {
    const row = desk.view;
    row.state = "running";
    row.lastStartedAt = now();
    row.nextAt = null;
    try {
      const result = await desk.work();
      row.summary = result.summary;
      if (result.report) row.report = result.report;
      row.state = "complete";
    } catch (error) {
      row.summary = error instanceof WorkUnavailable ? error.message : "Check failed. The desk will retry.";
      row.state = "error";
    } finally {
      row.lastFinishedAt = now();
      row.nextAt = row.lastFinishedAt + desk.everyMs;
    }
  }

  async function tick() {
    if (!enabled || !onDuty()) return;
    const at = now();
    await Promise.all([...desks.values()]
      .filter(({ view }) => view.nextAt !== null && at >= view.nextAt)
      .map(run));
  }

  function start() {
    if (enabled && !timer) timer = setInterval(tick, 15_000).unref();
  }

  function view() {
    const duty = enabled && onDuty();
    return {
      enabled, onDuty: duty, aroundTheClock: enabled && aroundTheClock,
      desks: Object.fromEntries([...desks].map(([id, desk]) => [id, {
        ...desk.view, nextAt: duty ? desk.view.nextAt : null,
      }])),
    };
  }

  return { add, tick, start, view };
}

class WorkUnavailable extends Error {}

module.exports = { createDeskWork, WorkUnavailable };
