// U.S. economic calendar (pure; tests/econ-calendar-core.test.js).
// Forecast and previous come from the free weekly Forex Factory feed. That feed has no actuals, so the actual is the
// agency's own number (BLS, or FRED when a key is set), captured once after the release and never overwritten: later
// revisions don't rewrite what the market saw. No match → no actual and no surprise; nothing is estimated.
"use strict";
const DAY = 864e5;
const KEEP_DAYS = 120, CAPTURE_DAYS = 10;
// how a feed title maps to an agency series. calc: mom = % change on the month before, diffK = change in thousands, level = as is
const MATCH = [
  { title: /^CPI m\/m$/i, key: "CPI", calc: "mom", src: "BLS" },
  { title: /^Core CPI m\/m$/i, key: "CORECPI", calc: "mom", src: "BLS" },
  { title: /^CPI y\/y$/i, key: "CPINSA", calc: "yoy", src: "BLS" },
  { title: /^Unemployment Rate$/i, key: "UNRATE", calc: "level", src: "BLS" },
  { title: /^Non-Farm Employment Change$/i, key: "PAYROLLS", calc: "diffK", src: "BLS" },
  { title: /^Core PCE Price Index m\/m$/i, key: "COREPCE", calc: "mom", src: "BEA via FRED" },
];
const ruleFor = (title) => MATCH.find((m) => m.title.test(String(title || "").trim())) || null;

// "0.3%" → 0.3 · "175K" → 175 (thousands) · "1.2M" → 1200 (thousands) · "" → null
function num(s) {
  const m = String(s == null ? "" : s).replace(/,/g, "").trim().match(/^<?(-?\d+(?:\.\d+)?)\s*([%KMB]?)$/i);
  if (!m) return null;
  return +m[1] * ({ M: 1000, B: 1e6 }[m[2].toUpperCase()] || 1);
}
function parseFeed(rows) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.country !== "USD" || !r.title) continue;
    const t = Date.parse(r.date); if (!Number.isFinite(t)) continue;
    const impact = String(r.impact || ""); if (!/^(High|Medium|Low)$/i.test(impact)) continue;
    const title = String(r.title).trim().slice(0, 80);
    out.push({ id: `${title}|${new Date(t).toISOString().slice(0, 10)}`, t, title, impact: impact.toLowerCase(), forecast: String(r.forecast || "").slice(0, 16), previous: String(r.previous || "").slice(0, 16) });
  }
  return out.sort((a, b) => a.t - b.t);
}
// new feed rows into the saved list. After the release time the saved forecast is frozen.
function merge(saved, fresh, now = Date.now()) {
  const by = new Map((saved || []).filter((e) => e && e.t > now - KEEP_DAYS * DAY).map((e) => [e.id, e]));
  for (const e of fresh || []) {
    const old = by.get(e.id);
    if (!old) by.set(e.id, { ...e });
    else if (now < old.t) by.set(e.id, { ...old, ...e });
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}
const monthBefore = (t) => { const d = new Date(t); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10); };
const shift = (d, months) => { const x = new Date(d + "T00:00:00Z"); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + months, 1)).toISOString().slice(0, 10); };
// rows: [["YYYY-MM-01", level]]. The release must be about the month before it came out; anything else → null.
function actualFrom(rule, rows, t) {
  const by = new Map(rows || []), d = monthBefore(t), v = by.get(d), p = by.get(shift(d, rule.calc === "yoy" ? -12 : -1));
  if (!Number.isFinite(v)) return null;
  if (rule.calc === "level") return +v.toFixed(1);
  if (!Number.isFinite(p) || !p) return null;
  return rule.calc === "diffK" ? Math.round(v - p) : +((v / p - 1) * 100).toFixed(1);
}
const needsActual = (e, now = Date.now()) => e.actual == null && !!ruleFor(e.title) && now > e.t && now - e.t < CAPTURE_DAYS * DAY;
function fill(events, seriesByKey, now = Date.now()) {
  return events.map((e) => {
    if (!needsActual(e, now)) return e;
    const rule = ruleFor(e.title), a = actualFrom(rule, seriesByKey[rule.key], e.t);
    if (a == null) return e;
    const f = num(e.forecast);
    return { ...e, actual: a, actualSrc: rule.src, capturedAt: now, surprise: f == null ? null : +(a - f).toFixed(2), unit: rule.calc === "diffK" ? "K" : "%" };
  });
}
module.exports = { MATCH, ruleFor, num, parseFeed, merge, actualFrom, needsActual, fill, KEEP_DAYS, CAPTURE_DAYS };
