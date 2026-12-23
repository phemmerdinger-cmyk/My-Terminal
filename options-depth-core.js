// What an option chain says about the next move. Pure; tests/desk-pages-core.test.js.
"use strict";
const ok = Number.isFinite;
// A two-sided market if there is one, else the last trade (marked as such). No price → null, never a guess.
const mid = (o) => (!o ? null : o.bid > 0 && o.ask > 0 && o.ask >= o.bid ? { p: (o.bid + o.ask) / 2, live: true } : o.last > 0 ? { p: o.last, live: false } : null);
function read(chain) {
  const px = chain.underlyingPrice; if (!(px > 0)) return null;
  const puts = new Map(chain.puts.map((o) => [o.strike, o])), both = chain.calls.filter((c) => puts.has(c.strike)).sort((a, b) => Math.abs(a.strike - px) - Math.abs(b.strike - px));
  for (const c of both.slice(0, 3)) { const p = puts.get(c.strike), a = mid(c), b = mid(p); if (!a || !b) continue;
    const move = a.p + b.p, ivs = [c.iv, p.iv].filter((x) => x > 0.02 && x < 5), sum = (l, k) => l.reduce((t, o) => t + (o[k] || 0), 0), cv = sum(chain.calls, "volume"), pv = sum(chain.puts, "volume");
    return { expiry: chain.expiry, strike: c.strike, move, pct: move / px, lo: px - move, hi: px + move, iv: ivs.length ? ivs.reduce((x, y) => x + y, 0) / ivs.length : null, live: a.live && b.live, callVol: cv, putVol: pv, putCall: cv > 0 ? pv / cv : null }; }
  return null;
}
function realized(closes, n) { const c = closes.filter((x) => x > 0).slice(-(n + 1)); if (c.length < n + 1) return null; const r = c.slice(1).map((x, i) => Math.log(x / c[i])), m = r.reduce((a, b) => a + b, 0) / r.length; return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252); }
// hist: [{ d, iv }] recorded by this site once a day. A rank needs at least 20 days of it.
function rank(hist, iv) { const h = (hist || []).map((x) => x.iv).filter(ok); if (h.length < 20 || !ok(iv)) return { days: h.length, rank: null }; return { days: h.length, rank: h.filter((x) => x < iv).length / h.length, lo: Math.min(...h), hi: Math.max(...h) }; }

// ---- quarterly report: newest quarter against the same quarter a year earlier. facts: SEC company facts (us-gaap)
const LINES = [["Revenue", ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerIncludingAssessedTax"], true], ["Operating income", ["OperatingIncomeLoss"], true], ["Net income", ["NetIncomeLoss", "ProfitLoss"], true], ["Research spending", ["ResearchAndDevelopmentExpense"], true],
  ["Cash", ["CashAndCashEquivalentsAtCarryingValue"], false], ["Money owed by customers", ["AccountsReceivableNetCurrent"], false], ["Inventory", ["InventoryNet"], false], ["Long-term debt", ["LongTermDebtNoncurrent", "LongTermDebt"], false], ["Shares outstanding", ["CommonStockSharesOutstanding"], false]];
const span = (x) => (Date.parse(x.end) - Date.parse(x.start)) / 864e5, near = (a, b, d) => Math.abs(Date.parse(a) - Date.parse(b)) < d * 864e5;
function quarter(facts) {
  const g = (facts && facts["us-gaap"]) || {}, series = (tags, flow) => { let best = []; for (const t of tags) { const u = g[t] && g[t].units, l = u && (u.USD || u.shares); if (!l) continue; const by = new Map(); for (const x of l) if (/^10-[QK]/.test(x.form || "") && (flow ? x.start && span(x) > 80 && span(x) < 100 : !x.start)) { const o = by.get(x.end); if (!o || x.filed > o.filed) by.set(x.end, x); } const s = [...by.values()].sort((a, b) => (a.end < b.end ? 1 : -1)); if (s.length && (!best.length || s[0].end > best[0].end)) best = s; } return best; };
  const all = LINES.map(([name, tags, flow]) => ({ name, s: series(tags, flow) })), end = all.filter((x) => LINES.find((l) => l[0] === x.name)[2]).map((x) => x.s[0] && x.s[0].end).filter(Boolean).sort().pop(); if (!end) return null;
  const rows = []; let filed = null, form = null; for (const { name, s } of all) { const a = s.find((x) => near(x.end, end, 8)); if (!a) continue; const yr = new Date(Date.parse(a.end) - 365 * 864e5).toISOString().slice(0, 10), b = s.find((x) => near(x.end, yr, 12)); if (!b) continue; filed = filed && filed > a.filed ? filed : a.filed; form = a.form; rows.push({ name, now: a.val, then: b.val, change: b.val > 0 ? a.val / b.val - 1 : null }); }
  const f = Object.fromEntries(rows.map((r) => [r.name, r])), flags = [], ch = (k) => f[k] && f[k].change, p = (x) => `${Math.abs(x * 100).toFixed(0)}%`;
  if (ok(ch("Revenue"))) { const r = ch("Revenue"); if (ok(ch("Money owed by customers")) && ch("Money owed by customers") > r + 0.1) flags.push(`Money owed by customers grew ${p(ch("Money owed by customers") - r)} faster than revenue. Sales may be booked before they are paid.`); if (ok(ch("Inventory")) && ch("Inventory") > r + 0.15) flags.push(`Inventory grew ${p(ch("Inventory") - r)} faster than revenue. Goods may be selling slower.`); }
  if (f["Net income"] && f["Net income"].now < 0 && f["Net income"].then > 0) flags.push("Went from a profit to a loss."); if (f["Net income"] && f["Net income"].now > 0 && f["Net income"].then < 0) flags.push("Went from a loss to a profit.");
  if (ch("Shares outstanding") > 0.03) flags.push(`${p(ch("Shares outstanding"))} more shares than a year ago, so each share owns less of the company.`); if (ch("Shares outstanding") < -0.02) flags.push(`${p(ch("Shares outstanding"))} fewer shares than a year ago (buybacks).`); if (ch("Long-term debt") > 0.25) flags.push(`Long-term debt is up ${p(ch("Long-term debt"))}.`);
  if (f.Revenue && f["Operating income"] && f.Revenue.then > 0 && f.Revenue.now > 0) { const a = f["Operating income"].now / f.Revenue.now, b = f["Operating income"].then / f.Revenue.then; if (Math.abs(a - b) >= 0.02) flags.push(`Operating margin ${a > b ? "rose" : "fell"} from ${(b * 100).toFixed(1)}% to ${(a * 100).toFixed(1)}%.`); }
  return rows.length ? { end, filed, form, rows, flags } : null;
}
// Federal Reserve meeting days from its own calendar page. The decision comes on the last day at 2 PM ET.
function fedDates(html) {
  const M = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }, out = [], parts = String(html).split(/(\d{4}) FOMC Meetings/);
  for (let i = 1; i < parts.length; i += 2) for (const m of parts[i + 1].matchAll(/fomc-meeting__month[^>]*>\s*<strong>([^<]+)<[\s\S]*?fomc-meeting__date[^>]*>([^<]+)</g)) { if (/notation|unscheduled|cancel/i.test(m[2])) continue; const days = m[2].match(/\d+/g), mo = M[m[1].trim().split("/").pop().slice(0, 3).toLowerCase()]; if (!days || mo == null) continue; out.push({ date: new Date(Date.UTC(+parts[i], mo, +days[days.length - 1])).toISOString().slice(0, 10), forecasts: m[2].includes("*") }); }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
module.exports = { read, realized, rank, quarter, fedDates };
