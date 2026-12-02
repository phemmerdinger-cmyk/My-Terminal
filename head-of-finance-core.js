// Head of Finance: the manager over the three paper bots. Every System Doctor run it reviews what is wrong and decides,
// with a fixed runbook, what it fixes itself, what it hands to the scheduled code fixer, and what only the owner may do.
//   - fixes itself: restarts a stalled or erroring bot loop, clears a quant plan that missed its window, retries a quant
//     run that ended in an error. At most 3 tries per problem, 15 minutes apart.
//   - hands off: a problem that needs a code change, or one still there after 3 tries, is escalated (GitHub issue for the
//     scheduled code fixer, when a GITHUB_TOKEN is set).
//   - never touches: the desk drawdown lock, a second live server, money limits. Those stay the owner's decision.
// Pure functions (UMD) so the rules are tested offline; server.js runs the actions and keeps the memory.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MDHeadOfFinance = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const MIN = 60_000, RETRY_GAP = 15 * MIN, MAX_TRIES = 3, LOG_MAX = 60;

  // finding key → what the Head of Finance does about it
  const RUNBOOK = [
    [/^bot-swing-stalled$|^bot-errors:swing$|^intent-swing-quiet$/, "restart-swing", "Restarted the swing bot's loop"],
    [/^bot-day-stalled$|^bot-errors:day$|^intent-day-not-scanning$|^intent-day-bars-failing$|^intent-day-no-bars$/, "restart-day", "Restarted the day trader's loop"],
    [/^intent-quant-missed$/, "quant-clear-missed", "Dropped the quant rebalance that missed its opening window; it plans again after the next close"],
    [/^intent-quant-error$/, "quant-retry", "Cleared the quant trader's last error so its next run starts clean"],
  ];
  const OWNER_ONLY = /^intent-desk-locked$|^intent-two-servers$/; // safety and money decisions stay with the owner
  const EXTERNAL = /^intent-source:|^quotes-down$/;             // a data provider is down: watch it, don't "fix" it

  const fresh = () => ({ open: {}, log: [], escalated: {}, at: 0 });
  const add = (mem, e) => { mem.log.unshift(e); if (mem.log.length > LOG_MAX) mem.log.length = LOG_MAX; };

  // findings: the Doctor's current findings ({ key, text, fix, ... }). Returns what to do now; mem is updated in place.
  function review(findings, mem, now) {
    mem = mem || fresh();
    const actions = [], escalate = [], owner = [], watch = [];
    const live = new Set();
    for (const x of findings || []) {
      live.add(x.key);
      if (x.fix === "auto") continue; // the Doctor's own quick heals (quotes, charts, AI model) already ran
      const o = (mem.open[x.key] = mem.open[x.key] || { first: now, tries: 0, lastTry: 0, text: x.text });
      o.text = x.text;
      if (OWNER_ONLY.test(x.key)) { owner.push({ key: x.key, text: x.text }); continue; }
      if (EXTERNAL.test(x.key)) {
        // a provider outage lasting a full day is no longer "just an outage": hand it to the code fixer
        if (now - o.first >= 24 * 60 * MIN && !mem.escalated[x.key]) escalate.push({ key: x.key, why: "A data source has been failing for over a day" });
        else watch.push({ key: x.key, text: x.text });
        continue;
      }
      const step = RUNBOOK.find(([re]) => re.test(x.key));
      if (step && o.tries < MAX_TRIES) {
        if (now - o.lastTry >= RETRY_GAP) { o.tries++; o.lastTry = now; actions.push({ key: x.key, action: step[1], why: step[2], attempt: o.tries }); }
        else watch.push({ key: x.key, text: x.text });
        continue;
      }
      if (!mem.escalated[x.key]) escalate.push({ key: x.key, why: step ? `Still there after ${o.tries} automatic fixes` : "Needs a code change" });
    }
    for (const a of actions) add(mem, { t: now, key: a.key, kind: "fix", text: `${a.why} (try ${a.attempt} of ${MAX_TRIES})` });
    for (const e of escalate) { mem.escalated[e.key] = now; add(mem, { t: now, key: e.key, kind: "escalate", text: `Handed to the code fixer: ${e.why}` }); }
    // problems that went away are closed with a note of how long they lasted
    for (const [key, o] of Object.entries(mem.open)) {
      if (live.has(key)) continue;
      add(mem, { t: now, key, kind: "resolved", text: `Resolved after ${Math.max(1, Math.round((now - o.first) / MIN))} min${o.tries ? ` and ${o.tries} automatic fix${o.tries > 1 ? "es" : ""}` : ""}: ${o.text}` });
      delete mem.open[key]; delete mem.escalated[key];
    }
    mem.at = now;
    return { actions, escalate, owner, watch, status: status({ actions, escalate, owner, watch, open: Object.keys(mem.open).length }), mem };
  }

  function status(r) {
    if (r.owner.length) return { level: "owner", text: `Needs you: ${r.owner.map((x) => x.text).join(" · ")}` };
    if (r.actions.length) return { level: "fixing", text: `Fixing ${r.actions.length} problem${r.actions.length > 1 ? "s" : ""} now` };
    if (r.escalate.length) return { level: "code", text: `${r.escalate.length} problem${r.escalate.length > 1 ? "s" : ""} handed to the code fixer` };
    if (r.open) return { level: "watching", text: `Watching ${r.open} problem${r.open > 1 ? "s" : ""} (fix in progress or a data source outage)` };
    return { level: "ok", text: "All bots doing their jobs" };
  }

  return { RUNBOOK, OWNER_ONLY, EXTERNAL, MAX_TRIES, RETRY_GAP, fresh, review, status };
});
