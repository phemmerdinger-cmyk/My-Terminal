// What is on each trader's screens in Bot HQ: the list it last scanned, the chart it is judging and its own activity log.
// Pure: built only from what the bots recorded. Nothing recorded → an empty screen that says so. tests/hq-screens.test.js
"use strict";
const ok = (x) => Number.isFinite(x), n2 = (x) => (ok(x) ? x.toFixed(2) : "—"), pc = (x) => (ok(x) ? `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%` : "—");
const cell = (text, tone) => (tone ? { text: String(text), tone } : { text: String(text) });

// list: the swing bot's last scan (ranked); held/queued: symbols. limits: { rsiBuy }
function swingTable({ list = [], at = null, held = [], queued = [], limit = 10 }) {
  const state = (x) => (queued.includes(x.sym) ? cell("ORDER", "or") : held.includes(x.sym) ? cell(x.exitSignal ? "SELL" : "HOLD", x.exitSignal ? "down" : "up") : x.stale ? cell("NO PRICE") : x.setup ? cell("BUY", "or") : cell("wait"));
  const first = (x) => (queued.includes(x.sym) ? 0 : held.includes(x.sym) ? 1 : 2), rows = [...list].sort((a, b) => first(a) - first(b)).slice(0, limit);
  return { title: `SCAN · ${list.length} STOCKS`, at, cols: ["SYM", "PRICE", "RSI2", "200D", ""], rows: rows.map((x) => [cell(x.sym), cell(n2(x.px)), cell(ok(x.rsi2) ? x.rsi2.toFixed(0) : "—", ok(x.rsi2) && x.rsi2 < 10 ? "or" : null), cell(x.last > x.m200 ? "above" : "below", x.last > x.m200 ? "up" : "down"), state(x)]) };
}
// bars: this session's minutes per ETF ({ SYM: [{ m, o, h, l, c }] } with m = 570 at the session's first minute)
function dayTable({ bars = {}, minutes = 5, positions = {}, entries = {}, tried = {}, late = 2, name = "" }) {
  const rows = Object.entries(bars).map(([sym, b]) => {
    const first = b.filter((x) => x.m >= 570 && x.m < 570 + minutes), last = b.at(-1), hi = first.length ? Math.max(...first.map((x) => x.h)) : null, lo = first.length ? Math.min(...first.map((x) => x.l)) : null, p = positions[sym];
    const st = p ? cell(p.dir === "short" ? "SHORT" : "LONG", "or") : entries[sym] ? cell("ORDER", "or") : tried[sym] ? cell("done") : !last ? cell("no data") : last.m < 570 + minutes - 1 ? cell("range…") : last.m > 570 + minutes - 1 + late ? cell("no trade") : cell("deciding", "or");
    return [cell(sym), cell(n2(last && last.c)), cell(n2(hi)), cell(n2(lo)), st];
  });
  return { title: `OPENING RANGE · ${minutes} MIN${name ? " · " + name.toUpperCase() : ""}`, cols: ["ETF", "LAST", "HIGH", "LOW", ""], rows };
}
function quantTable({ decision, positions = {}, orders = [] }) {
  if (!decision) return { title: "12-MONTH MOMENTUM", cols: [], rows: [] };
  const w = decision.target || {}, held = Object.keys(positions);
  return { title: `MOMENTUM · CLOSE OF ${decision.d}`, cols: ["ASSET", "12-MO", "HOLD", ""], rows: (decision.ranked || []).slice(0, 10).map((r) => { const o = orders.find((x) => x.sym === r.s), m = r.m12;
    return [cell(r.s), cell(pc(m), ok(m) ? (m >= 0 ? "up" : "down") : null), cell(ok(w[r.s]) ? `${Math.round(w[r.s] * 100)}%` : "0%"), o ? cell(o.side, "or") : held.includes(r.s) ? cell("HOLD", "up") : cell("")]; }) };
}
// a chart with the levels the bot compares the price with
function chart(sym, what, vals, levels = []) { const v = (vals || []).filter((x) => ok(x) && x > 0); return v.length > 1 ? { sym, what, vals: v, levels: levels.filter((l) => ok(l.v) && l.v > 0) } : null; }
const log = (activity, limit = 12) => [...(activity && activity.current ? [{ t: activity.current.at, now: true, text: `${activity.current.sym ? activity.current.sym + ": " : ""}${activity.current.title}`, why: activity.current.why }] : []),
  ...((activity && activity.events) || []).map((e) => ({ t: e.t, text: `${e.sym ? e.sym + ": " : ""}${e.title}`, why: e.why }))].slice(0, limit);
module.exports = { swingTable, dayTable, quantTable, chart, log };
