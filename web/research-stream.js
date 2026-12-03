"use strict";

const { randomUUID } = require("node:crypto");
const { mkdirSync } = require("node:fs");
const path = require("node:path");
const INPUTS = { filings: "SEC filings", news: "News & movers", earnings: "Earnings", macro: "Macro & markets", global: "Global news index" };
const OUTPUTS = { research: "Indexed research", signals: "Signals", checks: "Pre-buy checks", trades: "Trades" };
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
const RETENTION = 3;
const MAX_QUEUE = 24_000;

function identity(raw) {
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 1000) return null;
    url.hash = "";
    for (const k of [...url.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|ocid|mc_[ce]id)$/i.test(k)) url.searchParams.delete(k);
    }
    url.searchParams.sort();
    return { url: url.href, key: url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/$/, "") + url.search };
  } catch { return null; }
}

function createResearchStream({ filename, scan, outcomes = () => [], now = Date.now }) {
  const { DatabaseSync } = require("node:sqlite");
  if (filename !== ":memory:") mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY, category TEXT NOT NULL, t INTEGER NOT NULL, title TEXT NOT NULL,
      url TEXT NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL, topics TEXT NOT NULL,
      seen INTEGER NOT NULL, received INTEGER, indexed INTEGER, day TEXT
    );
    CREATE INDEX IF NOT EXISTS sources_queue ON sources(seen) WHERE indexed IS NULL;
    CREATE INDEX IF NOT EXISTS sources_indexed ON sources(indexed) WHERE indexed IS NOT NULL;
    CREATE INDEX IF NOT EXISTS sources_day ON sources(day, category);
    CREATE TABLE IF NOT EXISTS outputs (
      id TEXT PRIMARY KEY, key TEXT NOT NULL, t INTEGER NOT NULL, day TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  const getSetting = db.prepare("SELECT value FROM settings WHERE key = ?");
  const setSetting = db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)");
  const insert = db.prepare("INSERT OR IGNORE INTO sources(id, category, t, title, url, source, kind, topics, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const results = db.prepare("INSERT OR IGNORE INTO outputs VALUES (?, ?, ?, ?)");
  const queue = db.prepare("SELECT id, category, received FROM sources WHERE indexed IS NULL ORDER BY seen LIMIT ?");
  const queued = db.prepare("SELECT count(*) n FROM sources WHERE indexed IS NULL");
  const receive = db.prepare("UPDATE sources SET received = ?, day = ? WHERE id = ? AND received IS NULL");
  const index = db.prepare("UPDATE sources SET indexed = ? WHERE id = ? AND indexed IS NULL");
  const inputCounts = db.prepare("SELECT category, count(*) n FROM sources WHERE day = ? GROUP BY category");
  const indexedCount = db.prepare("SELECT count(*) n FROM sources WHERE day = ? AND indexed IS NOT NULL");
  const outcomeCounts = db.prepare("SELECT key, count(*) n FROM outputs WHERE day = ? GROUP BY key");
  const publisherCounts = db.prepare("SELECT count(DISTINCT source) n FROM sources WHERE day = ? AND indexed IS NOT NULL");
  const recent = db.prepare("SELECT category, t, title, url, source, kind, topics FROM sources WHERE indexed IS NOT NULL AND (? = '' OR category = ?) AND (? = '' OR instr(lower(title || ' ' || topics || ' ' || source), lower(?)) > 0) ORDER BY indexed DESC LIMIT 80");
  const deleteOld = db.prepare("DELETE FROM sources WHERE seen < ?");
  const deleteOutputs = db.prepare("DELETE FROM outputs WHERE t < ?");
  const settings = (key, fallback) => {
    try { return JSON.parse(getSetting.get(key)?.value); } catch { return fallback; }
  };
  let status = settings("sources", []), scanAt = settings("scanAt", null), scanError = null;
  let cursor = 0, nextPrune = 0, cache = null, working = false, publishing = false;
  const epoch = randomUUID(), events = [];
  const transaction = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try { const value = fn(); db.exec("COMMIT"); return value; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  };

  function pulse(side, key, count, at) {
    if (!count) return;
    events.push({ seq: ++cursor, side, key, count, at });
    if (events.length > 480) events.shift();
    cache = null;
  }

  function add(entries, at, room) {
    for (const entry of entries) {
      if (room <= 0) break;
      const link = identity(entry.url);
      if (!link) continue;
      const category = Object.hasOwn(INPUTS, entry.category) ? entry.category : entry.kind === "news-metadata" ? "global" : "macro";
      const title = String(entry.title || "").trim().slice(0, 280);
      const source = String(entry.source || new URL(link.url).hostname).slice(0, 120);
      const topics = Array.isArray(entry.topics) ? entry.topics.slice(0, 16).map((x) => String(x).slice(0, 70)) : [];
      room -= insert.run(link.key, category, Number.isFinite(entry.t) ? entry.t : at, title || source, link.url, source,
        String(entry.kind || "feed").slice(0, 30), JSON.stringify(topics), at).changes;
    }
  }

  async function pollSources() {
    if (working || queued.get().n > MAX_QUEUE / 2) return;
    working = true;
    try {
      const result = await scan({ cursor: settings("cursor", null) });
      const at = now();
      transaction(() => {
        add(result.entries || [], at, MAX_QUEUE - queued.get().n);
        setSetting.run("cursor", JSON.stringify(result.cursor ?? null));
        setSetting.run("sources", JSON.stringify(result.sources || []));
        setSetting.run("scanAt", JSON.stringify(at));
      });
      scanAt = at;
      status = result.sources || [];
      scanError = null;
    } catch {
      scanError = "Source scan will retry.";
    } finally { working = false; cache = null; }
  }

  async function recordOutcomes() {
    if (publishing) return;
    publishing = true;
    try {
      const rows = await outcomes(), at = now(), today = DAY.format(at);
      const counts = transaction(() => {
        const added = {};
        for (const row of rows) {
          if (!["signals", "checks", "trades"].includes(row.key) || !row.id || !Number.isFinite(row.t) || DAY.format(row.t) !== today) continue;
          const newRow = results.run(`${row.key}:${row.id}`, row.key, row.t, today).changes;
          if (newRow && at - row.t < 60_000) added[row.key] = (added[row.key] || 0) + newRow;
        }
        return added;
      });
      for (const [key, count] of Object.entries(counts)) pulse("output", key, count, at);
    } finally { publishing = false; }
  }

  let credit = 0, lastDrain = 0, lastRelease = 0;
  function drain() {
    const at = now();
    if (at >= nextPrune) {
      const cutoff = at - RETENTION * 86400_000;
      transaction(() => { deleteOld.run(cutoff); deleteOutputs.run(cutoff); });
      nextPrune = at + 3600_000;
    }
    const pending = queued.get().n;
    if (!pending) return;
    // spread the queue over about ten minutes so a 15-minute GDELT batch keeps lights going until the next one,
    // but never slower than one item every two seconds while anything is waiting
    const elapsed = lastDrain ? Math.min(10, Math.max(0, (at - lastDrain) / 1000)) : 1;
    lastDrain = at; credit += elapsed * pending / 600;
    if (credit < 1 && at - lastRelease >= 2000) credit = 1;
    const take = Math.min(60, Math.floor(credit));
    if (!take) return;
    credit -= take; lastRelease = at;
    const batch = queue.all(take);
    const { received, indexed } = transaction(() => {
      const incoming = {}, day = DAY.format(at);
      let finished = 0;
      for (const item of batch) {
        if (item.received != null && item.received < at) { finished += index.run(at, item.id).changes; continue; }
        if (receive.run(at, day, item.id).changes) incoming[item.category] = (incoming[item.category] || 0) + 1;
      }
      return { received: incoming, indexed: finished };
    });
    pulse("output", "research", indexed, at);
    for (const [key, count] of Object.entries(received)) pulse("input", key, count, at);
  }

  function snapshot(after, previousEpoch) {
    const at = now(), day = DAY.format(at);
    if (!cache || cache.day !== day || at - cache.at > 1_500) {
      const counts = new Map(inputCounts.all(day).map((x) => [x.category, x.n]));
      const out = new Map(outcomeCounts.all(day).map((x) => [x.key, x.n]));
      out.set("research", indexedCount.get(day).n);
      cache = { day, at, inputs: Object.entries(INPUTS).map(([key, label]) => ({ key, label, count: counts.get(key) || 0 })),
        outputs: Object.entries(OUTPUTS).map(([key, label]) => ({ key, label, count: out.get(key) || 0 })),
        queued: queued.get().n, publishers: publisherCounts.get(day).n, sources: status, scanAt, scanError };
    }
    return { ...cache, cursor, epoch, events: Number.isSafeInteger(after) && after >= 0 && (!previousEpoch || previousEpoch === epoch)
      ? events.filter((e) => e.seq > after && at - e.at < 20_000) : [] };
  }

  function search(query, category) {
    const q = String(query || "").trim().slice(0, 80), key = Object.hasOwn(INPUTS, category) ? category : "";
    return { retentionDays: RETENTION, items: recent.all(key, key, q, q).map((item) => ({ ...item, topics: JSON.parse(item.topics) })) };
  }

  return { snapshot, search, pollSources, drain, recordOutcomes, close: () => db.close() };
}

module.exports = { createResearchStream, identity };
