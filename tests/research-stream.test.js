// Bot HQ globe stream: input lights only for items that really arrive, output lights only for real results,
// duplicates (same story, tracking parameters) counted once.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { createResearchStream, identity } = require("../web/research-stream.js");

test("links are normalized so the same story counts once", () => {
  assert.equal(identity("https://www.example.com/a/?utm_source=x&b=2&a=1#top").key, "example.com/a?a=1&b=2");
  assert.equal(identity("javascript:alert(1)"), null);
  assert.equal(identity("https://user:pw@example.com/"), null);
});

test("arrivals light inputs, indexing and trades light outputs, and nothing lights without items", async () => {
  let t = Date.parse("2026-12-03T15:00:00Z"); const now = () => t;
  const batch = [
    { url: "https://www.reuters.com/markets/a?utm_source=x", title: "Story A", source: "reuters.com", category: "global", kind: "news-metadata", t },
    { url: "https://www.reuters.com/markets/a", title: "Story A again", source: "reuters.com", category: "global", kind: "news-metadata", t },
    { url: "https://www.federalreserve.gov/x.htm", title: "Fed release", source: "Federal Reserve", category: "macro", kind: "feed", t },
  ];
  let calls = 0; const trades = [];
  const s = createResearchStream({ filename: ":memory:", now, scan: async () => ({ entries: calls++ ? [] : batch, cursor: { n: calls }, sources: [] }), outcomes: () => trades });
  try {
    s.drain(); assert.deepEqual(s.snapshot(0).events, [], "empty queue → no lights");
    await s.pollSources();
    for (let i = 0; i < 12; i++) { t += 1000; s.drain(); } // items are released a few at a time, so the lights spread out
    let snap = s.snapshot(0);
    const inputs = Object.fromEntries(snap.inputs.map((x) => [x.key, x.count]));
    assert.equal(inputs.global, 1, "duplicate story counted once"); assert.equal(inputs.macro, 1);
    assert.ok(snap.events.some((e) => e.side === "input"), "input light fired");
    snap = s.snapshot(0);
    assert.equal(snap.outputs.find((x) => x.key === "research").count, 2, "both items indexed");
    assert.ok(snap.events.some((e) => e.side === "output" && e.key === "research"));
    trades.push({ key: "trades", id: "swing:1", t: t - 5000 });
    await s.recordOutcomes(); snap = s.snapshot(0);
    assert.equal(snap.outputs.find((x) => x.key === "trades").count, 1);
    await s.recordOutcomes(); assert.equal(s.snapshot(0).outputs.find((x) => x.key === "trades").count, 1, "a trade counts once");
    const after = s.snapshot(0).cursor; await s.pollSources(); for (let i = 0; i < 3; i++) { t += 1000; s.drain(); }
    assert.deepEqual(s.snapshot(after).events, [], "no new items → no new lights");
  } finally { s.close(); }
});
