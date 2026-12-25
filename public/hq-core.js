/* Bot HQ — pure helpers for the bot control room (public/hq.html). Turns the bots' own API answers into one
 * common shape and computes the per-bot breakdowns (monthly grid, weekday/hour, drawdown, pipeline). Nothing is
 * estimated: a number the bots didn't record shows as missing. Shared with the Node tests. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.MDHQCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const ET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23" });
  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

  // ---- one shape for every bot: { id, name, group, value, start, ret, benchRet, equity:[{d,v,b}], positions, trades, plans, status }
  function fromMain(kind, j) {
    if (!j || j.error) return null;
    const name = { swing: "Swing bot", day: "Day trader", quant: "Quant trader" }[kind];
    const start = num(j.startValue) || 30000;
    const eq = (j.equity || []).map((p) => ({ d: p.d, v: num(p.v), b: num(p.spx ?? p.s) })).filter((p) => p.v != null);
    const b0 = num(j.spx0) || (eq.find((p) => p.b != null) || {}).b || null, bNow = num(j.spxNow);
    const trades = (j.trades || []).slice(0, 400).map((t) => ({ t: num(t.t), side: t.side, sym: t.sym, shares: num(t.shares), price: num(t.price), pnl: num(t.pnl), why: t.why || t.reason || "" }));
    const plans = kind === "swing" ? ((j.plan && j.plan.orders) || []).map((o) => ({ side: o.side, sym: o.sym, amount: num(o.amount), why: o.why, when: "at the open" }))
      .concat(((j.pending && j.pending.orders) || []).map((o) => ({ side: o.side, sym: o.sym, amount: null, why: o.why, when: "waiting for a fresh quote" })))
      : kind === "quant" ? ((j.pending && j.pending.orders) || []).map((o) => ({ side: o.side, sym: o.sym, amount: num(o.shares) && num(o.referencePrice) ? o.shares * o.referencePrice : null, why: j.pending.why, when: "next real price within 1%, or the open" }))
      : Object.entries(j.entries || {}).map(([sym, f]) => ({ side: f.side > 0 ? "BUY" : "SHORT", sym, amount: null, why: "approved entry waiting for its bar", when: "next bar" }));
    const positions = (j.positions || []).map((p) => ({ sym: p.sym, value: num(p.value), pnl: num(p.pnl), weight: num(p.weight), note: p.setup || p.name || null, short: p.dir === "short" || p.shares < 0 }));
    const value = num(j.value) ?? (eq.length ? eq[eq.length - 1].v : start);
    return { id: kind, name, group: "main", value, start, ret: value / start - 1, benchRet: b0 && bNow ? bNow / b0 - 1 : null,
      equity: eq, positions, trades, plans, status: j.status || (j.marketOpen ? "Trading live" : "Market closed"),
      detail: kind === "quant" && j.latest ? `Regime: ${j.latest.regime}${j.latest.rawRegime && j.latest.rawRegime !== j.latest.regime ? ` (raw ${j.latest.rawRegime})` : ""}` : kind === "swing" && j.lastScan ? (j.lastScan.stress ? `Defense mode: ${j.lastScan.stress}` : j.lastScan.caution ? `Caution: ${j.lastScan.caution}` : j.lastScan.riskOff ? "S&P below its 200-day: keeps 20% cash" : "Normal mode") : null,
      teamwork: j.teamwork || null };
  }
  function fromLab(lab) {
    return (lab && lab.experiments || []).map((e) => ({ id: e.id, name: e.label, group: "lab", value: num(e.value), start: 30000, ret: num(e.value) != null ? e.value / 30000 - 1 : null,
      benchRet: null, equity: [], positions: [], trades: [], plans: [], status: e.notice || "", openCount: num(e.positions), queued: num(e.pending), closed: num(e.closed),
      toughness: e.toughness || null, shadowReturn: num(e.shadowReturn), drawdown: num(e.drawdown) }));
  }

  // the nine desk traders (/api/desk-traders); equity comes from its return curve against the S&P over the same dates
  function fromDesk(desk, j) {
    return ((j && j.traders) || []).filter((t) => !t.main).map((t) => ({ id: t.id, name: t.name, group: "desk", desk: desk || t.desk, value: num(t.value), start: num(t.start) || 30000, ret: num(t.ret), benchRet: num(t.spxRet),
      equity: (t.curve || []).filter((p) => num(p.r) != null).map((p) => ({ d: p.d, v: t.start * (1 + p.r), b: num(p.s) == null ? null : 1 + p.s })),
      positions: (t.positions || []).map((p) => ({ sym: p.sym, value: num(p.value), pnl: num(p.pnl), weight: null, note: p.shares < 0 ? "short" : null, short: p.shares < 0 })),
      trades: (t.log || []).map((x) => ({ t: num(x.t), side: x.side, sym: x.sym, shares: num(x.shares), price: num(x.price), pnl: num(x.pnl), why: x.why || "", cost: num(x.cost) })),
      plans: (t.pending || []).map((o) => ({ side: o.weight === 0 ? "EXIT" : o.weight < 0 ? "SHORT" : "BUY", sym: o.sym, amount: null, why: o.why, when: o.openDay ? "next real price in its limit, or the open" : "next price" })),
      fills: num(t.trades), status: t.error || t.note || (t.trades ? "Running" : "No trades yet"), detail: t.style || null, costs: num(t.costs), guard: num(t.guard) ?? 1, stoppedToday: !!t.stoppedToday, stale: !!t.stale, error: t.error || null }));
  }
  const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
  // ---- the scoreboard: every bot on one line, best lead over the S&P 500 first; bots that never traded go last
  function board(bots, now = Date.now()) {
    const today = DAY.format(now), deskOf = { swing: "Swing", day: "Day", quant: "Quant", news: "News", portfolio: "Portfolio" };
    const rows = bots.filter((b) => b.group !== "lab").map((b) => { const started = (b.fills ?? b.trades.length) > 0, pnl = b.value != null ? b.value - b.start : null;
      return { id: b.id, name: b.name, desk: deskOf[b.desk || b.id] || "", main: b.group === "main", started, value: b.value, pnl, ret: b.ret, bench: b.benchRet, lead: started && b.ret != null && b.benchRet != null ? b.ret - b.benchRet : null,
        open: b.positions.length, today: b.trades.filter((t) => t.t && /^(BUY|SELL|SHORT|COVER)$/.test(t.side) && DAY.format(t.t) === today).length, status: b.status,
        tone: !started || pnl == null ? "wait" : pnl >= 0.5 ? "up" : pnl <= -0.5 ? "down" : "flat" }; });
    rows.sort((a, b) => (b.started - a.started) || ((b.lead ?? -9) - (a.lead ?? -9)));
    const on = rows.filter((r) => r.started);
    return { rows, total: rows.length, started: on.length, profitable: on.filter((r) => r.tone === "up").length, ahead: on.filter((r) => r.lead > 0).length, judged: on.filter((r) => r.lead != null).length,
      pnl: on.reduce((a, r) => a + (r.pnl || 0), 0), open: rows.reduce((a, r) => a + r.open, 0), today: rows.reduce((a, r) => a + r.today, 0) };
  }
  // ---- what needs the owner, worst first. Only problems the servers actually reported.
  const RANK = { high: 0, med: 1, info: 2 };
  function attention({ rh, desks = {}, bots = [], my, sys, doctor, failed = [] } = {}, now = Date.now()) {
    const out = [], add = (level, title, text, go) => out.push({ level, title, text, go: go || null }), day = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
    if (failed.length) add("high", "Some bots can't be reached", `No answer from: ${failed.join(", ")}. Figures shown for them are the last ones received.`);
    if (rh) {
      const recent = rh.lastOk && now - rh.lastOk < 20 * 60e3;
      if (!rh.connected) add("info", "Overnight trading is off", "Robinhood isn't connected, so no bot can trade 9 PM to 4 AM. They trade every other hour.", { url: "/trade", label: "Connect on Trade Desk" });
      else if (rh.lastError) add("high", "Robinhood login isn't working", `${rh.lastError} Until then no bot can trade 9 PM to 4 AM.`, { url: "/trade", label: "Open Trade Desk, then RH" });
      else if (rh.overnightNow && !recent) add("high", "No overnight prices arriving", "Robinhood is connected but hasn't sent a price in 20 minutes, so the bots are waiting.", { url: "/trade", label: "Open Trade Desk, then RH" });
      else if (rh.expiresAt && rh.expiresAt < now && !recent) add("med", "Robinhood login has expired", `It ran out ${day(rh.expiresAt)}. The server tries to renew it at 8 PM; if that fails, paste a fresh one.`, { url: "/trade", label: "Open Trade Desk, then RH" });
    }
    for (const [d, j] of Object.entries(desks)) if (j && j.fault) add("med", `${d[0].toUpperCase() + d.slice(1)} desk had a problem on its last check`, String(j.fault).slice(0, 240));
    for (const b of bots) {
      if (b.error) add("med", b.name, b.error, { bot: b.id });
      if (b.stoppedToday) add("med", `${b.name} stopped for today`, "It lost 3% today, its daily limit. It starts again next session.", { bot: b.id });
      if (b.guard < 1) add("med", `${b.name} is trading at ${Math.round(b.guard * 100)}% size`, "Its account is at least 10% below its peak.", { bot: b.id });
      if (b.stale) add("info", `${b.name}: old price`, "A live price is missing for something it holds, so its value may be out of date.", { bot: b.id });
    }
    const bare = ((my && my.positions) || []).filter((p) => p.stop == null), w = my && my.value > 0 ? bare.reduce((a, p) => a + Math.abs(p.value || 0), 0) / my.value : null;
    if (bare.length) add("med", `My Trader: ${bare.length} position${bare.length > 1 ? "s" : ""} without a stop loss`, `${bare.map((p) => p.sym).join(", ")}${w != null ? `, ${Math.round(w * 100)}% of your paper account` : ""}.`, { url: "/trade", label: "Set stops" });
    const down = ((sys && sys.sources) || []).filter((s) => s.lastFail && now - s.lastFail < 30 * 60e3 && (!s.lastOk || s.lastFail > s.lastOk));
    if (down.length) add("med", "Data sources failing", `${down.map((s) => s.name).join(", ")}. The last request to each failed in the past 30 minutes.`, { view: "machines", label: "Machines" });
    if (sys && sys.scheduler && sys.scheduler.error) add("med", "The analyst's scheduler reported an error", String(sys.scheduler.error).slice(0, 240), { view: "machines", label: "Machines" });
    if (sys && sys.config && sys.config.durableStorage === false) add("high", "Bot records aren't being saved", "Durable storage is off, so a restart can lose them.", { view: "machines", label: "Machines" });
    const hf = doctor && doctor.headOfFinance && doctor.headOfFinance.status;
    if (hf && hf.level === "owner") add("high", "Head of Finance needs you", hf.text, { bot: "coach", label: "Open" });
    for (const f of ((doctor && doctor.findings) || []).filter((x) => x.fix !== "auto").slice(0, 5)) add("med", f.fix === "code" ? "Needs a code fix" : "System check", String(f.text).slice(0, 260));
    if (sys && sys.config && sys.config.fredKey === false) add("info", "Some economic data is missing", "GDP, core PCE and credit spreads need a free FRED_API_KEY on the server.");
    return out.sort((a, b) => RANK[a.level] - RANK[b.level]);
  }

  // ---- the bot map: who gives what to whom (only links the server code really has), and events that crossed them
  const LINKS = [["prices", "*", "live prices"], ["headlines", "news-wire", "company headlines"], ["headlines", "pf-aggressive", "bad news on a holding"], ["headlines", "pf-average", "bad news on a holding"], ["headlines", "pf-safety", "bad news on a holding"],
    ["research", "swing", "red flags before a buy"], ["research", "quant", "market stress"], ["scan", "pf-aggressive", "ranked stocks"], ["scan", "pf-average", "ranked stocks"], ["scan", "pf-safety", "ranked stocks"],
    ...["swing", "day", "quant"].flatMap((b) => [["risk", b, "size limits and loss stops"], ["coach", b, "rule fixes"]]), ...["news-wire", "pf-aggressive", "pf-average", "pf-safety"].map((b) => ["review", b, "nightly review"])];
  const linksFor = (bots) => LINKS.flatMap(([from, to, what]) => (to === "*" ? bots.map((b) => ({ from, to: b.id, what })) : bots.some((b) => b.id === to) ? [{ from, to, what }] : []));
  function mapEvents({ bots = [], auto, swing } = {}, now = Date.now(), span = 24 * 3600e3) {
    const out = [], from = { news: "headlines", scan: "scan", review: "review" };
    for (const e of (auto && auto.flow) || []) if (from[e.from]) out.push({ t: e.t, from: from[e.from], to: e.to, what: e.what });
    for (const b of bots) for (const x of b.trades) if (/^(BUY|SELL|SHORT|COVER)$/.test(x.side)) out.push({ t: x.t, from: "prices", to: b.id, what: `${x.side} ${x.sym}${x.price != null ? ` at $${x.price.toFixed(2)}` : ""}`, trade: true });
    for (const c of (swing && swing.teamwork && swing.teamwork.checks) || []) out.push({ t: c.t, from: "research", to: "swing", what: `${c.verdict === "veto" ? "Blocked" : "Warned about"} ${c.sym}: ${c.note}` });
    return out.filter((e) => e.t && e.t <= now + 60e3 && now - e.t < span).sort((a, b) => b.t - a.t).slice(0, 80);
  }
  // ---- how alike two bots are. With 10 or more shared days: their accounts' own daily returns. Before that: what they hold
  // today, run over past daily prices (an estimate, labelled so). history: { days, r: { SYM: [daily return or null] } }
  function pearson(a, b, min) {
    const p = a.map((x, i) => [x, b[i]]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y)), n = p.length; if (n < min) return null;
    const mx = p.reduce((s, q) => s + q[0], 0) / n, my = p.reduce((s, q) => s + q[1], 0) / n; let xy = 0, xx = 0, yy = 0;
    for (const [x, y] of p) { xy += (x - mx) * (y - my); xx += (x - mx) ** 2; yy += (y - my) ** 2; }
    return xx > 1e-12 && yy > 1e-12 ? Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy))) : null;
  }
  function correlations(bots, history = null) {
    const own = bots.map((b) => { const m = new Map(), e = [...new Map(b.equity.map((p) => [p.d, p.v])).entries()]; for (let i = 1; i < e.length; i++) if (e[i - 1][1] > 0) m.set(e[i][0], e[i][1] / e[i - 1][1] - 1); return m; });
    const held = bots.map((b) => { if (!history || !b.positions.length) return null; let all = 0, known = 0; const parts = [];
      for (const p of b.positions) { const v = Math.abs(p.value || 0), r = history.r[p.sym]; all += v; if (r && v) { known += v; parts.push([p.short ? -v : v, r]); } }
      return all > 0 && known >= all * 0.8 ? history.days.map((_, i) => parts.every(([, r]) => Number.isFinite(r[i])) ? parts.reduce((s, [v, r]) => s + v * r[i], 0) / known : null) : null; });
    const cell = (i, j) => {
      const days = [...own[i].keys()].filter((d) => own[j].has(d)), real = days.length >= 10 ? pearson(days.map((d) => own[i].get(d)), days.map((d) => own[j].get(d)), 10) : null;
      if (real != null) return { r: real, by: "returns", n: days.length };
      const est = held[i] && held[j] ? pearson(held[i], held[j], 30) : null; if (est != null) return { r: est, by: "holdings" };
      return { r: null, by: null, why: !bots[i].positions.length || !bots[j].positions.length ? "in cash" : "not enough price history" };
    };
    return bots.map((_, i) => bots.map((__, j) => (i === j ? { r: 1, by: "self" } : i < j ? cell(i, j) : null))).map((row, i, m) => row.map((x, j) => x || m[j][i]));
  }
  // Move labels up until none covers another. boxes: [{ x (centre), y (top), w, h }], front ones first; returns new tops.
  function spread(boxes, gap = 4) {
    const placed = [];
    return boxes.map((b) => { let y = b.y, hit = true, n = 0;
      while (hit && n++ < 60) { hit = false; for (const q of placed) if (Math.abs(q.x - b.x) < (q.w + b.w) / 2 + gap && y < q.y + q.h + gap && y + b.h + gap > q.y) { y = q.y - b.h - gap; hit = true; } }
      placed.push({ ...b, y }); return y; });
  }

  // ---- breakdowns
  function drawdowns(eq) { let hi = -Infinity; return eq.map((p) => { hi = Math.max(hi, p.v); return { d: p.d, dd: hi > 0 ? p.v / hi - 1 : 0 }; }); }
  function monthly(eq) {
    const last = new Map(), first = new Map();
    for (const p of eq) { const m = String(p.d).slice(0, 7); if (!first.has(m)) first.set(m, p.v); last.set(m, p.v); }
    const months = [...last.keys()]; let prev = null;
    return months.map((m) => { const start = prev ?? first.get(m), end = last.get(m); prev = end; return { m, ret: start ? end / start - 1 : null }; });
  }
  // closed trades (with P&L) grouped by New York weekday and hour of the exit
  function whenItWorks(trades) {
    const by = (k) => { const o = {}; for (const t of trades) { if (t.pnl == null || !t.t) continue; const key = k(t); const b = o[key] || (o[key] = { n: 0, wins: 0, pnl: 0 }); b.n++; b.wins += t.pnl > 0; b.pnl += t.pnl; } return o; };
    const parts = (t) => { const f = Object.fromEntries(ET.formatToParts(new Date(t.t)).map((x) => [x.type, x.value])); return f; };
    const wd = by((t) => parts(t).weekday), hr = by((t) => +parts(t).hour);
    return { weekday: WEEKDAYS.map((d) => ({ key: d, ...(wd[d] || { n: 0, wins: 0, pnl: 0 }) })),
      hour: Array.from({ length: 7 }, (_, i) => i + 9).map((h) => ({ key: h, ...(hr[h] || { n: 0, wins: 0, pnl: 0 }) })) };
  }
  function stats(trades) {
    const c = trades.filter((t) => t.pnl != null), w = c.filter((t) => t.pnl > 0), l = c.filter((t) => t.pnl <= 0);
    const gw = w.reduce((a, t) => a + t.pnl, 0), gl = -l.reduce((a, t) => a + t.pnl, 0);
    return { closed: c.length, winRate: c.length ? w.length / c.length : null, profitFactor: gl > 0 ? gw / gl : null, net: gw - gl };
  }

  // ---- the research → trade pipeline, counted from what the analyst and bots actually recorded
  function pipeline({ spider, signals, swing } = {}, now = Date.now()) {
    const st = spider && spider.stats || {};
    const scanned = swing && swing.lastScan ? (swing.lastScan.top || []).length : null;
    const checks = swing && swing.teamwork ? swing.teamwork.checks || [] : [];
    const filled = swing ? (swing.trades || []).filter((t) => now - (t.t || 0) < 7 * 864e5).length : null;
    return [
      { key: "jobs", label: "Research jobs", value: num(st.total ?? st.jobs), note: "spider jobs run" },
      { key: "findings", label: "Findings", value: num(st.memory), note: "in research memory" },
      { key: "signals", label: "Signals", value: signals && signals.items ? signals.items.length : null, note: "named research signals" },
      { key: "ranked", label: "Ranked", value: scanned, note: "top swing candidates" },
      { key: "checked", label: "Checked", value: checks.length, note: "pre-buy vetoes/cautions" },
      { key: "traded", label: "Traded", value: filled, note: "swing fills, last 7 days" },
    ];
  }

  // ---- one live feed: spider jobs, bot trades, pre-buy checks (newest first)
  function feed({ spider, bots = [], checks = [] } = {}, limit = 40) {
    const out = [];
    for (const j of (spider && spider.recent) || []) out.push({ t: j.ended || j.started, who: "Analyst", kind: j.status === "error" ? "error" : "research", text: j.label + (j.summary ? ` — ${j.summary}` : "") });
    for (const b of bots) for (const t of (b.trades || []).slice(0, 15)) out.push({ t: t.t, who: b.name, kind: t.side === "BUY" || t.side === "SHORT" ? "buy" : "sell", text: `${t.side} ${t.sym}${t.pnl != null ? ` (${t.pnl >= 0 ? "+" : "−"}$${Math.abs(t.pnl).toFixed(0)})` : ""} — ${String(t.why || "").slice(0, 120)}` });
    for (const c of checks) out.push({ t: c.t, who: "Swing bot", kind: c.verdict === "veto" ? "veto" : "check", text: `${c.sym}: ${c.note}` });
    return out.filter((x) => x.t).sort((a, b) => b.t - a.t).slice(0, limit);
  }

  // ---- counts per time bucket (for the source/output sparklines): oldest → newest
  function buckets(times, { now = Date.now(), size = 30 * 60e3, n = 12 } = {}) {
    const out = Array(n).fill(0);
    for (const t of times) { const k = Math.floor((now - t) / size); if (k >= 0 && k < n) out[n - 1 - k]++; }
    return out;
  }
  // which spider categories feed which brain input
  const SOURCES = [["SEC filings", ["filing", "insider", "fundamentals"]], ["News & movers", ["news", "mover", "company"]], ["Earnings", ["earnings"]], ["Macro & markets", ["macro", "policy", "market", "sector", "pattern"]]];
  function sourceCounts(finds, now = Date.now()) {
    return SOURCES.map(([label, cats]) => { const ds = finds.filter((d) => cats.includes(d.cat)); return { label, n: ds.length, spark: buckets(ds.map((d) => d.u || d.t || 0), { now }) }; });
  }

  // A snapshot sets the display totals. Only new, individually recorded events can animate the wires.
  function flowPulses(events, cursor, now) {
    if (!Number.isSafeInteger(cursor) || !Array.isArray(events)) return [];
    const bySeq = new Map();
    for (const event of events) {
      if (!event || !Number.isSafeInteger(event.seq) || event.seq <= cursor) continue;
      if (!["input", "output"].includes(event.side) || typeof event.key !== "string" || !event.key) continue;
      if (event.count != null && (!Number.isSafeInteger(event.count) || event.count < 1)) continue;
      bySeq.set(event.seq, event);
    }
    const recent = [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-60);
    // A group of incoming items can be represented by fewer lights to bound drawing work.
    const interval = Math.min(46, 1400 / Math.max(1, recent.length));
    return recent.flatMap(({ side, key, count }, i) => Array.from({ length: Math.min(9, count ?? 1) }, (_, item) => ({
      side, key, start: now + i * interval + item * 160,
    })));
  }
  // Reshuffle a bot's own closed trades (with replacement) to show the range of paths the same trades could take.
  function fan(trades, { start = 30000, paths = 60, seed = 11 } = {}) {
    const rets = trades.filter((t) => t.pnl != null).map((t) => t.pnl); if (rets.length < 5) return null;
    let s = seed >>> 0; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const out = []; for (let p = 0; p < paths; p++) { let v = start; const path = [v]; for (let i = 0; i < rets.length; i++) { v += rets[Math.floor(r() * rets.length)]; path.push(v); } out.push(path); }
    const actual = [start]; let v = start; for (const x of rets.slice().reverse()) { v += x; actual.push(v); }
    const finals = out.map((p) => p[p.length - 1]).sort((a, b) => a - b);
    return { paths: out, actual, p05: finals[Math.floor(0.05 * finals.length)], p50: finals[Math.floor(0.5 * finals.length)], p95: finals[Math.floor(0.95 * finals.length) - 1] ?? finals[finals.length - 1] };
  }
  // the five toughness checks as dots (true / false / null = not run)
  const dots = (t) => (t && Array.isArray(t.checks) ? t.checks.map((c) => !!c.ok) : [null, null, null, null, null]);

  // ---- the robots inside the globe. What one can say comes only from its own records, newest first.
  const ROUTINE = /^(Checking |Opening review|Next( check|:))/i; // a check that merely ran isn't news; what it found is
  function robotLines({ bot, log, extra, fallback, rule, note } = {}) {
    const out = [], add = (text, t, tone) => { const s = String(text ?? "").replace(/\s+/g, " ").trim(); if (s && !out.some((x) => x.text === s)) out.push({ text: s, t: t || null, tone: tone || null }); }, usd = (v) => `${v >= 0 ? "+" : "−"}$${Math.abs(v).toFixed(2)}`;
    for (const x of (log || []).filter((q) => !ROUTINE.test(q.text)).slice(0, 3)) add(x.text, x.t, x.tone);
    for (const x of (extra || []).filter((q) => !ROUTINE.test(q.text)).slice(0, 10)) add(x.text, x.t, x.tone);
    if (bot) {
      for (const x of (bot.trades || []).filter((q) => q.sym).slice(0, 2)) add(`${x.side} ${x.sym}${x.price != null ? ` at $${x.price.toFixed(2)}` : ""}`, x.t, /^(BUY|COVER)$/.test(x.side) ? "up" : "down");
      for (const p of (bot.positions || []).slice(0, 4)) add(`${p.short ? "Short" : "Holding"} ${p.sym}${Number.isFinite(p.pnl) ? " " + usd(p.pnl) : ""}`, null, Number.isFinite(p.pnl) ? (p.pnl >= 0 ? "up" : "down") : null);
      for (const o of (bot.plans || []).slice(0, 3)) add(`Order waiting: ${o.side} ${o.sym}`);
      if (note && !/^no trades/i.test(note)) add(note);
      if (!/^(no trades|profit|loss|waiting)?( yet)?$/i.test(String(bot.status || ""))) add(bot.status);
      if (rule) add("My rule: " + rule);
      if (!out.length && Number.isFinite(bot.value)) add(`Account $${Math.round(bot.value).toLocaleString("en-US")}`);
    }
    if (!out.length) add(fallback || "Nothing recorded yet");
    return out;
  }
  // Newest first, things that are true right now on top, and the same line from the same robot only once.
  function recent(list) { const seen = new Set(); return list.slice().sort((a, b) => (b.t ?? Infinity) - (a.t ?? Infinity) || 0).filter((x) => { const k = x.id + "|" + x.text; return !seen.has(k) && seen.add(k); }); }
  // Two boxes of seats, side by side when there is room, stacked on a phone.
  function meshLayout(nA, nB, w, h) {
    const tall = w < 520, pad = 6, lab = tall ? 26 : 40, best = (n, W, H) => { let b = null; for (let cols = 1; cols <= Math.max(1, n); cols++) { const rows = Math.ceil(n / cols) || 1, cell = W / cols, r = Math.min(cell * 0.37, (H / rows - lab) / 4.6); if (!b || r > b.r) b = { cols, rows, cell, r }; } return b; };
    const share = nA + nB ? Math.max(0.35, Math.min(0.65, nA / (nA + nB))) : 0.5, box = (x, y, W, H, n) => { const top = 26, g = best(n, W - 8, H - top - 4), rh = (H - top - 4) / g.rows, r = Math.max(5, Math.min(64, g.r));
      return { x, y, w: W, h: H, r, seats: Array.from({ length: n }, (_, i) => { const row = Math.floor(i / g.cols), inRow = Math.min(g.cols, n - row * g.cols); return { x: x + W / 2 + ((i % g.cols) - (inRow - 1) / 2) * g.cell, y: y + top + row * rh + rh / 2 - r * 0.6 - lab / 2 + 5, cell: g.cell }; }) }; };
    if (tall) { const hA = (h - pad * 3) * share; return { a: box(pad, pad, w - pad * 2, hA, nA), b: box(pad, pad * 2 + hA, w - pad * 2, h - pad * 3 - hA, nB) }; }
    const gap = 26, wA = (w - pad * 2 - gap) * share; return { a: box(pad, pad, wA, h - pad * 2, nA), b: box(pad + wA + gap, pad, w - pad * 2 - gap - wA, h - pad * 2, nB) };
  }
  // Who is wired to whom: each group is a connected web, and every trading bot is wired to the heads.
  function meshLinks(traders, heads) {
    const out = [], seen = new Set(), add = (from, to, cross) => { const k = [from, to].sort().join("|"); if (from !== to && from && to && !seen.has(k)) { seen.add(k); out.push({ from, to, cross: !!cross }); } };
    for (const g of [traders, heads]) g.forEach((id, i) => { for (const step of [1, 3, 5]) add(id, g[(i + step) % g.length]); });
    if (heads.length) traders.forEach((id, i) => { for (const n of [0, 1, 2]) add(id, heads[n < 2 ? n : 2 + (i % Math.max(1, heads.length - 2))] || heads[0], true); });
    return out;
  }
  // The next message to read out. Everyone gets a turn; every other turn goes to whoever has news from the last 10 minutes.
  function nextMessage(all, links, turn, now = Date.now()) {
    if (!all.length || !links.length) return null; const fresh = all.filter((a) => a.lines.some((l) => l.t && l.t <= now && now - l.t < 10 * 60e3));
    const hot = turn % 2 === 1 && fresh.length, pool = hot ? fresh : all, k = fresh.length ? Math.floor(turn / 2) : turn, a = pool[(k * 7) % (pool.length % 7 ? pool.length : pool.length + 1) % pool.length], lines = hot ? a.lines.filter((l) => l.t && now - l.t < 10 * 60e3) : a.lines, line = lines[Math.floor(k / pool.length) % lines.length];
    const near = links.filter((l) => l.from === a.id || l.to === a.id); if (!near.length || !line) return null; const l = near[(k * 3 + Math.floor(k / pool.length)) % near.length], to = l.from === a.id ? l.to : l.from, b = all.find((x) => x.id === to);
    return b ? { from: a.id, to, fromName: a.name, toName: b.name, text: line.text, t: line.t, tone: line.tone } : null;
  }
  return { ROUTINE, recent, robotLines, meshLayout, meshLinks, nextMessage, linksFor, mapEvents, correlations, spread, fromDesk, board, attention, fromMain, fromLab, drawdowns, monthly, whenItWorks, stats, pipeline, feed, WEEKDAYS, buckets, sourceCounts, SOURCES, flowPulses, fan, dots };
});
