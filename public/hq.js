/* Bot HQ — the bots' control room, laid out like an agentic trading desk: brain core, research map, strategies,
 * rulebook and an agent room. Reads only the bots' and the analyst's own APIs; calculations live in hq-core.js. */
(function () {
  "use strict";
  const C = window.MDHQCore, RULES = window.MDHQRules || [];
  const $ = (id) => document.getElementById(id);
  const h = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const money = (n, d = 0) => (Number.isFinite(n) ? (n < 0 ? "−$" : "$") + Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }) : "—");
  const pct = (n, d = 2) => (Number.isFinite(n) ? (n >= 0 ? "+" : "−") + Math.abs(n * 100).toFixed(d) + "%" : "—");
  const cls = (n) => (Number.isFinite(n) && n !== 0 ? (n > 0 ? "up" : "down") : "");
  const fmtN = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "—");
  const tm = (t) => (t ? new Date(t).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
  const when = (t) => (t ? new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
  const get = (p) => fetch(p, { credentials: "same-origin", cache: "no-store" }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status); return j; });
  const D = { raw: {}, bots: [], spider: null, view: "globe", botId: null, sel: "swing", tab: "overview", rule: 0, agent: null, rot: 0.12 };
  const OR = "#ff991f", UP = "#3ddc84", DN = "#ff5a5a", AM = "#ffb85c", GR = "#cfcfcf";

  // ---------------------------------------------------------------- canvas helpers
  function setup(cv) {
    if (!cv) return null; const r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 1.5); /* sharper than 1.5× costs a lot of drawing for little gain */ if (!r.width || !r.height) return null;
    if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const c = cv.getContext("2d"); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, r.width, r.height); return { c, w: r.width, hh: r.height };
  }
  function spark(cv, vals, color = OR) {
    const k = setup(cv); if (!k || !vals || vals.length < 2) return; const { c, w, hh } = k, mn = Math.min(...vals), mx = Math.max(...vals);
    c.strokeStyle = color; c.lineWidth = 1.2; c.beginPath(); vals.forEach((v, i) => { const x = (i / (vals.length - 1)) * w, y = hh - 2 - ((v - mn) / (mx - mn || 1)) * (hh - 4); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.stroke();
  }
  function line(cv, series, { fmt = (v) => v.toFixed(0), zero = false } = {}) {
    const k = setup(cv); if (!k) return; const { c, w, hh } = k, P = { l: 56, r: 10, t: 10, b: 14 };
    const all = series.flatMap((s) => s.values.filter(Number.isFinite)); if (all.length < 2) { c.fillStyle = "#565656"; c.font = "12px sans-serif"; c.fillText("Builds as the bot trades", 14, 24); return; }
    let mn = Math.min(...all), mx = Math.max(...all); if (zero) { mn = Math.min(mn, 0); mx = Math.max(mx, 0); }
    const n = Math.max(...series.map((s) => s.values.length)), X = (i) => P.l + (i / Math.max(1, n - 1)) * (w - P.l - P.r), Y = (v) => P.t + (1 - (v - mn) / (mx - mn || 1)) * (hh - P.t - P.b);
    c.font = "10px monospace"; for (let q = 0; q <= 3; q++) { const v = mn + ((mx - mn) * q) / 3; c.strokeStyle = "#181818"; c.beginPath(); c.moveTo(P.l, Y(v)); c.lineTo(w - P.r, Y(v)); c.stroke(); c.fillStyle = "#565656"; c.fillText(fmt(v), 4, Y(v) + 3); }
    for (const s of series) {
      c.beginPath(); let st = false; s.values.forEach((v, i) => { if (!Number.isFinite(v)) return; if (st) c.lineTo(X(i), Y(v)); else { c.moveTo(X(i), Y(v)); st = true; } });
      c.strokeStyle = s.color; c.lineWidth = s.width || 1.5; c.globalAlpha = s.alpha || 1; c.stroke(); c.globalAlpha = 1;
      if (s.fill) { const base = Y(zero ? 0 : mn); c.lineTo(X(s.values.length - 1), base); c.lineTo(X(0), base); c.closePath(); const g = c.createLinearGradient(0, P.t, 0, hh); g.addColorStop(0, s.fill); g.addColorStop(1, "rgba(0,0,0,0)"); c.fillStyle = g; c.fill(); }
    }
  }

  // ---------------------------------------------------------------- navigation
  document.querySelectorAll("nav.side [data-v]").forEach((b) => (b.onclick = () => show(b.dataset.v)));
  const ALIAS = { board: "inside", room: "inside" }; let routed = false; // the scoreboard and the agent room are one page now; old links still work
  function show(v) {
    v = ALIAS[v] || v; if (v === "bot" && !Object.hasOwn(SEATS, D.botId)) v = "inside";
    if (isFlowView(D.view) && !isFlowView(v)) resetFlowEvents();
    D.view = v;
    document.querySelectorAll("nav.side [data-v]").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
    document.querySelectorAll(".view").forEach((s) => s.classList.toggle("on", s.id === "v-" + v));
    document.body.classList.toggle("home", v === "globe");
    $("backbar").hidden = v === "globe"; $("toGlobe").textContent = v === "inside" ? "‹ globe" : "‹ agents and scoreboard"; window.scrollTo(0, 0);
    $("crumb").textContent = ({ globe: "Globe", overview: "Overview", lab: "Lab", research: "Research", strategies: "Strategies", rules: "Rulebook", map: "Bot map", inside: "Inside the globe", paper: "Paper & live", decisions: "Decisions", costs: "Costs", machines: "Machines", bot: "Agent" })[v] || "";
    const to = "#" + v + (v === "bot" && D.botId ? "/" + D.botId : ""); // a history entry per page, so the browser's Back button steps back inside Bot HQ
    try { if (location.hash !== to) history[routed && !ALIAS[location.hash.slice(1)] ? "pushState" : "replaceState"](null, "", to); } catch {} routed = true;
    render();
    if (isFlowView(v)) loadFlow();
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && D.agent) { D.agent = null; agentCard(); } });

  // ---------------------------------------------------------------- data
  async function loadBots() {
    const names = ["autopilot", "daytrader", "quanttrader", "strategy-lab", "desk-risk", "brief", "web/signals", "web/discoveries?limit=200", "system/health", "doctor", "hq/desk-work", "desk-traders?desk=swing&full=1", "desk-traders?desk=day&full=1", "desk-traders?desk=quant&full=1", "robinhood", "mytrader", "hq/flow", "auto-bots?full=1", "hq/screens"];
    // what moves with prices is asked for every 10 seconds, the rest every 30
    const fast = new Set([0, 1, 2, 11, 12, 13, 14, 15, 17, 18]), all = !D.loadedAt || Date.now() - (D.fullAt || 0) > 28_000; if (all) D.fullAt = Date.now();
    const res = await Promise.allSettled(names.map((n, i) => (all || fast.has(i) ? get("/api/" + n) : Promise.reject({ skip: true }))));
    // a request that fails (e.g. while the public server restarts after an update) keeps the last good answer
    const keys = ["swing", "day", "quant", "lab", "desk", "brief", "signals", "finds", "sys", "doctor", "work", "dSwing", "dDay", "dQuant", "rh", "my", "flow", "auto", "screens"], prev = D.raw || {};
    const v = (i) => (res[i].status === "fulfilled" ? res[i].value : prev[keys[i]] || null);
    D.raw = { swing: v(0), day: v(1), quant: v(2), lab: v(3), desk: v(4), brief: v(5), signals: v(6), finds: v(7), sys: v(8), doctor: v(9), work: v(10), dSwing: v(11), dDay: v(12), dQuant: v(13), rh: v(14), my: v(15), flow: v(16), auto: v(17), screens: v(18) };
    D.failed = [[0, "Swing bot"], [1, "Day trader"], [2, "Quant trader"], [11, "swing desk"], [12, "day desk"], [13, "quant desk"], [17, "news and portfolio bots"]].filter(([i]) => res[i].status === "rejected").map(([, n]) => n); D.loadedAt = Date.now();
    const bad = res.filter((r) => r.status === "rejected" && !r.reason?.skip);
    $("errBox").innerHTML = bad.length === names.length ? `<div class="err">Bot HQ can't reach the bots (${h(bad[0].reason && bad[0].reason.message)}). Keep Market Desk running, or sign in.</div>` : "";
    D.bots = [C.fromMain("swing", D.raw.swing), C.fromMain("day", D.raw.day), C.fromMain("quant", D.raw.quant), ...C.fromDesk("swing", D.raw.dSwing), ...C.fromDesk("day", D.raw.dDay), ...C.fromDesk("quant", D.raw.dQuant), ...C.fromDesk(null, D.raw.auto), ...C.fromLab(D.raw.lab)].filter(Boolean);
    render();
  }
  // ---- chat with the Coach (VP of Finance): plain-English instructions the bots obey (coach-orders-core.js on the server)
  D.chat = { messages: [], instructions: [], busy: false, err: null };
  async function loadChat() { try { const j = await get("/api/coach/chat"); D.chat.messages = j.messages || []; D.chat.instructions = j.instructions || []; D.chat.ai = j.ai || null; D.chat.err = null; } catch (e) { D.chat.err = e.message; } if (D.view === "bot" && D.botId === "coach") paintChat(); }
  async function sendChat(text) {
    D.chat.busy = true; D.chat.messages = [...D.chat.messages, { t: Date.now(), who: "you", text }]; paintChat();
    try {
      const r = await fetch("/api/coach/chat", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
      D.chat.messages = j.messages || D.chat.messages; D.chat.instructions = j.instructions || []; D.chat.ai = j.ai || D.chat.ai; D.chat.err = null;
    } catch (e) { D.chat.err = e.message; }
    D.chat.busy = false; paintChat(); const i = $("chatIn"); if (i) i.focus();
  }
  function chatHtml() {
    const c = D.chat, msgs = c.messages.slice(-30);
    return `<div class="card" style="margin-top:12px"><div class="ch">Talk to the Coach <em>· tell any bot what to buy, avoid or stop doing</em></div><div class="cb">
      <div id="chatLog" class="chatlog">${msgs.length ? msgs.map((m) => `<div class="msg ${m.who === "you" ? "me" : "coach"}"><small>${m.who === "you" ? "YOU" : "COACH"} · ${h(when(m.t))}</small><div>${h(m.text).replace(/\n/g, "<br>")}</div></div>`).join("") + (c.busy ? '<div class="msg coach"><small>COACH</small><div class="dim">typing…</div></div>' : "") : '<div class="note">Try: “tell swing trader to buy nvda”, “swing bot invest $2,000 in microsoft”, “never buy TSLA for 2 weeks”, “day trader no shorts”, “pause the quant”, “half size”, “list”.</div>'}${c.busy ? '<div class="msg coach"><small>COACH</small><div>…</div></div>' : ""}</div>
      ${c.err ? `<div class="err" style="margin-top:6px">${h(c.err)}</div>` : ""}
      <form id="chatForm" class="chatform"><input id="chatIn" autocomplete="off" maxlength="300" placeholder="e.g. tell swing trader to buy nvda" ${c.busy ? "disabled" : ""}><button ${c.busy ? "disabled" : ""}>Send</button></form>
      <div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:12px">YOUR STANDING INSTRUCTIONS</div>
      ${c.instructions.length ? c.instructions.map((x) => `<div class="row"><span><b class="or">#${x.id}</b> ${h(x.text)}${x.status === "queued" ? ' <span class="tag warn">order sent</span>' : ""}</span></div>`).join("") : '<div class="note">None. The bots follow their own rules and the Coach\'s fixes.</div>'}
      <div class="note">${c.ai && c.ai.on ? `Understands plain English and answers questions with Google Gemini (free tier${c.ai.model ? ", " + h(c.ai.model) : ""}) · ${c.ai.usedToday || 0} of ${c.ai.cap} messages today${c.ai.lastError ? ` · last problem: ${h(c.ai.lastError)}` : ""}. Every instruction it reads still goes through the Coach's rules, and it repeats back what it understood.` : "Basic mode: a free rule-based interpreter that follows instructions but can't answer open questions. Add a free GEMINI_API_KEY on Render to let it understand any phrasing and answer questions."} Paper money only. Your instructions outrank the Coach's fixes; stops still protect anything you ask a bot to buy.</div></div></div>`;
  }
  function paintChat() {
    const box = $("chatBox"); if (!box) return; box.innerHTML = chatHtml();
    const log = $("chatLog"); if (log) log.scrollTop = log.scrollHeight;
    const f = $("chatForm"); if (f) f.onsubmit = (e) => { e.preventDefault(); const v = $("chatIn").value.trim(); if (v && !D.chat.busy) sendChat(v); };
  }
  async function loadPm() { try { D.pm = await get("/api/premarket?run=1"); D.pmErr = null; } catch (e) { D.pmErr = e.message; } const b = $("pmBox"); if (b) b.innerHTML = pmHtml(); }
  // Pre-Market Desk: real pre-market / after-hours prints and what the bots do with them
  function pmHtml() {
    const p = D.pm; if (!p) return `<div class="card" style="margin-top:12px"><div class="ch">Pre-Market Desk</div><div class="cb">${D.pmErr ? `<div class="err">${h(D.pmErr)}</div>` : '<div class="empty">Loading…</div>'}</div></div>`;
    const r = p.report, ph = { pre: "PRE-MARKET", night: "OVERNIGHT", after: "AFTER-HOURS", off: "OUTSIDE U.S. EXTENDED HOURS" }[p.phase] || p.phase;
    const pct = (x) => `<span class="mono ${x >= 0 ? "up" : "down"}">${x >= 0 ? "+" : ""}${x.toFixed(2)}%</span>`;
    const list = (a) => a.length ? a.slice(0, 10).map((x) => `<div class="row"><span>${h(x.sym)} <span class="dim">${h(x.name || "")}</span></span><span class="mono">$${x.price.toFixed(2)} ${pct(x.gapPct)}</span></div>`).join("") : '<div class="note">None at ±2% or more.</div>';
    return `<div class="card" style="margin-top:12px"><div class="ch">Pre-Market Desk <em>· ${h(ph)}${r ? ` · scanned ${h(when(r.t))} · ${r.live} with live prints` : ""}</em></div><div class="cb">
      ${p.alerts.length ? `<div class="dim mono" style="font-size:10px;letter-spacing:.14em">BOT HOLDINGS MOVING</div>${p.alerts.map((a) => `<div class="row" style="display:block"><span class="tag ${a.kind === "gapUp" ? "ok" : "bad"}">${a.kind === "stop" ? "Under stop" : a.kind === "gapUp" ? "Gap up" : "Gap down"}</span> ${h(a.text)}</div>`).join("")}` : r ? '<div class="note">No bot holding is moving 5%+ or sitting under its stop.</div>' : ""}
      ${r ? `<div class="grid g2" style="margin-top:8px"><div><div class="dim mono" style="font-size:10px;letter-spacing:.14em">GAPPING UP</div>${list(r.up)}</div><div><div class="dim mono" style="font-size:10px;letter-spacing:.14em">GAPPING DOWN</div>${list(r.down)}</div></div>` : '<div class="empty">No scan yet today.</div>'}
      ${p.guarded.length ? `<div class="note">Swing bot won't open new positions in ${p.guarded.map(h).join(", ")} until ${p.rules.guardMin} min after the open (gap of ${p.rules.bigGapPct}%+).</div>` : ""}
      <div class="note">Runs ${h(p.rules.window)} every 5 minutes. Gaps are real extended-hours trades vs yesterday's close; prints older than ${p.rules.freshMin} min are ignored. The day trader scans the biggest gappers first at the open. Paper money only.</div>
    </div></div>`;
  }
  async function loadDr(run) { try { D.dr = await get("/api/doctor" + (run ? "?run=1" : "")); D.drErr = null; } catch (e) { D.drErr = e.message; } const b = $("drBox"); if (b) b.innerHTML = drHtml(); const btn = $("drRun"); if (btn) btn.onclick = () => { btn.disabled = true; btn.textContent = "Checking…"; loadDr(true); };
    const gf = $("ghForm"); if (gf) gf.onsubmit = async (ev) => {
      ev.preventDefault(); const inp = $("ghTok"), msg = $("ghMsg"), sb = $("ghSave"); const token = inp.value.trim(); if (!token) return;
      sb.disabled = true; msg.textContent = "Checking the token with GitHub…";
      try {
        const r = await fetch("/api/doctor/github-token", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
        const j = await r.json().catch(() => ({})); inp.value = "";
        if (!r.ok) { msg.textContent = j.error || "Could not save the token"; sb.disabled = false; return; }
        msg.textContent = "Saved. Code-level bugs will now be filed for the code fixer."; loadDr();
      } catch (e) { msg.textContent = "Could not reach the server: " + e.message; sb.disabled = false; }
    }; }
  // Head of Finance (runs on the System Doctor's checks): what it checked, what it fixed on its own, what it handed to
  // the code fixer, and what only the owner can decide
  function drHtml() {
    const d = D.dr; if (!d) return `<div class="card" style="margin-top:12px"><div class="ch">Head of Finance</div><div class="cb">${D.drErr ? `<div class="err">${h(D.drErr)}</div>` : '<div class="empty">Loading…</div>'}</div></div>`;
    const tag = (x) => x.fix === "auto" ? '<span class="tag ok">Fixed itself</span>' : x.fix === "code" ? '<span class="tag bad">Needs code fix</span>' : x.fix === "review" ? '<span class="tag warn">Not doing its job</span>' : (x.key === "intent-two-servers" || x.key === "intent-desk-locked") ? '<span class="tag bad">Action needed</span>' : '<span class="tag warn">Watching</span>';
    const fs = d.findings.map((x) => `<div class="row" style="display:block">${tag(x)} ${h(x.text)}${x.issue ? ` · <a href="${h(x.issue.url)}" target="_blank" rel="noopener">issue #${x.issue.number}</a>` : ""}${x.healed && x.healed.action ? `<div class="note">Action: ${h(x.healed.action.replace(/-/g, " "))}</div>` : ""}</div>`).join("");
    const hf = d.headOfFinance, lvl = hf && hf.status ? hf.status.level : "ok";
    const hfTag = lvl === "ok" ? '<span class="tag ok">All good</span>' : lvl === "owner" ? '<span class="tag bad">Needs you</span>' : lvl === "code" ? '<span class="tag bad">Code fixer</span>' : '<span class="tag warn">Working on it</span>';
    const kindTag = { fix: "Fixed", escalate: "Handed off", resolved: "Resolved" };
    const hfLog = hf && hf.log && hf.log.length ? `<div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:10px">HEAD OF FINANCE LOG</div>${hf.log.slice(0, 8).map((x) => `<div class="note">${h(when(x.t))} · ${h(kindTag[x.kind] || x.kind)} · ${h(x.text)}</div>`).join("")}` : "";
    return `<div class="card" style="margin-top:12px"><div class="ch">Head of Finance <em>· reviews every bot ${h(d.schedule)} · ${d.at ? "last review " + h(when(d.at)) : "no review yet"}</em> <button class="btn" id="drRun" style="float:right;font-size:11px;padding:2px 8px">Check now</button></div><div class="cb">
      ${hf && hf.status ? `<div class="row" style="display:block">${hfTag} ${h(hf.status.text)}</div>` : ""}
      ${d.at ? (fs || '<div class="note">All clear: quotes, pre-market math, the 1D chart, bot loops, server errors and your browser all checked out.</div>') : '<div class="empty">The first review runs a few minutes after the server starts.</div>'}
      ${hfLog}
      ${d.heals.length ? `<div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:10px">RECENT AUTOMATIC FIXES</div>${d.heals.slice(0, 6).map((x) => `<div class="note">${h(when(x.t))} · ${h(x.action.replace(/-/g, " "))} · ${h(x.text)}</div>`).join("")}` : ""}
      <div class="note">${d.github.on ? `Code-level bugs are filed as GitHub issues for the scheduled code fixer${d.github.source === "saved" && d.github.savedAt ? " (token saved " + h(when(d.github.savedAt)) + ")" : ""}.` : "Code-level bugs are listed here. Paste your GitHub token below to have them filed for the scheduled code fixer."}${d.github.error ? " GitHub: " + h(d.github.error) : ""}</div>
      ${d.github.on ? "" : `<form id="ghForm" autocomplete="off" style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">
        <input id="ghTok" type="password" placeholder="Paste GitHub token (github_pat_…)" style="flex:1;min-width:220px" aria-label="GitHub token">
        <button class="btn" id="ghSave" type="submit">Save token</button>
        <div class="note" id="ghMsg" style="width:100%">Private: checked with GitHub, saved on your server, never shown again. Needs access to My-Terminal with Issues: Read and write.</div>
      </form>`}
    </div></div>`;
  }
  async function loadCoach() { try { D.coach = await get("/api/coach"); D.coachErr = null; } catch (e) { D.coachErr = e.message; } if (D.view === "bot" && D.botId === "coach") botPage(); }
  async function loadSpider() { try { D.spider = await get("/api/web/status"); } catch { D.spider = null; } render(true); }
  const finds = () => ((D.raw.finds && D.raw.finds.items) || []);
  const checks = () => ((D.raw.swing && D.raw.swing.teamwork && D.raw.swing.teamwork.checks) || []);
  const F = { snapshot: null, cursor: null, pulses: [], inFlight: false, epoch: 0, error: false };
  const INPUT_LANES = [
    { key: "filings", label: "SEC filings", kind: "sec" }, { key: "news", label: "News & movers", kind: "company" },
    { key: "earnings", label: "Earnings", kind: "earnings" }, { key: "macro", label: "Macro & markets", kind: "macro" },
  ];
  const OUTPUT_LANES = [
    { key: "research", label: "Indexed research", sub: "research items recorded", color: OR, go: "research" },
    { key: "signals", label: "New signals", sub: "new evidence today", color: OR, go: "research" },
    { key: "checks", label: "Pre-buy checks", sub: "paper trade reviews", color: AM, go: "decisions" },
    { key: "trades", label: "Trades", sub: "paper fills", color: UP, go: "paper" },
  ];
  const isFlowView = (view) => view === "globe" || view === "overview";
  function resetFlowEvents() { F.cursor = null; F.pulses = []; F.epoch++; }
  async function loadFlow() {
    if (!isFlowView(D.view) || document.hidden || F.inFlight) return;
    F.inFlight = true;
    const epoch = F.epoch, cursor = F.cursor;
    try {
      const snapshot = await get("/api/hq/flow" + (cursor == null ? "" : "?after=" + cursor));
      if (epoch !== F.epoch) return;
      if (!Number.isSafeInteger(snapshot.cursor)) throw new Error("Invalid flow cursor");
      const sameStream = snapshot.cursor >= cursor && snapshot.boot === F.snapshot?.boot;
      const now = performance.now();
      F.pulses = sameStream ? [...F.pulses.filter((p) => p.start + 1400 > now), ...C.flowPulses(snapshot.events, cursor, now)] : [];
      F.cursor = snapshot.cursor;
      F.snapshot = snapshot;
      F.error = false;
    } catch {
      if (epoch !== F.epoch) return;
      F.error = true;
      resetFlowEvents();
    } finally { F.inFlight = false; }
    if (D.view === "globe") globeUi();
    else if (D.view === "overview") overview(true);
  }
  function flowRows(side) {
    const input = side === "input";
    const rows = F.snapshot?.[input ? "inputs" : "outputs"] || [];
    const known = input ? INPUT_LANES : OUTPUT_LANES, values = new Map(rows.map((x) => [x.key, x]));
    const extra = rows.filter((x) => !known.some((lane) => lane.key === x.key));
    return [...known, ...extra].map((lane) => {
      const value = values.get(lane.key);
      const kind = lane.kind || (lane.key === "markets" ? "macro" : lane.key === "global" ? "company" : "all");
      return { ...lane, kind, label: input ? value?.label || lane.label || lane.key : lane.label || value?.label || lane.key, n: value?.count,
        spark: Array.isArray(value?.spark) ? value.spark : [], color: lane.color || (input ? GR : OR), side };
    });
  }
  function flowStatus() {
    if (F.error) return "Reconnecting to source activity";
    if (!F.snapshot) return "Connecting to source activity";
    const parts = [F.snapshot.online === false ? "Ingestion standby" : "Monitoring source activity"];
    if (Number.isFinite(F.snapshot.providers)) parts.push(`${fmtN(F.snapshot.providers)} active feeds`);
    if (Number.isFinite(F.snapshot.rate)) parts.push(`${fmtN(F.snapshot.rate)} items in the last minute`);
    return parts.join(" · ");
  }
  const flowTotal = (ins) => ins.some((x) => Number.isFinite(x.n)) ? fmtN(ins.reduce((sum, x) => sum + (x.n || 0), 0)) : "—";
  function activePulses(now) {
    const active = new Map();
    for (const { side, key, start } of F.pulses) {
      const progress = (now - start) / 1400;
      if (progress < 0 || progress > 1) continue;
      const lane = side + ":" + key;
      if (!active.has(lane)) active.set(lane, []);
      active.get(lane).push(progress);
    }
    return active;
  }
  function flowWire(c, lane, x1, y1, x2, y2, active, fade = 1) {
    const pulses = active.get(lane.side + ":" + lane.key) || [], mx = (x1 + x2) / 2;
    for (let i = -2; i <= 2; i++) {
      c.strokeStyle = lane.color;
      c.globalAlpha = (i === 0 ? (pulses.length ? 0.3 : 0.13) : (pulses.length ? 0.1 : 0.035)) * fade;
      c.beginPath(); c.moveTo(x1, y1 + i * 2); c.bezierCurveTo(mx, y1 + i * 2, mx, y2 + i * 3, x2, y2 + i * 3); c.stroke();
    }
    for (const t of pulses) {
      const u = 1 - t;
      const x = u ** 3 * x1 + 3 * u * t * mx + t ** 3 * x2;
      const y = u * u * (u + 3 * t) * y1 + t * t * (t + 3 * u) * y2;
      c.fillStyle = lane.side === "input" ? "#f7f7f7" : lane.color;
      c.globalAlpha = fade * 0.24; c.beginPath(); c.arc(x, y, 4.5, 0, Math.PI * 2); c.fill();
      c.globalAlpha = fade; c.beginPath(); c.arc(x, y, 1.8, 0, Math.PI * 2); c.fill();
    }
    c.globalAlpha = 1;
  }
  function gates() {
    const out = [], lab = D.raw.lab && D.raw.lab.toughness;
    for (const m of (lab && lab.mainBots) || []) out.push({ name: m.bot, ...m });
    for (const b of D.bots.filter((x) => x.toughness)) out.push({ name: b.name, ...b.toughness });
    return out;
  }

  // ---------------------------------------------------------------- top bar + tape
  function top() {
    const sp = D.spider, run = sp && sp.running, work = D.raw.work;
    const analyst = work?.enabled ? work.desks?.spider : null;
    const reading = run || analyst?.state === "running";
    $("pSpider").className = "pill hs " + (reading ? "busy" : sp ? "on" : "");
    $("pSpider").lastChild.textContent = reading ? "ANALYST working" : analyst?.state === "error" ? "ANALYST check failed" : analyst ? "ANALYST scheduled" : sp ? "ANALYST connected" : "ANALYST unavailable";
    $("pBots").className = "pill hs " + (work?.enabled ? "on" : "");
    $("pBots").title = "Recurring desk checks run on the server.";
    $("pBots").lastChild.textContent = work?.enabled
      ? `${Object.keys(work.desks || {}).length} DESKS · ${work.aroundTheClock === false ? (work.onDuty === false ? "OUTSIDE WORK HOURS" : "WORK HOURS") : "24/7 SCHEDULE"}`
      : work?.enabled === false ? "DESK SCHEDULER OFF" : "DESK SCHEDULE UNAVAILABLE";
    $("sJobs").textContent = fmtN(sp && sp.stats ? sp.stats.total : null);
    const paused = gates().filter((g) => g.status === "fail").length, vetoes = checks().filter((c) => c.verdict === "veto").length;
    $("sDec").textContent = paused + vetoes; $("nDec").textContent = paused + vetoes; $("nRules").textContent = RULES.length;
    $("resDot").className = "dot" + (run ? " on" : "");
    $("footState").textContent = reading ? "analyst working" : analyst ? "analyst checks scheduled" : sp ? "analyst connected" : "analyst unavailable";
  }
  setInterval(() => { $("clock").innerHTML = new Date().toLocaleTimeString("en-US", { timeZone: "America/New_York", hour12: false }) + "<small>ET</small>"; }, 1000);
  function events() {
    const out = [];
    for (const j of (D.spider && D.spider.recent) || []) out.push({ t: j.ended || j.started, v: j.status === "error" ? "veto" : "read", verb: j.status === "error" ? "FAILED" : "READ", text: `${j.label}${j.summary ? " · " + j.summary : ""}` });
    for (const b of D.bots.filter((x) => x.group !== "lab")) for (const t of b.trades.slice(0, 12)) out.push({ t: t.t, v: "trade", verb: t.side, text: `${b.name} · ${t.sym}${t.pnl != null ? ` (${money(t.pnl)})` : ""} · ${String(t.why || "").slice(0, 90)}` });
    for (const c of checks()) out.push({ t: c.t, v: c.verdict === "veto" ? "veto" : "check", verb: c.verdict === "veto" ? "VETO" : "CHECK", text: `${c.sym} · ${c.note}` });
    return out.filter((x) => x.t).sort((a, b) => b.t - a.t);
  }
  let tapeKey = "";
  function tape(ev) {
    const row = ev.slice(0, 16).map((x) => `<span><span class="dim">${h(tm(x.t))}</span> <span class="v ${x.v}">${h(x.verb)}</span>${h(x.text.slice(0, 120))}</span>`).join("");
    if (row === tapeKey) return; tapeKey = row; $("tape").innerHTML = row ? row + row : "<span>Waiting for the first activity…</span>";
  }

  // ---------------------------------------------------------------- render switch
  function render(light) {
    top(); tape(events());
    if (D.view === "inside") { agentCard(); if (!light) boardView(); }
    else if (D.view === "overview") overview(light);
    else if (D.view === "globe") globeUi(light);
    else if (D.view === "bot") botPage(light);
    else if (D.view === "lab" && !light) lab();
    else if (D.view === "research") research();
    else if (D.view === "strategies" && !light) strategies();
    else if (D.view === "rules" && !light) rule();
    else if (D.view === "map") mapView();
    else if (D.view === "paper" && !light) paper();
    else if (D.view === "decisions" && !light) declog();
    else if (D.view === "costs" && !light) costs();
    else if (D.view === "machines" && !light) machines();
  }

  // ---------------------------------------------------------------- SCOREBOARD (right side, inside the globe): every bot, and what needs you
  function boardView() {
    const el = $("board"), had = D.bots.length; if (!had && !D.loadedAt) { el.innerHTML = '<div class="empty" role="status">Loading the bots…</div>'; return; }
    const s = C.board(D.bots), desks = { swing: D.raw.dSwing, day: D.raw.dDay, quant: D.raw.dQuant, "news and portfolio": D.raw.auto };
    const att = C.attention({ rh: D.raw.rh, desks, bots: D.bots.filter((b) => b.group === "desk"), my: D.raw.my, sys: D.raw.sys, doctor: D.raw.doctor, failed: D.failed || [] });
    const sess = (D.raw.dDay && D.raw.dDay.session) || null, pts = (x) => (x == null ? "—" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(2)}`);
    const flow = D.raw.flow, out = (k) => { const x = flow && (flow.outputs || []).find((y) => y.key === k); return x ? x.count : null; }, read = flow ? (flow.inputs || []).reduce((a, x) => a + (x.count || 0), 0) : null, glob = flow && (flow.inputs || []).find((x) => x.key === "global");
    const link = (g) => !g ? "" : g.url ? `<br><a href="${h(g.url)}">${h(g.label)}</a>` : `<br><button type="button" data-go="${h(g.view || "")}" data-gb="${h(g.bot || "")}">${h(g.label || "See this bot")}</button>`;
    const html = `<div class="bd-h"><div><h1>${s.ahead} of ${s.judged} bots ahead of the S&amp;P 500</h1><p>${s.profitable} of ${s.started} making money${s.total > s.started ? ` · ${s.total - s.started} haven't traded yet` : ""} · combined ${money(s.pnl)} on paper · ${s.open} open position${s.open === 1 ? "" : "s"} · ${s.today} trade${s.today === 1 ? "" : "s"} today${sess ? ` · ${h(sess)} session` : ""}</p></div>
      <div class="bd-nav">${[["globe", "Globe"], ["overview", "Overview"], ["strategies", "Strategies"], ["map", "Bot map"], ["research", "Research"], ["paper", "Positions"], ["decisions", "Decisions"], ["lab", "Lab"], ["rules", "Rulebook"], ["costs", "Costs"], ["machines", "Machines"]].map(([v, l]) => `<button type="button" data-go="${v}">${l}</button>`).join("")}</div></div>
      <div class="bd-g"><div class="card"><div class="ch">Scoreboard <em>· best lead first · paper money, after modeled costs</em></div><div class="bd-t"><table><thead><tr><th>BOT</th><th class="opt">DESK</th><th>PROFIT</th><th>RETURN</th><th class="opt">S&amp;P, SAME DATES</th><th title="Percentage points ahead of the S&amp;P 500">LEAD</th><th class="opt">OPEN</th><th class="opt">TODAY</th></tr></thead><tbody>
        ${s.rows.map((r) => `<tr data-b="${h(r.id)}" tabindex="0" class="${r.tone === "wait" ? "wait" : ""}"><td>${h(r.name)}<small title="${h(r.status)}">${h(r.started ? r.status : "No trades yet")}</small></td><td class="opt">${h(r.desk)}</td><td class="${r.started ? cls(r.pnl) : ""}">${r.started ? money(r.pnl) : "—"}</td><td class="${r.started ? cls(r.ret) : ""}">${r.started ? pct(r.ret) : "—"}</td><td class="opt">${pct(r.bench)}</td><td class="${cls(r.lead)}">${pts(r.lead)}</td><td class="opt">${r.open}</td><td class="opt">${r.today}</td></tr>`).join("")}</tbody></table></div>
        <div class="cb"><div class="note" style="margin:0">Each bot is compared with the S&amp;P 500 since that bot started, so rows cover different dates. A few weeks of results can be luck. Click a row for its trades.</div></div></div>
      <div class="grid bd-a"><div class="card"><div class="ch">Needs attention<span class="r">${att.length || "0"}</span></div><div class="cb">${att.length ? att.map((a) => `<div class="att ${a.level}"><b>${h(a.title)}</b><span>${h(a.text)}</span>${link(a.go)}</div>`).join("") : '<div class="empty">Nothing right now.</div>'}</div></div>
      <div class="card"><div class="ch">Research today</div><div class="cb">${flow ? `<div class="fun"><span><b>${fmtN(read)}</b> read</span>→<span><b>${out("signals") == null ? "—" : fmtN(out("signals"))}</b> new signals</span>→<span><b>${out("checks") == null ? "—" : fmtN(out("checks"))}</b> pre-buy checks</span>→<span><b>${s.today}</b> trades</span></div><div class="note">${glob && read ? `${Math.round((glob.count / read) * 100)}% of what's read is a worldwide news index, kept for searching. ` : ""}Signals come from the analyst's own research on your stocks. Most bots trade on price rules alone, so trades can happen with no signals.</div>` : '<div class="empty">Research counts are unavailable right now.</div>'}</div></div></div></div>`;
    if (el._html === html) return; const f = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.b : null; el.innerHTML = html; el._html = html;
    const bot = (id) => { if (id === "coach") { D.botId = "coach"; return show("bot"); } D.sel = id; D.tab = "overview"; show("strategies"); };
    el.querySelectorAll("[data-b]").forEach((r) => { r.onclick = () => bot(r.dataset.b); r.onkeydown = (e) => { if (e.key === "Enter") bot(r.dataset.b); }; if (r.dataset.b === f) r.focus({ preventScroll: true }); });
    el.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => (b.dataset.gb ? bot(b.dataset.gb) : show(b.dataset.go))));
  }

  // ---------------------------------------------------------------- OVERVIEW
  const brain = { a: 0, left: [], right: [], busy: false, pts: null };
  function overview(light) {
    const sp = D.spider || {}, st = sp.stats || {}, sig = (D.raw.signals && D.raw.signals.items) || [], g = gates(), tested = g.filter((x) => x.checks);
    const passed = tested.filter((x) => x.status === "pass").length, trading = D.bots.filter((b) => !(b.toughness && b.toughness.status === "fail")).length;
    const cell = (k, v, sub, dot, extra = "") => `<div><small>${dot ? `<i style="background:${dot}"></i>` : ""}${k}</small><b>${v}</b><span>${sub}</span>${extra}</div>`;
    $("strip").innerHTML = cell("RESEARCHED", fmtN(st.total), "spider jobs run") + cell("FINDINGS", fmtN(st.memory), "in research memory") + cell("SIGNALS IN FORCE", fmtN(sig.length), `found recently · ${sig.filter((s) => s.dir < 0).length} negative`, OR)
      + cell("CHECKED", fmtN(checks().length), `${checks().filter((c) => c.verdict === "veto").length} vetoed`, AM) + cell("PASSED TEST", tested.length ? `${passed}` : "—", tested.length ? `of ${tested.length} tested` : "first test after a close", UP)
      + cell("ON PAPER", String(trading), `of ${D.bots.length} bots`, "", `<div class="bar"><s style="width:${D.bots.length ? (trading / D.bots.length) * 100 : 0}%"></s></div>`)
      + cell("LIVE", "—", "", "", '<div class="wait">paper money only</div>') + cell("AI BUDGET", "$0", "of $0 · free data", "", '<div class="bar"><s style="width:0"></s></div>');
    const now = Date.now(), ins = flowRows("input"), outs = flowRows("output");
    const wrap = $("brainWrap"), W = wrap.clientWidth, H = wrap.clientHeight, width = W < 1200 ? 130 : 172;
    wrap.querySelectorAll(".src,.colhead,.nowline").forEach((n) => n.remove());
    const run = sp.running; brain.busy = !!run;
    $("brainState").innerHTML = run ? '<span class="or">● brain running</span>' : "● brain idle";
    const add = (html, style) => { const d = document.createElement("div"); d.innerHTML = html; const n = d.firstChild; Object.assign(n.style, style); wrap.appendChild(n); return n; };
    add(`<div class="nowline"><b>NOW</b>${h(run ? `the analyst: ${run.label}` : "the analyst is idle")}</div>`, { top: "14px" });
    add(`<div class="nowline"><b>FEED</b>${h(flowStatus())}</div>`, { bottom: "10px" });
    add(`<div class="colhead">ITEMS TODAY &nbsp; Σ ${flowTotal(ins)}</div>`, { left: "18px", top: "56px" });
    add('<div class="colhead">OUTPUT TODAY</div>', { right: "18px", top: "56px" });
    const cards = (lanes, input) => lanes.map((lane, i) => {
      const y = 78 + i * Math.min(92, (H - 110) / lanes.length);
      const n = add(`<div class="src${input ? "" : " out"}"><small>${h(lane.label.toUpperCase())}</small><b>${fmtN(lane.n)}</b><canvas></canvas>${lane.sub ? `<div class="sub">${h(lane.sub)}</div>` : ""}</div>`, { [input ? "left" : "right"]: "18px", top: y + "px", width: width + "px" });
      spark(n.querySelector("canvas"), lane.spark, lane.color);
      return { ...lane, x: input ? 18 + width : W - 18 - width, y: y + 26 };
    });
    brain.left = cards(ins, true); brain.right = cards(outs, false);
    // jobs per minute, last 30 minutes
    const per = Array(30).fill(0); for (const j of sp.recent || []) { const k = Math.floor((now - (j.started || 0)) / 60e3); if (k >= 0 && k < 30) per[29 - k]++; }
    const mx = Math.max(1, ...per); $("epm").innerHTML = per.map((v) => `<i class="${v ? "h" : ""}" style="height:${Math.max(2, (v / mx) * 22)}px"></i>`).join("");
    if (light) return;
    const b = D.raw.brief, col = (t) => `<div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-bottom:6px">${t}</div>`;
    $("report").innerHTML = b ? `<div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div>${col("WHAT CAME IN OVERNIGHT")}${b.overnight.length ? b.overnight.slice(0, 5).map((d) => `<div class="row"><span>${h(d.headline)}</span></div>`).join("") : '<div class="empty">Nothing new since the close.</div>'}</div>
      <div>${col("PLANS FOR THE OPEN")}${b.plans.map((p) => `<div class="row"><span>${h(p.bot)}</span><span class="muted">${p.orders.length ? p.orders.slice(0, 4).map((o) => `${h(o.side)} ${h(o.sym)}`).join(", ") : h(p.empty)}</span></div>`).join("")}</div>
      <div>${col("RISK FLAGS")}${b.flags.length ? b.flags.slice(0, 6).map((f) => `<div class="row"><span class="${f.level === "high" ? "down" : f.level === "med" ? "or" : ""}">${h(f.text)}</span></div>`).join("") : '<div class="empty">None this morning.</div>'}</div></div>`
      : '<div class="empty">Not measured yet: the report fills in once the analyst and the bots have run.</div>';
    const pp = C.pipeline({ spider: D.spider, signals: D.raw.signals, swing: D.raw.swing }); pp.push({ label: "On paper", value: trading });
    $("pipe").innerHTML = pp.map((s, i) => `<div class="st ${i >= pp.length - 2 ? "ok" : i >= 2 ? "hot" : ""}"><div class="n"></div><small>${h(s.label.toUpperCase())}</small><b>${s.value == null ? "—" : fmtN(s.value)}</b></div>`).join("");
    $("decCount").textContent = `${g.filter((x) => x.status === "fail").length} paused`;
    $("decisions").innerHTML = g.length ? g.slice(0, 6).map((x) => `<div class="decision ${x.status === "fail" ? "pause" : x.status === "pass" ? "pass" : ""}"><small>${x.status === "fail" ? "NEW BUYS PAUSED" : x.status === "pass" ? "TRADING · PASSED" : "TRADING · WAITING FOR DATA"}</small><h4>${h(x.name)}</h4><p>${h(x.label || "")}${x.detail ? " · " + h(x.detail) : ""}</p></div>`).join("") : '<div class="empty">The first toughness results arrive after the next market close.</div>';
  }
  function drawBrain() {
    if (D.view !== "overview") return; const k = setup($("brain")); if (!k) return; const { c, w, hh } = k;
    const cx = w / 2, cy = hh / 2 + 6, R = Math.min(w * 0.19, hh * 0.36); brain.a += brain.busy ? 0.006 : 0.0025;
    const active = activePulses(performance.now());
    for (const p of brain.left) flowWire(c, p, p.x, p.y, cx - R * 0.95, cy + (p.y - cy) * 0.35, active);
    for (const p of brain.right) flowWire(c, p, cx + R * 0.95, cy + (p.y - cy) * 0.35, p.x, p.y, active);
    if (!brain.pts) { brain.pts = []; for (let i = 0; i < 1500; i++) { const y = 1 - (i / 1499) * 2, r = Math.sqrt(1 - y * y), th = i * 2.39996; brain.pts.push([Math.cos(th) * r, y, Math.sin(th) * r]); } }
    const sa = Math.sin(brain.a), ca = Math.cos(brain.a);
    for (const [x, y, z] of brain.pts) { const X = x * ca + z * sa, Z = -x * sa + z * ca, d = (Z + 1) / 2, s = 0.5 + d; c.fillStyle = `rgba(${brain.busy ? "255,196,130" : "225,225,225"},${0.05 + d * 0.62})`; c.fillRect(cx + X * R, cy + y * R, s, s); }
    c.strokeStyle = "rgba(120,120,120,.14)"; const L = 14, bx = R * 1.25, by = R * 1.12; [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => { c.beginPath(); c.moveTo(cx + sx * bx, cy + sy * by + -sy * L); c.lineTo(cx + sx * bx, cy + sy * by); c.lineTo(cx + sx * bx - sx * L, cy + sy * by); c.stroke(); });
  }

  // ---------------------------------------------------------------- GLOBE (home): sources funnel in, results flow out, agents inside
  const G = { open: false, z: 0, pts: null, a: 0, nodes: [], hover: null, chips: [], uiKey: "" };
  const PORTS = [["inside", "Agents"], ["overview", "Overview"], ["strategies", "Strategies"], ["lab", "Lab"], ["rules", "Rulebook"], ["costs", "Costs"], ["machines", "Machines"]];
  const globeR = (w, hh) => Math.min(w * (small(w) ? 0.34 : 0.23), hh * (small(w) ? 0.26 : 0.355)), globeY = (hh) => hh / 2 - 34;
  const small = (W) => W < 760; // phone: two rows of three buttons, no side panels
  const portY = (i, W, H) => H - (small(W) ? (i < 4 ? 172 : 112) : 92);
  const portX = (i, W) => small(W) ? Math.round(i < 4 ? W * (i * 2 + 1) / 8 : W * ((i - 4) * 2 + 1) / 6) : Math.round(W / 2 + (i - (PORTS.length - 1) / 2) * Math.min(140, (W - 60) / PORTS.length));
  const portN = (v) => (v === "strategies" ? D.bots.length : v === "lab" ? gates().filter((g) => g.checks).length : v === "rules" ? RULES.length : v === "costs" ? "$0 AI" : v === "machines" ? (D.raw.sys ? "ok" : "—") : v === "inside" ? `${D.bots.filter((b) => b.group !== "lab").length} bots` : v === "overview" ? "report" : "—");
  function globeUi() {
    const ui = $("globeUi"), wrap = ui.parentElement, W = wrap.clientWidth, H = wrap.clientHeight, sp = D.spider || {}, run = sp.running, now = Date.now();
    const sig = (D.raw.signals && D.raw.signals.items) || [], trades7 = D.bots.flatMap((b) => b.trades).filter((t) => t.t && now - t.t < 7 * 864e5);
    // live research stream (/api/hq/flow): today's real item counts; lanes light only when an item arrives or a result comes out
    const ins = flowRows("input"), outs = flowRows("output");
    const key = [G.open, W, H, run ? run.label : "", ins.map((x) => x.key + x.n).join(), outs.map((x) => x.key + x.n).join(), flowStatus(), PORTS.map(([v]) => portN(v)).join()].join("|");
    if (key === G.uiKey) return; G.uiKey = key;
    const ly = (i, n) => Math.round(H / 2 - 34 - ((n - 1) * 88) / 2 + i * 88 - 30);
    ui.innerHTML = ""
      + `<div class="nowline" style="top:22px"><b>NOW</b>${h(run ? `the analyst: ${run.label}` : "the analyst is idle")}</div>`
      + `<div class="nowline" style="bottom:22px"><b>CLICK THE GLOBE</b>to see the agents at work and how every bot is doing · <span class="dim">${h(run ? run.note || run.phase || "" : (sp.queue && sp.queue[0] ? "next: " + sp.queue[0].label : "nothing queued"))}</span></div>`
      + PORTS.map(([v, l], i) => `<div class="gport" data-go="${v}" style="left:${portX(i, W)}px;top:${portY(i, W, H)}px">${h(l.toUpperCase())}<b>${portN(v)}</b></div>`).join("")
      + `<div class="colhead" style="left:24px;top:${ly(0, ins.length) - 22}px">ITEMS TODAY &nbsp; Σ ${flowTotal(ins)} <span class="dim">· ${h(flowStatus())}</span></div>`
      + ins.map((x, i) => `<div class="src gsrc" data-kind="${h(x.kind)}" title="Open these findings" style="left:24px;top:${ly(i, ins.length)}px"><small>${h(String(x.label).toUpperCase())}</small><b>${Number.isFinite(x.n) ? fmtN(x.n) : "—"}</b><canvas></canvas></div>`).join("")
      + `<div class="colhead" style="right:24px;top:${ly(0, outs.length) - 22}px">OUTPUT</div>`
      + outs.map((x, i) => `<div class="src out gsrc" data-go="${h(x.go || "research")}" title="Open" style="right:24px;top:${ly(i, outs.length)}px"><small>${h(String(x.label).toUpperCase())}</small><b>${Number.isFinite(x.n) ? fmtN(x.n) : "—"}</b><canvas></canvas><div class="sub">${h(x.sub || "")}</div></div>`).join("");
    ui.querySelectorAll("[data-go]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); show(b.dataset.go); }));
    ui.querySelectorAll(".gsrc[data-kind]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); R2.kind = b.dataset.kind; R2.fkey = ""; show("research"); }));
    G.ports = PORTS.map((_, i) => ({ x: portX(i, W), y: portY(i, W, H), n: 1, color: OR, side: "port" }));
    const cards = [...ui.querySelectorAll(".gsrc")];
    ins.forEach((x, i) => spark(cards[i].querySelector("canvas"), x.spark, GR));
    outs.forEach((x, i) => spark(cards[ins.length + i].querySelector("canvas"), x.spark, x.color));
    const cardW = cards.length ? cards[0].offsetWidth : 172; G.flows = small(W) ? [] : [...ins.map((x, i) => ({ side: "input", key: x.key, x: 24 + cardW, y: ly(i, ins.length) + 30, n: x.n, color: GR })), ...outs.map((x, i) => ({ side: "output", key: x.key, x: W - 24 - cardW, y: ly(i, outs.length) + 30, n: x.n, color: x.color }))];
    const back = $("gBack"); if (back) back.onclick = (e) => { e.stopPropagation(); G.open = false; G.uiKey = ""; globeUi(); };
  }
  function drawGlobe() {
    if (D.view !== "globe") return; const k = setup($("globeCv")); if (!k) return; const { c, w, hh } = k, t = performance.now() / 1000;
    G.z += ((G.open ? 1 : 0) - G.z) * 0.1; G.a += 0.003 + (D.spider && D.spider.running ? 0.003 : 0);
    const cx = w / 2, cy = globeY(hh), R = globeR(w, hh) * (1 + 2.5 * G.z * G.z), busy0 = !!(D.spider && D.spider.running);
    // sources funnel into the globe; signals, checks and trades flow out of it
    const fade = 1 - G.z * 0.6;
    const live = activePulses(performance.now());
    for (const f of G.flows || []) {
      const inbound = f.side === "input", gx = inbound ? cx - R * 0.95 : cx + R * 0.95, gy = cy + (f.y - cy) * 0.35;
      if (inbound) flowWire(c, f, f.x, f.y, gx, gy, live, fade); else flowWire(c, f, gx, gy, f.x, f.y, live, fade);
    }
    for (const pt of G.ports || []) {
      const x1 = cx + (pt.x - cx) * 0.25, y1 = cy + R * 0.92, x2 = pt.x, y2 = pt.y, my = (y1 + y2) / 2;
      c.strokeStyle = "rgba(255,153,31,.18)"; c.globalAlpha = fade; c.beginPath(); c.moveTo(x1, y1); c.bezierCurveTo(x1, my, x2, my, x2, y2); c.stroke();
      const u0 = (t * 0.22 + pt.x * 0.003) % 1, u = 1 - u0, px = u * u * u * x1 + 3 * u * u * u0 * x1 + 3 * u * u0 * u0 * x2 + u0 * u0 * u0 * x2, py = u * u * u * y1 + 3 * u * u * u0 * my + 3 * u * u0 * u0 * my + u0 * u0 * u0 * y2;
      c.fillStyle = OR; c.globalAlpha = fade * 0.25; c.beginPath(); c.arc(px, py, 4.5, 0, Math.PI * 2); c.fill(); c.globalAlpha = fade; c.beginPath(); c.arc(px, py, 1.8, 0, Math.PI * 2); c.fill(); c.globalAlpha = 1;
    }
    $("globeUi").querySelectorAll(".gsrc,.colhead,.gport").forEach((el) => (el.style.opacity = String(0.35 + 0.65 * fade)));
    // the particle sphere
    if (!G.pts) { G.pts = []; for (let i = 0; i < 2600; i++) { const y = 1 - (i / 2599) * 2, r = Math.sqrt(1 - y * y), th = i * 2.39996; G.pts.push([Math.cos(th) * r, y, Math.sin(th) * r]); } }
    const sa = Math.sin(G.a), ca = Math.cos(G.a), busy = !!(D.spider && D.spider.running), shell = 1 - G.z * 0.55;
    c.fillStyle = busy ? "rgb(255,196,130)" : "rgb(228,228,228)";
    for (const [x, y, z] of G.pts) { const X = x * ca + z * sa, Z = -x * sa + z * ca, d = (Z + 1) / 2, s = 0.5 + d * 1.1; c.globalAlpha = Math.round((0.05 + d * 0.6) * shell * 12) / 12; c.fillRect(cx + X * R, cy + y * R, s, s); }
    c.globalAlpha = 1;
    const glow = c.createRadialGradient(cx, cy, 0, cx, cy, R); glow.addColorStop(0, `rgba(255,153,31,${0.05 + 0.12 * G.z})`); glow.addColorStop(1, "rgba(255,153,31,0)"); c.fillStyle = glow; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();
    G.nodes = [];
  }
  (() => {
    const cv = $("globeCv"), pick = (e) => { const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return { x, y, node: G.nodes.find((n) => Math.hypot(n.x - x, n.y - y) < n.r) }; };
    cv.addEventListener("mousemove", (e) => { const { node } = pick(e); G.hover = node ? node.id : null; });
    cv.addEventListener("click", (e) => {
      const { x, y, node } = pick(e), r = cv.getBoundingClientRect(), cx = r.width / 2, cy = globeY(r.height), R = globeR(r.width, r.height);
      if (Math.hypot(x - cx, y - cy) <= R) enter();
    });
    const enter = () => { if (G.open) return; G.open = true; setTimeout(() => { if (D.view === "globe") show("inside"); G.open = false; G.z = 0; G.uiKey = ""; }, 650); };
    cv.tabIndex = 0; cv.setAttribute("role", "button"); cv.setAttribute("aria-label", "Go inside the globe: agents and scoreboard"); cv.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); enter(); } });
  })();

  // ---------------------------------------------------------------- BOT PAGE: one agent's research, then its numbers
  function researchRows(syms) {
    const fs = finds(), sig = (D.raw.signals && D.raw.signals.items) || [], ch = checks();
    return syms.map(([sym, role]) => {
      const f = fs.filter((d) => (d.tickers || []).includes(sym)).slice(0, 2), s = sig.filter((x) => x.sym === sym), k = ch.find((x) => x.sym === sym);
      return `<div class="rs-row"><div class="sym">${h(sym)}</div><div class="role">${h(role)}</div>
        <div class="ev">${f.length ? f.map((d) => `<div><span class="${d.tone > 0 ? "up" : d.tone < 0 ? "down" : "or"}">${d.tone > 0 ? "▲" : d.tone < 0 ? "▼" : "●"}</span> ${h(d.headline)}<small>${h(((d.sources || [])[0] || {}).name || "spider")} · ${h(when(d.u))}</small></div>`).join("") : '<span class="dim">No analyst findings on it yet.</span>'}</div>
        <div>${s.map((x) => `<span class="tag ${x.dir < 0 ? "bad" : x.dir > 0 ? "ok" : ""}">${h(x.name)}</span>`).join("")}${k ? `<span class="tag ${k.verdict === "veto" ? "bad" : "warn"}">${h(k.verdict)}</span>` : ""}</div></div>`;
    }).join("") || '<div class="empty">Nothing on its list right now.</div>';
  }
  function paintScreens() { const a = agents().find((x) => x.id === D.botId); if (!a) return; const sc = screens(a).filter(Boolean); document.querySelectorAll("#botPage .bpscr").forEach((cv, i) => { const k = setup(cv); if (!k || !sc[i]) return; k.c.scale(k.w / 300, k.w / 300); drawScreen(k.c, sc[i], 300, 300 * k.hh / k.w, a.busy); }); }
  function botPage(light) {
    const a = agents().find((x) => x.id === D.botId && !x.open) || agents()[0]; if (!a) return;
    if (light && a.id !== "spider") { paintScreens(); return; }
    const el = $("botPage"), head = `<div class="card"><div class="bothead"><button class="gback" style="position:static;margin-right:4px" id="bpBack">‹ agents</button><div class="ico"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#ff991f" stroke-width="1.6"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg></div>
      <div><h2>${h(a.name)}</h2><p>${h(a.role)}</p></div><div class="st"><span class="tag ${a.busy ? "warn" : a.status === "check failed" ? "bad" : ""}">${h(a.status)}</span><div style="margin-top:6px">${h(a.headline)}</div></div></div></div>`;
    let body = "";
    if (a.id === "spider") {
      const sp = D.spider || {}, run = sp.running;
      body = `<div class="grid g2" style="margin-top:12px"><div class="card"><div class="ch">Now reading</div><div class="cb reading">${run ? `<h4>${h(run.label)}</h4><div class="dim mono" style="font-size:11px">${h(run.note || run.phase || "")}</div>` : "<h4>Resting between jobs</h4>"}</div></div>
        <div class="card"><div class="ch">Up next</div><div class="cb">${(sp.queue || []).slice(0, 6).map((j) => `<div class="qi"><span>${h(j.label)}<small>${h((j.why || [])[0] || "")}</small></span></div>`).join("") || '<div class="empty">Nothing waiting.</div>'}</div></div></div>
        <div class="card" style="margin-top:12px"><div class="ch">Latest findings <em>· open the Research section for search and filters</em></div><div class="cb flist">${finds().slice(0, 25).map((d) => `<div class="fi"><div class="fh"><span class="ar ${d.tone > 0 ? "up" : d.tone < 0 ? "down" : "or"}">${d.tone > 0 ? "▲" : d.tone < 0 ? "▼" : "●"}</span><span>${h(d.headline)}</span></div><div class="meta">${(d.tickers || []).slice(0, 4).map((x) => `<span class="tk">${h(x)}</span>`).join("")}${h(d.cat)} · ${h(((d.sources || [])[0] || {}).name || "spider")} · ${h(when(d.u))}</div></div>`).join("") || '<div class="empty">No findings stored yet.</div>'}</div></div>
        <div class="card" style="margin-top:12px"><div class="ch">Thought stream</div><div class="cb stream">${(sp.recent || []).slice(0, 20).map((j) => `<div><span class="t">${h(tm(j.started))}</span><span>${h(j.label)}${j.summary ? ` · <span class="dim">${h(j.summary)}</span>` : ""}</span></div>`).join("") || '<div class="empty">No jobs yet.</div>'}</div></div>`;
    } else if (a.b) {
      const b = a.b, raw = D.raw[a.id] || {}, list = new Map();
      b.positions.forEach((p) => list.set(p.sym, "holding")); b.plans.forEach((p) => list.has(p.sym) || list.set(p.sym, `planned ${p.side.toLowerCase()}`));
      if (a.id === "swing") ((raw.lastScan && raw.lastScan.top) || []).slice(0, 10).forEach((x) => list.has(x.sym) || list.set(x.sym, `candidate #${x.rank}`));
      if (a.id === "day") ((raw.quantFactors && raw.quantFactors.top) || []).slice(0, 6).forEach((x) => list.has(x.sym) || list.set(x.sym, "top intraday score"));
      if (a.id === "quant") ((raw.latest && raw.latest.ranked) || []).filter((x) => x.picked).forEach((x) => list.has(x.s) || list.set(x.s, "picked by factors"));
      const extra = a.id === "quant" && raw.latest ? `<div class="note">Regime: ${h(raw.latest.regime)}${raw.latest.regimeNote ? " · " + h(raw.latest.regimeNote) : ""}</div>` : a.id === "swing" && raw.lastScan ? `<div class="note">${h(b.detail || "")}${(raw.lastScan.lessons || []).length ? ` · lessons applied: ${raw.lastScan.lessons.map((l) => l.tag).join(", ")}` : ""}</div>` : "";
      body = `<div class="card" style="margin-top:12px"><div class="ch">Its research <em>· what it holds, plans and is weighing, with the analyst's findings on each</em></div><div class="cb">${researchRows([...list.entries()].slice(0, 16))}${extra}</div></div><div id="bpDetail" style="margin-top:12px"></div>`;
    } else if (morePage(a) != null) {
      body = morePage(a);
    } else if (a.id === "coach") {
      body = coachBody();
    } else if (a.id === "lab") {
      const labs = D.bots.filter((x) => x.group === "lab");
      body = `<div class="card" style="margin-top:12px"><div class="ch">Its research <em>· what each experiment scanned last</em></div><div class="cb">${labs.map((x) => `<div class="row"><span><b style="font-weight:500">${h(x.name)}</b><div class="note" style="margin:2px 0 0">${h(x.status)}</div></span><span class="mono ${cls(x.ret)}">${pct(x.ret, 1)}<div class="dim" style="font-size:11px">${x.openCount || 0} open · ${x.queued || 0} queued</div></span></div>`).join("") || '<div class="empty">No experiments reported yet.</div>'}</div></div>`;
    } else {
      const dk = D.raw.desk;
      body = `<div class="card" style="margin-top:12px"><div class="ch">Its research <em>· the shared risk budget</em></div><div class="cb">${dk ? `<div class="row"><span>Mode</span><b style="font-weight:500">${h(dk.mode)}</b></div><div class="row"><span>Why</span><span class="muted">${h(dk.reason || "")}</span></div>${dk.state ? `<div class="row"><span>Daily loss</span><span class="mono">${money(dk.state.dailyLoss)} of ${money(dk.policy && dk.policy.hardDaily)}</span></div><div class="row"><span>Drawdown from high</span><span class="mono">${money(dk.state.drawdown)} of ${money(dk.policy && dk.policy.peakStop)}</span></div>` : ""}${dk.exposure ? `<div class="row"><span>Open stop risk</span><span class="mono">${money(dk.exposure.stopRisk)}</span></div>` : ""}` : '<div class="empty">Desk risk unavailable.</div>'}</div></div>`;
    }
    const live = screens(a).filter(Boolean);
    el.innerHTML = head + (live.length ? `<div class="card" style="margin-top:12px"><div class="ch">On its screens now <em>· what it last read and did</em></div><div class="cb bpscreens">${live.map((_, i) => `<canvas class="bpscr" data-scr="${i}"></canvas>`).join("")}</div></div>` : "") + deskWorkCard(a.work) + body;
    paintScreens();
    $("bpBack").onclick = () => show("inside");
    if (a.id === "hof") loadDr(); else if (a.id === "premarket") loadPm(); else if (a.id === "fixer") loadGh();
    if (a.b && $("bpDetail")) { botDetail(a.b, $("bpDetail"), () => botPage()); const dup = $("bpDetail").querySelector(".head"); if (dup) dup.closest(".card").remove(); }
  }

  // ---------------------------------------------------------------- COACH (its own page; data from /api/coach)
  function coachBody() {
    const k = D.coach;
    if (!k) return `<div class="card" style="margin-top:12px"><div class="cb">${D.coachErr ? `<div class="err">The Coach is unavailable: ${h(D.coachErr)}</div>` : '<div class="empty">Reading charts and trade logs… the first review takes about a minute.</div>'}</div></div>`;
    const sig = (x) => `<span class="tag ${x === "Buy" ? "ok" : x === "Sell" ? "bad" : "warn"}">${h(x)}</span>`;
    // the VP of Finance's report: what it fixed on its own, and what it reviewed and deliberately left alone
    const fixed = k.fixed || [], noted = k.noted || [], until = (x) => (x.until ? ` · until ${new Date(x.until).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : " · until it's no longer needed");
    const flags = `<div class="card" style="margin-top:12px"><div class="ch">What I fixed <em>· reviewed ${h(when(k.at))} · ${h(k.headline || "")}</em></div><div class="cb">${fixed.map((x) => `<div class="row" style="display:block"><span><span class="tag ok">FIXED</span> <b>${h(x.fix)}</b> <span class="dim">(${h(x.bot)}${h(until(x))})</span></span><div class="note" style="margin:2px 0 0">Why: ${h(x.why)}</div></div>`).join("") || '<div class="empty">Nothing needed fixing.</div>'}
      ${noted.length ? `<div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:12px">REVIEWED, LEFT ALONE ON PURPOSE</div>${noted.map((x) => `<div class="row" style="display:block"><span>${h(x.bot)}: ${h(x.finding)}</span><div class="note" style="margin:2px 0 0">${h(x.why)}</div></div>`).join("")}` : ""}
      <div class="note">${h(k.note)}</div></div></div>`;
    const jr = k.journals.map((j) => `<div class="card"><div class="ch">${h(j.bot)} · trade journal <em>· last ${j.closed || 0} closed</em></div><div class="cb">${j.ok ? `
      <div class="row"><span>Win rate</span><span class="mono">${(j.winRate * 100).toFixed(0)}% (${j.wins}W / ${j.losses}L)</span></div>
      <div class="row"><span>Profit factor</span><span class="mono">${j.profitFactor == null ? "no losses" : j.profitFactor.toFixed(2)}</span></div>
      <div class="row"><span>Net</span><span class="mono ${cls(j.net)}">${money(j.net)}</span></div>
      <div class="row"><span>Avg win / avg loss</span><span class="mono">${money(j.avgWin)} / ${money(-j.avgLoss)}</span></div>
      ${j.best ? `<div class="row"><span>Best setup</span><span class="mono">${h(j.best.setup)} · ${money(j.best.pnl)} over ${j.best.n}</span></div>` : ""}
      <div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:10px">RECURRING MISTAKES</div>${j.mistakes.map((m) => `<div class="note">• ${h(m)}</div>`).join("") || '<div class="note">None stand out.</div>'}
      <div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:10px">RULES TO FOLLOW</div>${j.rules.map((r, i) => `<div class="row"><span><b class="or">${i + 1}.</b> ${h(r)}</span></div>`).join("")}${j.enough ? `<div class="note">${h(j.enough)}</div>` : ""}` : `<div class="empty">${h(j.why)}</div>`}</div></div>`).join("");
    const st = k.stress;
    const stress = `<div class="card" style="margin-top:12px"><div class="ch">If the market fell 20% <em>· hypothetical</em></div><div class="cb">${st.ok ? `
      <div class="row"><span>Estimated hit, all bots</span><span class="mono down">${money(st.totalHit)}</span></div>
      ${st.bots.map((b) => `<div class="row"><span>${h(b.bot)} <span class="dim">· ${money(b.invested)} invested</span>${b.over.map((o) => ` <span class="tag warn">${h(o.sym)} ${o.weight}%</span>`).join("")}</span><span class="mono down">${money(b.hit)}${b.hitPct != null ? ` (${b.hitPct.toFixed(1)}%)` : ""}</span></div>`).join("")}
      <div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:10px">HEDGE / REBALANCE</div><div class="note">${h(st.hedge.text)}</div>
      ${st.trims.map((t) => `<div class="row"><span>Trim ${h(t.sym)} <span class="dim">(${h(t.bot)}, beta ${t.beta})</span></span><span class="mono">halving saves ~${money(t.trimHalfSaves)}</span></div>`).join("")}
      <div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:10px">HIDDEN CORRELATIONS</div>${st.pairs.map((p) => `<div class="row"><span>${h(p.a)} ↔ ${h(p.b)}</span><span class="mono">${p.corr.toFixed(2)}</span></div>`).join("") || '<div class="note">No pair of holdings moves together above 0.80.</div>'}
      ${st.shared.length ? `<div class="note">Held by more than one bot: ${st.shared.map((x) => `${h(x.sym)} (${x.bots.map(h).join(", ")})`).join(" · ")}</div>` : ""}
      ${st.missing.length ? `<div class="note">No price history for ${st.missing.map(h).join(", ")}, so they're left out of the estimate.</div>` : ""}
      <div class="note">${h(st.note)}</div>` : `<div class="empty">${h(st.why)}</div>`}</div></div>`;
    const charts = `<div class="card" style="margin-top:12px"><div class="ch">Chart reads <em>· every stock held or near the top of the swing list</em></div><div class="cb">${k.charts.map((c) => c.ok ? `<details class="row" style="display:block"><summary style="display:flex;justify-content:space-between;gap:10px;cursor:pointer"><span><b style="font-weight:500">${h(c.sym)}</b> <span class="dim">${h(c.role)}</span></span><span class="mono">${sig(c.signal)}$${c.price.toFixed(2)} · ${h(c.trend || "")} · RSI ${c.rsi ?? "—"}</span></summary>
      <div class="note">Support ${c.support ? "$" + c.support.price.toFixed(2) + ` (${c.support.touches} touches)` : "none found"} · resistance ${c.resistance ? "$" + c.resistance.price.toFixed(2) + ` (${c.resistance.touches} touches)` : "none found"} · 50-day $${c.sma50 ?? "—"} · 200-day ${c.sma200 != null ? "$" + c.sma200 : "—"}</div>
      ${c.plan.stop != null || c.plan.target != null ? `<div class="note">Stop under support ${c.plan.stop != null ? "$" + c.plan.stop.toFixed(2) : "—"} · target at resistance ${c.plan.target != null ? "$" + c.plan.target.toFixed(2) : "—"}${c.plan.rewardRisk != null ? ` · reward/risk ${c.plan.rewardRisk}` : ""}</div>` : ""}
      ${c.points.map((p) => `<div class="note"><span class="${p.n > 0 ? "up" : p.n < 0 ? "down" : "or"}">${p.n > 0 ? "▲" : p.n < 0 ? "▼" : "●"}</span> ${h(p.text)}</div>`).join("")}</details>` : `<div class="row"><span><b style="font-weight:500">${h(c.sym)}</b> <span class="dim">${h(c.role)}</span></span><span class="dim">${h(c.why)}</span></div>`).join("") || '<div class="empty">Nothing held or ranked yet.</div>'}<div class="note">Rule-based read of daily closes: moving averages, RSI, 3-month momentum, support/resistance. Not advice.</div></div></div>`;
    setTimeout(() => { paintChat(); loadChat(); }, 0);
    setTimeout(loadPm, 0); setTimeout(() => loadDr(false), 0);
    return `<div id="chatBox">${chatHtml()}</div><div id="pmBox">${pmHtml()}</div><div id="drBox">${drHtml()}</div>` + flags + `<div class="grid g2" style="margin-top:12px">${jr}</div>` + stress + charts;
  }

  // ---------------------------------------------------------------- LAB
  function lab() {
    const items = D.bots.map((b) => ({ b, t: b.toughness || gates().find((g) => g.name === b.name) || null, fan: C.fan(b.trades, { start: b.start }) }));
    $("lab").innerHTML = items.map(({ b, t, fan }, i) => `<div class="grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);padding:12px 0;border-top:${i ? "1px solid var(--line)" : "0"}">
      <div><div style="font-size:16px;font-weight:500">${h(b.name)} <span class="tag ${t && t.status === "pass" ? "ok" : t && t.status === "fail" ? "bad" : "warn"}">${h(t ? (t.status === "fail" ? "paused" : t.status) : "untested")}</span></div>
        <div class="muted" style="font-size:12.5px;margin:4px 0 8px">${h(t ? t.label : "No toughness result yet")}</div>
        ${t && t.checks ? t.checks.map((c) => `<div class="row"><span>${c.ok ? '<span class="tag ok">✓</span>' : '<span class="tag bad">✗</span>'}${h(c.label)}</span><span class="mono">${h(c.value)}</span></div>`).join("") : `<div class="note">${h((t && (t.why || t.detail)) || "Judged once its first test runs after a market close.")}</div>`}
        ${t && t.gate ? `<div class="note">${h(t.gate)}</div>` : ""}</div>
      <div><div class="dim mono" style="font-size:10px;letter-spacing:.14em">BAD-LUCK RESHUFFLES OF ITS OWN CLOSED TRADES</div>${fan ? `<canvas class="chart" data-fan="${i}"></canvas><div class="note">Orange: what actually happened · grey: ${fan.paths.length} reshuffles · 1 in 20 ends below ${money(fan.p05)}, median ${money(fan.p50)}.</div>` : '<div class="empty">Needs at least 5 closed trades.</div>'}</div></div>`).join("") || '<div class="empty">No bots reported yet.</div>';
    document.querySelectorAll("[data-fan]").forEach((cv) => { const f = items[+cv.dataset.fan].fan; line(cv, [...f.paths.map((p) => ({ values: p, color: "#9a9a9a", width: 1, alpha: 0.18 })), { values: f.actual, color: OR, width: 2 }], { fmt: (v) => "$" + (v / 1000).toFixed(1) + "k" }); });
  }

  // ---------------------------------------------------------------- RESEARCH
  const CLUSTERS = [["company", "Company & movers", ["company", "mover", "news"]], ["sec", "SEC filings", ["filing", "insider", "fundamentals"]], ["earnings", "Earnings", ["earnings"]],
    ["macro", "Macro & policy", ["macro", "policy", "market"]], ["sectors", "Sectors & patterns", ["sector", "pattern"]], ["portfolio", "Your portfolio", ["portfolio", "ai_trader"]]];
  const STEPS = [["fetch", "Fetching sources"], ["analyze", "Analyzing"], ["connect", "Connecting to what it knows"], ["discover", "Writing findings"], ["save", "Saving"]];
  const hash = (s) => { let x = 2166136261; for (const ch of String(s)) x = Math.imul(x ^ ch.charCodeAt(0), 16777619); return (x >>> 0) / 4294967296; };
  const R2 = { kind: "all", q: "", open: null, stars: [], hover: null };
  const clusterOf = (d) => (CLUSTERS.find((c) => c[2].includes(d.cat)) || CLUSTERS[0])[0];
  const ago = (t) => { if (!t) return ""; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
  function shown() {
    const q = R2.q.trim().toLowerCase();
    return finds().filter((d) => (R2.kind === "all" || clusterOf(d) === R2.kind) && (!q || (d.headline + " " + (d.tickers || []).join(" ") + " " + d.cat).toLowerCase().includes(q)));
  }
  function research() {
    const fs = finds(), sp = D.spider || {}, run = sp.running;
    // kind filter buttons
    const count = (k) => (k === "all" ? fs.length : fs.filter((d) => clusterOf(d) === k).length);
    $("kinds").innerHTML = [["all", "Everything"], ...CLUSTERS.map((c) => [c[0], c[1]])].map(([k, l]) => `<button data-kind="${k}" class="${R2.kind === k ? "on" : ""}">${h(l)} <b>${count(k)}</b></button>`).join("");
    document.querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => { R2.kind = b.dataset.kind; R2.open = null; research(); }));
    // now reading
    const log = run ? (sp.recent || []).find((j) => j.id === run.id) : null, doneSteps = new Set(((log && log.phases) || []).map((x) => x.p)), cur = run && run.phase;
    const secs = run && run.started ? Math.round((Date.now() - run.started) / 1000) : 0;
    $("readSrc").textContent = run ? run.area || "" : "";
    const rel = run && run.sym ? fs.filter((d) => (d.tickers || []).includes(run.sym)).slice(0, 3) : [];
    $("reading").innerHTML = run ? `<h4>${h(run.label)}</h4><div class="dim mono" style="font-size:11px">${h(run.note || "working")} · ${secs}s</div>
      <div class="steps">${STEPS.map(([k, l]) => `<div class="${k === cur ? "on" : doneSteps.has(k) ? "done" : ""}">${h(l)}</div>`).join("")}</div>
      ${rel.length ? `<div class="quote">${rel.map((d, i) => `<span class="${i === 0 ? "cur" : ""}">${h(d.headline)}</span>`).join("<br>")}</div>` : ""}
      ${(run.why || []).length ? `<div class="note">Why now: ${h(run.why.join(" · "))}</div>` : ""}`
      : `<h4>Resting between jobs</h4><div class="muted" style="font-size:13px">${sp.stats && sp.stats.budget ? `${sp.stats.budget.used} of ${sp.stats.budget.max} research jobs used this hour.` : ""} Next job starts on its schedule.</div>`;
    // queue
    const q = sp.queue || []; $("queueN").textContent = q.length ? `${sp.queued || q.length} waiting` : "";
    $("queue").innerHTML = q.length ? q.slice(0, 6).map((j) => `<div class="qi"><span>${h(j.label)}<small>${h((j.why || [])[0] || j.area || "")}</small></span><span class="sc" title="priority score">${Number.isFinite(j.score) ? j.score.toFixed(2) : ""}</span></div>`).join("") : '<div class="empty">Nothing waiting.</div>';
    // findings list
    const L = shown().slice(0, 60), fkey = L.map((d) => d.id + d.u).join("|") + R2.open;
    if (fkey !== R2.fkey) { R2.fkey = fkey; $("flist").innerHTML = L.length ? L.map((d) => { const open = R2.open === d.id, src = (d.sources || [])[0] || {};
      return `<div class="fi ${open ? "sel" : ""}" data-f="${h(d.id)}"><div class="fh"><span class="ar ${d.tone > 0 ? "up" : d.tone < 0 ? "down" : "or"}">${d.tone > 0 ? "▲" : d.tone < 0 ? "▼" : "●"}</span><span>${h(d.headline)}</span></div>
        <div class="meta">${(d.tickers || []).slice(0, 4).map((t) => `<span class="tk">${h(t)}</span>`).join("")}${h(d.cat)} · ${h(src.name || "spider")} · ${h(ago(d.u))}</div>
        ${open ? `<div class="more">${h(d.summary || "")}${d.interp && d.interp.text ? `<div style="margin-top:6px"><b style="font-weight:500;color:var(--text)">What it means:</b> ${h(d.interp.text)}</div>` : ""}<div style="margin-top:6px">${(d.sources || []).filter((x) => x.url && /^https?:\/\//.test(x.url)).slice(0, 3).map((x) => `<a href="${h(x.url)}" target="_blank" rel="noopener noreferrer">${h(x.name)} ↗</a>`).join("")}</div></div>` : ""}</div>`; }).join("")
      : `<div class="empty">${fs.length ? "No findings match." : "The analyst hasn't stored any findings yet."}</div>`;
    document.querySelectorAll("[data-f]").forEach((el) => (el.onclick = (e) => { if (e.target.closest("a")) return; R2.open = R2.open === el.dataset.f ? null : el.dataset.f; research(); })); }
    // thought stream
    $("stream").innerHTML = (sp.recent || []).slice(0, 30).map((j) => `<div><span class="t">${h(tm(j.started))}</span><span>${h(j.label)}${j.summary ? `<br><span class="dim">${h(j.summary)}</span>` : ""}${j.status === "error" ? ' <span class="down">failed</span>' : j.status === "running" ? ' <span class="or">running</span>' : ""}</span></div>`).join("") || '<div class="empty">No jobs yet.</div>';
  }
  $("findQ").addEventListener("input", (e) => { R2.q = e.target.value; research(); });
  // ---------------------------------------------------------------- STRATEGIES
  function strategies() {
    if (!D.bots.find((b) => b.id === D.sel) && D.bots[0]) D.sel = D.bots[0].id;
    $("slist").innerHTML = D.bots.map((b) => { const ds = C.dots(b.toughness || gates().find((g) => g.name === b.name)); return `<div class="srow ${b.id === D.sel ? "on" : ""}" data-s="${h(b.id)}"><div><b>${h(b.name)}</b><small>${h(b.group !== "lab" ? b.detail || b.status : (b.status || "").split(" · ")[0])}</small><div class="dots">${ds.map((x) => `<i class="${x === true ? "y" : x === false ? "n" : ""}"></i>`).join("")}</div></div><canvas data-sp="${h(b.id)}"></canvas><div class="v ${cls(b.ret)}">${pct(b.ret, 1)}</div></div>`; }).join("") || '<div class="cb empty">No bots reported yet.</div>';
    document.querySelectorAll("[data-s]").forEach((el) => (el.onclick = () => { D.sel = el.dataset.s; D.tab = "overview"; strategies(); }));
    document.querySelectorAll("[data-sp]").forEach((cv) => { const b = D.bots.find((x) => x.id === cv.dataset.sp); if (b && b.equity.length > 1) spark(cv, b.equity.map((p) => p.v), b.ret >= 0 ? UP : DN); });
    const b = D.bots.find((x) => x.id === D.sel); if (!b) { $("sdetail").innerHTML = ""; return; }
    botDetail(b, $("sdetail"), strategies);
  }
  // one bot's numbers, charts, toughness, holdings, plans and trades (used by Strategies and the bot pages)
  function botDetail(b, root, rerender) {
    const st = C.stats(b.trades), closed = b.trades.filter((t) => t.pnl != null), wins = closed.filter((t) => t.pnl > 0), losses = closed.filter((t) => t.pnl <= 0);
    const avgW = wins.length ? wins.reduce((a, t) => a + t.pnl, 0) / wins.length : null, avgL = losses.length ? -losses.reduce((a, t) => a + t.pnl, 0) / losses.length : null;
    const dd = b.equity.length ? Math.min(...C.drawdowns(b.equity).map((d) => d.dd)) : null, hi = b.equity.length ? Math.max(...b.equity.map((p) => p.v)) : null;
    const months = C.monthly(b.equity).slice(-12), wk = C.whenItWorks(b.trades), t = b.toughness || gates().find((g) => g.name === b.name);
    const bar = (arr, lab) => { const m = Math.max(1, ...arr.map((x) => Math.abs(x.pnl))); return `<div class="bars">${arr.map((x) => `<div title="${x.n} trades · ${money(x.pnl)}"><i class="${x.pnl > 0 ? "w" : x.pnl < 0 ? "l" : ""}" style="height:${Math.round((Math.abs(x.pnl) / m) * 70)}px"></i>${h(lab(x.key))}</div>`).join("")}</div>`; };
    const trades = `<div class="card"><div class="cb">${b.trades.length ? `<table><tr><th>WHEN</th><th>SIDE</th><th>STOCK</th><th>P&amp;L</th><th style="text-align:left">WHY</th></tr>${b.trades.slice(0, 80).map((x) => `<tr><td class="mono">${h(when(x.t))}</td><td>${h(x.side)}</td><td>${h(x.sym)}</td><td class="${cls(x.pnl)}">${x.pnl == null ? "" : money(x.pnl)}</td><td class="why">${h(x.why)}</td></tr>`).join("")}</table>` : '<div class="empty">No trades yet.</div>'}</div></div>`;
    const over = `<div class="card"><div class="ch">Key numbers <em>· all trades, after costs</em><span class="r">${closed.length} closed</span></div><div class="kc">
        <div><small>WIN RATE</small><b>${st.winRate == null ? "—" : (st.winRate * 100).toFixed(1) + "%"}</b><span>${wins.length} won · ${losses.length} lost</span><div class="bar"><s style="width:${(st.winRate || 0) * 100}%"></s><u style="width:${st.winRate == null ? 0 : (1 - st.winRate) * 100}%"></u></div></div>
        <div><small>AVG WIN : LOSS</small><b>${avgW && avgL ? "1 : " + (avgW / avgL).toFixed(2) : "—"}</b><span>win ${money(avgW)} · loss ${money(avgL)}</span></div>
        <div><small>EXPECTANCY</small><b class="${cls(closed.length ? st.net / closed.length : null)}">${closed.length ? money(st.net / closed.length) : "—"}</b><span>per trade, after costs</span></div>
        <div><small>TRADES</small><b>${b.trades.length || b.closed || 0}</b><span>${b.group !== "lab" ? "fills recorded" : `${b.openCount || 0} open · ${b.queued || 0} queued`}</span></div>
        <div><small>MAX DRAWDOWN</small><b class="${dd ? "down" : ""}">${dd == null ? (b.drawdown != null ? "−" + (b.drawdown * 100).toFixed(1) + "%" : "—") : (dd * 100).toFixed(1) + "%"}</b><span>${hi ? "below its high of " + money(hi) : "from its own high"}</span></div></div></div>
      <div class="card" style="margin-top:12px"><div class="ch">Equity curve <em>· paper dollars, after costs · grey: S&amp;P 500</em><span class="r ${cls(b.ret)}">${pct(b.ret)}${b.benchRet != null ? ` · S&amp;P ${pct(b.benchRet)}` : ""}</span></div><div class="cb">${b.group !== "lab" ? '<canvas class="chart sEq"></canvas><canvas class="chart sm sDd" style="margin-top:6px"></canvas>' : '<div class="empty">Strategy Lab books record a daily snapshot; their curve shows in the main site\'s Strategy Lab table after two sessions.</div>'}</div></div>
      <div class="grid g2" style="margin-top:12px"><div class="card"><div class="ch">Monthly robustness <em>· win or loss per month</em></div><div class="cb">${months.length ? `<div class="months">${months.map((m) => `<div class="${m.ret > 0 ? "w" : m.ret < 0 ? "l" : ""}">${h(m.m.slice(2))}<br>${pct(m.ret, 1)}</div>`).join("")}</div>` : '<div class="empty">Waiting for data: twelve boxes, green a winning month, red a losing one.</div>'}</div></div>
        <div class="card"><div class="ch">When does it work <em>· New York time</em></div><div class="cb">${closed.length ? bar(wk.weekday, (x) => x) + bar(wk.hour, (x) => (x > 12 ? x - 12 : x) + (x >= 12 ? "p" : "a")) : '<div class="empty">Waiting for data: results per weekday and hour appear after closed trades.</div>'}</div></div></div>
      ${t ? `<div class="card" style="margin-top:12px"><div class="ch">Toughness test <em>· ${h(t.label || t.status)}</em></div><div class="cb">${(t.checks || []).map((x) => `<div class="row"><span>${x.ok ? '<span class="tag ok">✓</span>' : '<span class="tag bad">✗</span>'}${h(x.label)}</span><span class="mono">${h(x.value)}</span></div>`).join("") || `<div class="muted">${h(t.detail || t.why || "")}</div>`}<div class="note">${h(t.gate || "")}</div></div></div>` : ""}
      <div class="grid g2" style="margin-top:12px"><div class="card"><div class="ch">Holding now</div><div class="cb">${b.positions.length ? `<table><tr><th>STOCK</th><th>VALUE</th><th>P&amp;L</th></tr>${b.positions.map((p) => `<tr><td>${h(p.sym)}</td><td>${money(p.value)}</td><td class="${cls(p.pnl)}">${money(p.pnl)}</td></tr>`).join("")}</table>` : '<div class="empty">No open positions.</div>'}</div></div>
        <div class="card"><div class="ch">Working on next</div><div class="cb">${b.plans.length ? b.plans.slice(0, 10).map((o) => `<div class="row"><span><span class="tag ${o.side === "BUY" ? "ok" : "bad"}">${h(o.side)}</span>${h(o.sym)} ${o.amount ? money(o.amount) : ""}<div class="note" style="margin:2px 0 0">${h(String(o.why || "").slice(0, 160))}</div></span><span class="dim">${h(o.when)}</span></div>`).join("") : '<div class="empty">Nothing queued right now.</div>'}</div></div></div>`;
    root.innerHTML = `<div class="card"><div class="cb head"><h2>${h(b.name)}</h2><p>${h(b.group === "main" ? "Main bot · paper account racing the S&P 500" : b.desk === "portfolio" ? "Portfolio bot · paper account" : b.group === "desk" ? "Desk trader · $30,000 paper account racing the S&P 500" : "Strategy Lab experiment · $30,000 paper book")}${b.detail ? " · " + h(b.detail) : ""}</p></div></div>
      <div class="tabs"><button data-t="overview" class="${D.tab === "overview" ? "on" : ""}">OVERVIEW</button><button data-t="trades" class="${D.tab === "trades" ? "on" : ""}">TRADES · ${b.trades.length}</button></div>${D.tab === "trades" ? trades : over}`;
    root.querySelectorAll("[data-t]").forEach((x) => (x.onclick = () => { D.tab = x.dataset.t; rerender(); }));
    if (D.tab === "overview" && root.querySelector(".sEq")) {
      const b0 = (b.equity.find((p) => p.b != null) || {}).b;
      line(root.querySelector(".sEq"), [{ values: b.equity.map((p) => (p.b != null && b0 ? (p.b / b0) * b.start : NaN)), color: "#5a5a5a", width: 1 }, { values: b.equity.map((p) => p.v), color: UP, width: 1.8, fill: "rgba(61,220,132,.22)" }], { fmt: (v) => "$" + (v / 1000).toFixed(1) + "k" });
      line(root.querySelector(".sDd"), [{ values: C.drawdowns(b.equity).map((d) => d.dd * 100), color: DN, fill: "rgba(255,90,90,.25)" }], { fmt: (v) => v.toFixed(1) + "%", zero: true });
    }
  }

  // ---------------------------------------------------------------- RULEBOOK
  function rule() {
    const r = RULES[D.rule]; if (!r) { $("rule").innerHTML = '<div class="empty">No rules loaded.</div>'; return; }
    $("ruleN").textContent = `CARD ${D.rule + 1} OF ${RULES.length}`;
    $("rule").innerHTML = `<div class="rule"><div><canvas id="rulePic"></canvas><div class="note">Illustration of the idea, not market data.</div></div>
      <div><div>${r.tags.map((t) => `<span class="tag">${h(t)}</span>`).join("")}<span class="tag ok">in the code</span></div><h3>${h(r.title)}</h3><div class="kick">IN PLAIN WORDS</div><p style="margin:0;font-size:15px;line-height:1.5">${h(r.plain)}</p>
        <pre class="code">${h(r.code)}</pre><div class="dim mono" style="font-size:11px">from ${h(r.src)}</div></div></div>
      <div class="pager"><button data-rp="-1">‹ previous</button>${RULES.map((_, i) => `<i class="${i === D.rule ? "on" : ""}"></i>`).join("")}<button data-rp="1">next ›</button></div>
      <div class="rulelist">${RULES.map((x, i) => `<button data-ri="${i}" class="${i === D.rule ? "on" : ""}">${h(x.title)}</button>`).join("")}</div>`;
    document.querySelectorAll("[data-rp]").forEach((b) => (b.onclick = () => { D.rule = (D.rule + +b.dataset.rp + RULES.length) % RULES.length; rule(); }));
    document.querySelectorAll("[data-ri]").forEach((b) => (b.onclick = () => { D.rule = +b.dataset.ri; rule(); }));
    pic($("rulePic"), r.pic);
  }
  function pic(cv, kind) {
    const k = setup(cv); if (!k) return; const { c, w, hh } = k; let s = 7; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const label = (t, x, y, col = "#8a8a8a") => { c.fillStyle = col; c.font = "11px monospace"; c.fillText(t, x, y); };
    const walk = (n, start, drift, vol) => { const out = []; let p = start; for (let i = 0; i < n; i++) { const o = p; p = p * (1 + drift + (rnd() - 0.5) * vol); out.push([o, Math.max(o, p) * (1 + (rnd() * vol) / 3), Math.min(o, p) * (1 - (rnd() * vol) / 3), p]); } return out; };
    const candles = (arr, hiIdx = []) => {
      const x0 = 20, x1 = w - 20, y0 = 34, y1 = hh - 40, mn = Math.min(...arr.map((a) => a[2])), mx = Math.max(...arr.map((a) => a[1]));
      const X = (i) => x0 + (i + 0.5) * ((x1 - x0) / arr.length), Y = (v) => y1 - ((v - mn) / (mx - mn || 1)) * (y1 - y0), bw = Math.max(3, ((x1 - x0) / arr.length) * 0.55);
      arr.forEach(([o, hv, lo, cl], i) => { c.strokeStyle = c.fillStyle = hiIdx.includes(i) ? OR : cl >= o ? "#cfcfcf" : "#6b6b6b"; c.beginPath(); c.moveTo(X(i), Y(hv)); c.lineTo(X(i), Y(lo)); c.stroke(); c.fillRect(X(i) - bw / 2, Math.min(Y(o), Y(cl)), bw, Math.max(1.5, Math.abs(Y(o) - Y(cl)))); });
      return { X, Y };
    };
    if (kind === "pullback") { const a = walk(22, 100, 0.006, 0.02), p = a[21][3]; a.push([p, p, p * 0.96, p * 0.965]); const q = a[22][3]; a.push([q, q, q * 0.96, q * 0.962]); a.push(...walk(6, a[23][3], 0.012, 0.015)); const { X, Y } = candles(a, [22, 23]); label("2-day dip, RSI(2) < 10", X(13), Y(a[23][2]) + 24, OR); label("bounce above the 5-day average → sell", 24, 22); }
    else if (kind === "rotation") { const names = ["XLK", "XLF", "XLV", "XLE", "XLI", "XLY", "XLP", "XLU", "XLB", "XLC", "XLRE"], v = names.map(() => rnd() * 0.3 - 0.08).sort((a, b) => b - a), bw = (w - 40) / names.length, y0 = hh / 2; v.forEach((x, i) => { c.fillStyle = i < 3 ? OR : "#2e2e2e"; c.fillRect(20 + i * bw + 4, x > 0 ? y0 - x * 500 : y0, bw - 8, Math.abs(x * 500)); label(names[i], 20 + i * bw + 4, hh - 14); }); label("hold the top 3 (only if above their 200-day)", 24, 22, OR); }
    else if (kind === "drift") { const a = walk(12, 100, 0.001, 0.015), l = a[11][3]; a.push([l * 1.03, l * 1.06, l * 1.02, l * 1.05]); a.push(...walk(14, l * 1.05, 0.005, 0.012)); const { X } = candles(a, [12]); label("EPS beat, stock +5% on the report", X(3), 22, OR); label("then it drifts", X(18), 40); }
    else if (kind === "insider") { const a = walk(30, 100, -0.002, 0.02), { X, Y } = candles(a); [8, 11, 13].forEach((i) => { c.fillStyle = UP; c.beginPath(); c.arc(X(i), Y(a[i][2]) + 14, 5, 0, Math.PI * 2); c.fill(); label("buy", X(i) - 10, Y(a[i][2]) + 32, UP); }); label("3 different insiders buy (SEC Form 4)", 24, 22, OR); }
    else if (kind === "fan") { const paths = []; for (let p = 0; p < 40; p++) { let v = 0; const a = [0]; for (let i = 0; i < 60; i++) { v += (rnd() - 0.47) * 2; a.push(v); } paths.push(a); } const all = paths.flat(), mn = Math.min(...all), mx = Math.max(...all); paths.forEach((a, j) => { c.strokeStyle = j === 0 ? OR : "rgba(180,180,180,.2)"; c.lineWidth = j === 0 ? 2 : 1; c.beginPath(); a.forEach((v, i) => { const x = 20 + (i / 60) * (w - 40), y = hh - 30 - ((v - mn) / (mx - mn)) * (hh - 60); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.stroke(); }); c.lineWidth = 1; label("bad-luck reshuffles of the same trades", 24, 22, OR); }
    else {
      const a = walk(34, 100, kind === "defense" ? -0.004 : 0.003, kind === "defense" ? 0.03 : 0.018), { X, Y } = candles(a, kind === "check" ? [26] : []);
      const words = { rank: "every candidate gets one score", check: "spider finds a red flag → buy vetoed", defense: "VIX spikes and the S&P drops → defense", earn: "report in 3 days → hold or trim", regime: "a new regime must last 3 days", stops: "the trailing stop follows the high" }; label(words[kind] || "", 24, 22, OR);
      if (kind === "stops") { let pk = 0; c.strokeStyle = DN; c.setLineDash([4, 4]); c.beginPath(); a.forEach((x, i) => { pk = Math.max(pk, x[3]); i ? c.lineTo(X(i), Y(pk * 0.92)) : c.moveTo(X(i), Y(pk * 0.92)); }); c.stroke(); c.setLineDash([]); }
      if (kind === "regime") ["calm", "calm", "choppy?", "choppy?", "choppy ✓"].forEach((t, i) => label(t, X(18 + i * 3), hh - 14, i === 4 ? OR : "#6b6b6b"));
    }
  }

  // ---------------------------------------------------------------- AGENT ROOM (2.5D, drawn in code)
  // Four rows of four: research, traders, portfolios, management. A desk with its walls and chair takes 2.84 × 3.1, so
  // seats 4.7 and 4.5 apart leave a walkway on every side.
  const FLOOR = 8.9, ROOM_W = 31, ROOM_H = 23.5;
  const SEATS = Object.fromEntries([["premarket", "brief", "scout", "research"], ["swing", "day", "quant", "news-wire"], ["pf-aggressive", "pf-average", "pf-safety", "risk"], ["spider", "coach", "hof", "fixer"]]
    .flatMap((row, r) => row.map((id, i) => [id, [-7.05 + i * 4.7, -6.9 + r * 4.5]])));
  // information that really passes between two desks; it moves only when the server recorded something passing
  const ROOM_LINKS = [["spider", "swing", "research"], ["spider", "quant", "research"], ["spider", "brief"], ["risk", "swing", "risk"], ["risk", "day", "risk"], ["risk", "quant", "risk"], ["coach", "swing", "coach"], ["coach", "day", "coach"], ["coach", "quant", "coach"],
    ["news-wire", "pf-aggressive", "headlines"], ["news-wire", "pf-average", "headlines"], ["news-wire", "pf-safety", "headlines"]];
  function agents() {
    return agentList().map((a) => {
      const [x, z] = SEATS[a.id];
      const work = D.raw.work?.enabled ? D.raw.work.desks?.[a.id] : null;
      const busy = a.busy || work?.state === "running";
      const status = busy ? "working" : work?.state === "error" ? "check failed" : work ? (D.raw.work.onDuty === false ? "outside work hours" : "scheduled") : "status unavailable";
      // the caption is the bot's own last logged action; for the support desks, what the running check is or what the last one found
      const mine = D.raw.screens?.bots?.[a.id]?.log?.[0], headline = mine ? mine.text : a.busy || a.b ? a.now : work ? (work.state === "running" ? work.task : work.summary || (work.nextAt ? "Next check at " + tm(work.nextAt).slice(0, 5) : "Hasn't run yet")) : a.now;
      return { ...a, x, z, cube: a.id !== "spider", busy, status, work, headline };
    });
  }
  function agentList() {
    const sp = D.spider || {}, bot = (id) => D.bots.find((x) => x.id === id);
    const botAgent = (id, name, role, next) => { const b = bot(id); return { id, name, role, b,
      now: b ? (b.plans.length ? `Queued ${b.plans.length} order${b.plans.length > 1 ? "s" : ""}: ${b.plans.slice(0, 3).map((o) => `${o.side} ${o.sym}`).join(", ")}` : b.positions.length ? `Watching ${b.positions.length} open position${b.positions.length > 1 ? "s" : ""}` : b.status || "No positions or orders") : "Offline",
      why: b ? b.detail || b.status : "", found: b && b.trades[0] ? `Last trade: ${b.trades[0].side} ${b.trades[0].sym} — ${String(b.trades[0].why || "").slice(0, 120)}` : "No trades yet", next }; };
    return [
      { id: "spider", name: "ANALYST", role: "researcher · SEC filings, news, earnings, macro", busy: !!sp.running,
        now: sp.running ? sp.running.label : "Between research jobs", why: sp.running ? sp.running.note || sp.running.phase || "" : "Researches SEC filings, news, earnings and macro releases.",
        found: (sp.recent || [])[0] ? `${sp.recent[0].label}${sp.recent[0].summary ? " — " + sp.recent[0].summary : ""}` : "—", next: (sp.queue || [])[0] ? sp.queue[0].label : "Nothing queued", jobs: sp.recent || [] },
      botAgent("swing", "SWING BOT", "trader · RSI(2) pullbacks in 45 large caps, holds up to 10", "Decides once per session on finished daily closes, 23 hours a day; 8% stop checked every minute."),
      botAgent("day", "DAY TRADER", "trader · 5-minute opening range breakout on SPY, QQQ, IWM, DIA", "Trades each session's first minutes, at most once per ETF; out before the session ends."),
      botAgent("quant", "QUANT", "allocator · time-series momentum across 8 asset classes", "Plans at 4:25 PM; fills at the next real price within 1%, or the open."),
      botAgent("news-wire", "NEWS TRADER", "trader · buys or shorts within seconds of reading a clear headline", "Reads the feeds every 20 seconds; out by the stop, the target or two hours."),
      botAgent("pf-aggressive", "AGGRESSIVE", "portfolio bot · keeps 80% stocks, 20% T-bills", "Checks its split every minute and re-ranks the S&P 500 every 30 minutes."),
      botAgent("pf-average", "AVERAGE", "portfolio bot · keeps 50% stocks, 50% T-bills", "Checks its split every minute and re-ranks the S&P 500 every 30 minutes."),
      botAgent("pf-safety", "SAFETY", "portfolio bot · keeps 20% stocks, 80% T-bills", "Checks its split every minute and re-ranks the S&P 500 every 30 minutes."),
      ...moreAgents(),
      { id: "risk", name: "RISK DESK", role: "guard · loss stop, drawdown lock, exposure",
        now: D.raw.desk ? `${D.raw.desk.mode}: ${D.raw.desk.reason || ""}` : "—", why: "One shared risk budget for every bot.",
        found: D.raw.desk && D.raw.desk.state ? `Daily loss ${money(D.raw.desk.state.dailyLoss)} · drawdown ${money(D.raw.desk.state.drawdown)}` : "—", next: "Approves or shrinks every new entry." },
      coachAgent(),
    ];
  }
  // Every other bot on Market Desk and Bot HQ (My Trader is the owner, not a bot, so it stays out of the room)
  function moreAgents() {
    const dr = D.raw.doctor, hf = dr && dr.headOfFinance, pm = D.pm, b = D.raw.brief, sp = D.spider || {};
    const scout = (sp.recent || []).filter((j) => j.type === "strategy_scout" || /strateg/i.test(j.label || ""));
    const gh = D.gh || {}, openIss = (gh.issues || []).filter((i) => i.state === "open");
    const gap = pm && pm.report ? [...(pm.report.up || []), ...(pm.report.down || [])].sort((x, y) => Math.abs(y.gapPct) - Math.abs(x.gapPct))[0] : null;
    return [
      { id: "hof", name: "HEAD OF FINANCE", role: "manager · reviews every bot, fixes what breaks, escalates the rest",
        now: hf && hf.status ? hf.status.text : "Waiting for its first review", why: "Checks that each bot is doing its job, retries automatic fixes up to three times, sends code bugs to the Code Fixer, and leaves safety calls to you.",
        found: hf && hf.log && hf.log[0] ? hf.log[0].text : "Nothing has needed fixing yet.", next: "Runs on the recurring desk schedule." },
      { id: "premarket", name: "PRE-MARKET DESK", role: "scout · gaps before the open and after the close",
        now: pm ? (pm.phase === "off" ? "Resting: regular session or pause" : pm.phase === "pre" ? "U.S. pre-market session" : pm.phase === "night" ? "Overnight session" : "U.S. after-hours session") : "—",
        why: "Watches real pre-market and after-hours trades, warns when a bot's holding gaps, and keeps the swing bot out of big gappers right after the open.",
        found: gap ? `Biggest gap: ${gap.sym} ${gap.gapPct >= 0 ? "+" : ""}${gap.gapPct.toFixed(1)}%` : "No big gaps in its last scan.", next: "Extended-hours gap scans run every five minutes during their market windows." },
      { id: "brief", name: "MORNING BRIEF", role: "writer · your overnight report",
        now: b ? `${(b.overnight || []).length} overnight items · ${(b.flags || []).length} risk flags` : "—", why: "Writes your morning report: what came in overnight, what each bot plans for the open, and the risk flags.",
        found: b && b.overnight && b.overnight[0] ? b.overnight[0].headline : "Nothing new since the close.", next: "Refreshes as the Analyst and trading bots gather more information." },
      { id: "research", name: "RESEARCH ASSISTANT", role: "analyst · answers your market questions",
        now: "AI Lab → Research Assistant", why: "Answers questions about stocks, your portfolio and the market using the site's data.",
        found: "Your conversations stay in the AI Lab tab.", next: "Open AI Lab → Research Assistant to ask a question." },
      { id: "scout", name: "STRATEGY SCOUT", role: "researcher · new quant and hedge-fund strategy research", busy: sp.running?.type === "strategy_scout",
        now: sp.running?.type === "strategy_scout" ? sp.running.label : scout[0] ? `Last run ${when(scout[0].started)}` : "Waiting for its next run", why: "Reads new quant-finance and hedge-fund research feeds and saves strategy ideas worth backtesting in the Quant Lab.",
        found: scout[0] && scout[0].summary ? scout[0].summary : "No scout report yet.", next: "Scans its research feeds about twice a day." },
      { id: "fixer", name: "CODE FIXER", role: "engineer · fixes the code bugs the Head of Finance files",
        now: D.gh ? (openIss.length ? `${openIss.length} bug${openIss.length > 1 ? "s" : ""} waiting` : "No open bugs") : "Checking GitHub…",
        why: "The Code Fixer tracks reported issues and follow-up changes on GitHub.",
        found: gh.fixes && gh.fixes[0] ? `Last fix: ${gh.fixes[0].msg}` : "No fixes needed yet.", next: "Weekdays at 10:30 AM, 1:30 PM and 4:30 PM ET." },
    ];
  }
  // the code fixer works on GitHub: its open/closed bug reports and its fix commits (public repo, read without a token)
  async function loadGh() {
    if (D.ghAt && Date.now() - D.ghAt < 5 * 60e3) return; D.ghAt = Date.now();
    try { D.gh = await get("/api/doctor/github"); } catch { D.gh = D.gh || { issues: [], fixes: [], err: true }; }
    if (D.view === "bot" && D.botId === "fixer") botPage();
  }
  function aboutCard(a) {
    return `<div class="card" style="margin-top:12px"><div class="ch">About</div><div class="cb">
      <div class="row" style="display:block"><span class="dim mono" style="font-size:10px;letter-spacing:.14em">WHAT IT IS</span><div>${h(a.why)}</div></div>
      <div class="row" style="display:block"><span class="dim mono" style="font-size:10px;letter-spacing:.14em">DESK UPDATE</span><div>${h(a.now)}</div></div>
      <div class="row" style="display:block"><span class="dim mono" style="font-size:10px;letter-spacing:.14em">LATEST RESULT</span><div>${h(a.found)}</div></div>
      <div class="row" style="display:block"><span class="dim mono" style="font-size:10px;letter-spacing:.14em">RUNS NEXT</span><div>${h(a.next)}</div></div></div></div>`;
  }
  function deskWorkCard(work) {
    if (!work) return "";
    const report = work.report;
    const citations = (report?.citations || []).map((entry) => {
      const links = (entry.sources || []).filter((s) => /^https?:\/\//i.test(s.url || ""))
        .map((s) => `<a href="${h(s.url)}" target="_blank" rel="noopener noreferrer">${h(s.name || "Source")} ↗</a>`);
      return `<div class="note">${h(entry.headline)}${links.length ? " · " + links.join(" · ") : ""}</div>`;
    }).join("");
    return `<div class="card" style="margin-top:12px"><div class="ch">Scheduled work</div><div class="cb">
      <div class="row"><span>${h(work.task)}</span><span class="dim mono">${work.state === "running" ? `Started ${h(when(work.lastStartedAt))} ET` : work.lastFinishedAt ? `Last run ${h(when(work.lastFinishedAt))} ET` : "First check pending"}</span></div>
      ${work.summary ? `<div class="note">${h(work.summary)}</div>` : ""}
      ${report?.answer ? `<h4>${h(report.question || "Latest research")}</h4><div style="white-space:pre-wrap">${h(report.answer)}</div>${citations}` : ""}
      ${work.nextAt ? `<div class="note">Next check ${h(when(work.nextAt))} ET</div>` : ""}</div></div>`;
  }
  // pages for the supporting desks
  function morePage(a) {
    const card = (title, inner) => `<div class="card" style="margin-top:12px"><div class="ch">${title}</div><div class="cb">${inner}</div></div>`;
    if (a.id === "hof") return aboutCard(a) + `<div id="drBox">${drHtml()}</div>`;
    if (a.id === "premarket") return aboutCard(a) + `<div id="pmBox">${pmHtml()}</div>`;
    if (a.id === "brief") { const b = D.raw.brief;
      return aboutCard(a) + (b ? card("Today's brief", `<div class="dim mono" style="font-size:10px;letter-spacing:.14em">WHAT CAME IN OVERNIGHT</div>${(b.overnight || []).slice(0, 10).map((d) => `<div class="row"><span>${h(d.headline)}</span></div>`).join("") || '<div class="note">Nothing new since the close.</div>'}
        <div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:10px">PLANS FOR THE OPEN</div>${(b.plans || []).map((p) => `<div class="row"><span>${h(p.bot)}</span><span class="muted">${p.orders.length ? p.orders.slice(0, 6).map((o) => `${h(o.side)} ${h(o.sym)}`).join(", ") : h(p.empty)}</span></div>`).join("")}
        <div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-top:10px">RISK FLAGS</div>${(b.flags || []).map((x) => `<div class="row"><span class="${x.level === "high" ? "down" : x.level === "med" ? "or" : ""}">${h(x.text)}</span></div>`).join("") || '<div class="note">None this morning.</div>'}`) : card("Today's brief", '<div class="empty">Not ready yet.</div>')); }
    if (a.id === "research") return aboutCard(a) + card("How to use it", '<div class="note">Open Market Desk → Research → Pages → Research Assistant and ask anything: "why is NVDA down today?", "compare MSFT and GOOGL margins", "what do my bots hold?". Answers use the site\'s live quotes, news and filings.</div><div style="margin-top:8px"><a class="btn" href="/#studio-ask">Open Research Assistant</a></div>');
    if (a.id === "scout") { const sp = D.spider || {}, jobs = (sp.recent || []).filter((j) => j.type === "strategy_scout" || /strateg/i.test(j.label || "")).slice(0, 12);
      return aboutCard(a) + card("Its runs", jobs.length ? jobs.map((j) => `<div class="row" style="display:block"><span class="mono dim">${h(when(j.started))}</span> ${h(j.label)}${j.summary ? `<div class="note">${h(j.summary)}</div>` : ""}</div>`).join("") : '<div class="empty">No strategy-scout run in the Analyst\'s recent jobs.</div>'); }
    if (a.id === "fixer") { const g = D.gh;
      return aboutCard(a) + (!g ? card("Its work", '<div class="empty">Loading from GitHub…</div>') : card("Bug reports it works on <em>· from the Head of Finance</em>", (g.issues || []).length ? g.issues.map((i) => `<div class="row"><span><span class="tag ${i.state === "open" ? "warn" : "ok"}">${i.state === "open" ? "OPEN" : "FIXED"}</span> <a href="${h(i.url)}" target="_blank" rel="noopener">#${i.n}</a> ${h(i.title.replace(/^\[doctor\] /, ""))}</span><span class="mono dim">${h(when(i.closed || i.at))}</span></div>`).join("") : '<div class="note">No bug reports filed yet. That means the Head of Finance hasn\'t found anything it couldn\'t fix itself.</div>')
        + card("Fixes it pushed", (g.fixes || []).length ? g.fixes.map((c) => `<div class="row"><span><a href="${h(c.url)}" target="_blank" rel="noopener" class="mono">${h(c.sha)}</a> ${h(c.msg)}</span><span class="mono dim">${h(when(c.at))}</span></div>`).join("") : '<div class="note">No fixes needed yet.</div>')
        + (g.err ? `<div class="note" style="margin-top:8px">GitHub couldn't be reached just now.</div>` : "")); }
    return null;
  }
  function coachAgent() {
    const k = D.coach;
    return { id: "coach", name: "COACH", role: "VP of Finance · fixes what the bots do wrong, reports to you",
      now: k ? `${(k.fixed || []).length} fix${(k.fixed || []).length === 1 ? "" : "es"} in place · ${(k.noted || []).length} reviewed and left alone` : D.coachErr ? "Offline" : "Reviewing the other bots…",
      why: "VP of Finance: reviews every bot's trades, risk and charts, fixes what they're doing wrong by itself, and reports to you.", found: k && k.fixed && k.fixed[0] ? `Fixed: ${k.fixed[0].fix}` : "Nothing needed fixing.", next: "Re-reviews and re-fixes every 2 hours." };
  }
  const room = { hits: [], drag: null };
  function P(x, y, z, w, hh) { const a = D.rot, X = x * Math.cos(a) - z * Math.sin(a), Z = x * Math.sin(a) + z * Math.cos(a), s = Math.min(w / ROOM_W, hh / ROOM_H); return [w / 2 + (X - Z) * 0.87 * s, hh * 0.57 + (X + Z) * 0.5 * s - y * s, X + Z]; }
  // draw flat 2D content (w × h local pixels) onto a 3D rectangle: o = top-left corner, ex = top-right, ey = bottom-left (all projected)
  function onPlane(c, o, ex, ey, w, h, fn) { c.save(); c.transform((ex[0] - o[0]) / w, (ex[1] - o[1]) / w, (ey[0] - o[0]) / h, (ey[1] - o[1]) / h, o[0], o[1]); try { fn(c); } finally { c.restore(); } }
  function lineIn(c, vals, x, y, w, h, color, width = 2) {
    const v = vals.filter(Number.isFinite); if (v.length < 2) return false; const mn = Math.min(...v), mx = Math.max(...v), rg = mx - mn || 1;
    c.strokeStyle = color; c.lineWidth = width; c.beginPath(); v.forEach((q, i) => { const X = x + (i / (v.length - 1)) * w, Y = y + h - ((q - mn) / rg) * h; i ? c.lineTo(X, Y) : c.moveTo(X, Y); }); c.stroke(); c.lineWidth = 1; return true;
  }
  const UPC = "#3ddc84", DNC = "#ff5f5f";
  // What each agent's three screens show: exactly what it last read and did, from its own records. Empty when there is nothing.
  const T = (text, tone) => ({ text: String(text ?? ""), tone }), tradeLog = (b) => (b ? b.trades : []).filter((x) => x.t).map((x) => ({ t: x.t, text: `${x.side} ${x.sym}${x.price != null ? " @ " + x.price.toFixed(2) : ""}`, why: x.why, tone: /^(BUY|COVER)$/.test(x.side) ? "up" : "down" }));
  const jobLog = (jobs) => (jobs || []).map((j) => ({ t: j.started, text: j.label, why: j.summary })), logScreen = (title, lines) => ({ title, kind: "log", lines: (lines || []).slice(0, 14) });
  const tableScreen = (x) => ({ title: x.title, kind: "table", cols: x.cols, rows: x.rows, foot: x.at ? "scanned " + tm(x.at) : "" });
  const chartScreen = (x) => (x ? { title: `${x.sym} · ${x.what}`, kind: "chart", vals: x.vals, levels: x.levels } : { title: "CHART", kind: "none" });
  const workScreen = (a) => logScreen("LAST CHECK", a.work ? [{ t: a.work.lastFinishedAt || a.work.lastStartedAt, text: a.work.task, why: a.work.summary }, ...(a.work.nextAt ? [{ t: a.work.nextAt, text: "Next check" }] : [])].filter((x) => x.t) : []);
  function screens(a) {
    const S = D.raw.screens, mine = S && S.bots && S.bots[a.id], auto = D.raw.auto, tr = auto && (auto.traders || []).find((x) => x.id === a.id);
    if (mine && mine.table) return [chartScreen(mine.chart), tableScreen(mine.table), logScreen("ACTIVITY", [...mine.log, ...tradeLog(a.b)].sort((x, y) => (y.now ? 1 : 0) - (x.now ? 1 : 0) || y.t - x.t))];
    if (a.id === "news-wire") { const items = (S && S.news && S.news.items) || [];
      return [logScreen("HEADLINES IT READ", items.map((n) => ({ t: n.time || n.seen, text: (n.sym ? n.sym + ": " : "") + n.title, tone: n.tone > 0 ? "up" : n.tone < 0 ? "down" : null, why: n.result }))),
        { title: "DECISIONS", kind: "table", cols: ["SYM", "READS", "DID"], rows: items.filter((n) => n.sym).map((n) => [T(n.sym), T(n.tone > 0 ? "good" : n.tone < 0 ? "bad" : "neutral", n.tone > 0 ? "up" : n.tone < 0 ? "down" : null), T(n.result || "—", /^(Buying|Shorting|Closing)/.test(n.result || "") ? "or" : null)]) }, logScreen("ITS TRADES", tradeLog(a.b))]; }
    if (tr) { const sc = auto.scan || {}, flow = (auto.flow || []).filter((f) => f.to === a.id).map((f) => ({ t: f.t, text: f.what }));
      return [mine && mine.chart ? chartScreen(mine.chart) : { title: "STOCKS VS TARGET", kind: "gauge", v: tr.stockShare, sub: `${tr.stockShare != null ? Math.round(tr.stockShare * 100) : 0}% now, ${Math.round((tr.stockTarget || 0) * 100)}% target` },
        { title: `RANKING · ${sc.scanned || 0} STOCKS`, kind: "table", cols: ["#", "SYM", "3-MO", "6-MO", ""], foot: sc.at ? "scanned " + tm(sc.at) : "", rows: (sc.top || []).slice(0, 10).map((r) => { const q = tr.pending.find((o) => o.sym === r.sym), hold = tr.positions.some((p) => p.sym === r.sym); return [T(r.rank), T(r.sym), T(pct(r.r3, 0), r.r3 >= 0 ? "up" : "down"), T(pct(r.r6, 0), r.r6 >= 0 ? "up" : "down"), q ? T("ORDER", "or") : hold ? T("HOLD", "up") : T("")]; }) },
        logScreen(`${tr.stockShare != null ? Math.round(tr.stockShare * 100) : 0}% STOCKS · TARGET ${Math.round((tr.stockTarget || 0) * 100)}%`, [...tradeLog(a.b), ...flow].sort((x, y) => y.t - x.t))]; }
    if (a.id === "premarket") { const r = D.pm && D.pm.report, side = (l) => (l || []).slice(0, 5).map((x) => [T(x.sym), T(Number.isFinite(x.price) ? x.price.toFixed(2) : "—"), T((x.gapPct >= 0 ? "+" : "") + x.gapPct.toFixed(1) + "%", x.gapPct >= 0 ? "up" : "down")]);
      return [{ title: "BIGGEST GAPS", kind: "table", cols: ["SYM", "PRICE", "GAP"], rows: r ? [...side(r.up), ...side(r.down)] : [], foot: r ? "scanned " + tm(r.t) : "" }, logScreen("ALERTS ON HOLDINGS", ((D.pm && D.pm.alerts) || []).map((x) => ({ t: r && r.t, text: x.text, tone: "down" }))), workScreen(a)]; }
    if (a.id === "brief") { const b = D.raw.brief || {}; return [logScreen("CAME IN OVERNIGHT", (b.overnight || []).map((x) => ({ text: x.headline }))), logScreen("RISK FLAGS", (b.flags || []).map((x) => ({ text: x.text, tone: x.level === "high" ? "down" : null }))), workScreen(a)]; }
    if (a.id === "scout") return [logScreen("RESEARCH RUNS", jobLog((D.spider && D.spider.recent || []).filter((j) => j.type === "strategy_scout" || /strateg/i.test(j.label || "")))), workScreen(a)];
    if (a.id === "research") { const r = a.work && a.work.report; return [logScreen("QUESTION", r ? [{ text: r.question || "" }] : []), logScreen("ANSWER", r && r.answer ? String(r.answer).split(/\n+/).filter(Boolean).map((text) => ({ text })) : []), workScreen(a)]; }
    if (a.id === "hof") { const dr = D.raw.doctor || {}; return [logScreen("PROBLEMS FOUND", (dr.findings || []).map((x) => ({ t: x.first, text: x.text, tone: x.sev === "bug" ? "down" : null }))), logScreen("WHAT IT DID", ((dr.headOfFinance && dr.headOfFinance.log) || []).map((x) => ({ t: x.t, text: x.text }))), workScreen(a)]; }
    if (a.id === "fixer") { const g = D.gh || {}; return [logScreen("BUG REPORTS", (g.issues || []).map((i) => ({ t: i.closed || i.at, text: `${i.state === "open" ? "OPEN" : "FIXED"} #${i.n} ${i.title}`, tone: i.state === "open" ? "down" : "up" }))), logScreen("FIXES PUSHED", (g.fixes || []).map((x) => ({ t: x.at, text: x.msg }))), workScreen(a)]; }
    if (a.b) {
      const b = a.b, eq = b.equity.map((p) => p.v), bench = b.equity.map((p) => p.b);
      return [{ title: "EQUITY", kind: "line", vals: eq, color: b.ret >= 0 ? UPC : DNC, foot: pct(b.ret, 1) },
        { title: "POSITIONS", kind: "bars", bars: b.positions.filter((x) => Number.isFinite(x.pnl)).slice(0, 8).map((x) => ({ k: x.sym, v: x.pnl })) },
        { title: "VS S&P 500", kind: "line", vals: bench.filter(Number.isFinite).length > 1 ? eq.map((v, i) => (Number.isFinite(bench[i]) && bench[i] > 0 ? v / bench[i] : NaN)) : [], color: OR, foot: b.benchRet != null ? "S&P " + pct(b.benchRet, 1) : "" }];
    }
    if (a.id === "spider") { const sp = D.spider || {};
      return [logScreen("LATEST FINDINGS", finds().map((d) => ({ t: d.u, text: `${(d.tickers || [])[0] ? d.tickers[0] + ": " : ""}${d.headline}`, tone: d.tone > 0 ? "up" : d.tone < 0 ? "down" : null }))),
        logScreen("READING NOW", sp.running ? [{ t: sp.running.started, now: true, text: sp.running.label, why: sp.running.note || sp.running.phase }] : (sp.queue || []).map((j) => ({ text: "Next: " + j.label }))), logScreen("JOBS DONE", jobLog(sp.recent))]; }
    if (a.id === "lab") { const L = D.bots.filter((x) => x.group === "lab");
      return [{ title: "EXPERIMENTS", kind: "big", text: String(L.length), sub: `${L.reduce((s, x) => s + (x.openCount || 0), 0)} OPEN` },
        { title: "RETURNS", kind: "bars", bars: L.filter((x) => Number.isFinite(x.ret)).map((x) => ({ k: x.name.split(" ")[0].slice(0, 6).toUpperCase(), v: x.ret })) },
        { title: "PAUSED", kind: "big", text: String(L.filter((x) => x.toughness && x.toughness.status === "fail").length), sub: "TOUGHNESS" }]; }
    if (a.id === "risk") { const dk = D.raw.desk, st = dk && dk.state, pol = dk && dk.policy;
      return [{ title: "MODE", kind: "big", text: dk ? String(dk.mode).toUpperCase() : "—", sub: "" },
        { title: "DAILY LOSS", kind: "gauge", v: st && pol && pol.hardDaily ? st.dailyLoss / pol.hardDaily : null, sub: st ? money(st.dailyLoss) : "" },
        { title: "DRAWDOWN", kind: "gauge", v: st && pol && pol.peakStop ? st.drawdown / pol.peakStop : null, sub: st ? money(st.drawdown) : "" }]; }
    if (a.id === "coach") { const k = D.coach, st = k && k.stress, ch = k ? k.charts.filter((c) => c.ok) : [];
      return [logScreen("FIXES IN PLACE", ((k && k.fixed) || []).map((x) => ({ text: x.fix }))),
        { title: "CHART READS", kind: "bars", bars: k ? [{ k: "BUY", v: ch.filter((c) => c.signal === "Buy").length }, { k: "SELL", v: -ch.filter((c) => c.signal === "Sell").length }] : [] },
        { title: "−20% TEST", kind: "big", text: st && st.ok ? money(st.totalHit) : "—", sub: "HYPOTHETICAL" }]; }
    return [];
  }
  function drawScreen(c, sc, W, H, on) {
    c.fillStyle = "#07090b"; c.fillRect(0, 0, W, H);
    c.strokeStyle = on ? "rgba(255,153,31,.55)" : "#2a2a2a"; c.lineWidth = 3; c.strokeRect(1.5, 1.5, W - 3, H - 3); c.lineWidth = 1;
    c.fillStyle = on ? OR : "#a8a8a8"; c.font = "600 11px monospace"; c.textAlign = "left"; c.fillText(clip(c, sc.title, W - 16), 8, 15);
    let drew = false;
    const tone = { up: UPC, down: DNC, or: OR };
    if (sc.kind === "table" && sc.rows && sc.rows.length) { drew = true; const n = sc.cols.length, cw = (W - 14) / n, rh = 12, fit = Math.floor((H - 40 - (sc.foot ? 10 : 0)) / rh); c.font = "9px monospace"; c.fillStyle = "#7a7a7a"; sc.cols.forEach((x, i) => c.fillText(x, 8 + i * cw, 28));
      sc.rows.slice(0, fit).forEach((r, k) => r.forEach((x, i) => { c.fillStyle = tone[x.tone] || (i ? "#c4c4c4" : "#f2f2f2"); c.fillText(clip(c, x.text, i === n - 1 ? W - 10 - i * cw : cw - 3), 8 + i * cw, 41 + k * rh); }));
      if (sc.foot) { c.fillStyle = "#6f6f6f"; c.fillText(sc.foot, 8, H - 6); } }
    else if (sc.kind === "log" && sc.lines && sc.lines.length) { drew = true; let y = 29; c.font = "9px monospace"; for (const l of sc.lines) { if (y > H - 8) break; const at = l.t ? tm(l.t).slice(0, 5) + " " : ""; c.fillStyle = "#7a7a7a"; c.fillText(at, 8, y); const x = 8 + c.measureText(at).width;
        c.fillStyle = l.now ? OR : tone[l.tone] || "#dcdcdc"; c.fillText(clip(c, l.text, W - x - 8), x, y); y += 11; if (l.why && y <= H - 8) { c.fillStyle = "#858585"; c.fillText(clip(c, l.why, W - 24), 16, y); y += 12; } } }
    else if (sc.kind === "chart" && sc.vals && sc.vals.length > 1) { drew = true; const lv = (sc.levels || []).filter((l) => Number.isFinite(l.v)), all = [...sc.vals, ...lv.map((l) => l.v)], mn = Math.min(...all), mx = Math.max(...all), Y = (v) => 24 + (H - 34) * (1 - (v - mn) / (mx - mn || 1)), last = sc.vals.at(-1); c.font = "9px monospace";
      const used = []; for (const l of lv) { const y = Y(l.v); c.strokeStyle = tone[l.tone] || "#7a6a50"; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(8, y); c.lineTo(W - 8, y); c.stroke(); c.setLineDash([]); let ty = y - 2; while (used.some((u) => Math.abs(u - ty) < 9) && ty < H - 6) ty += 9; used.push(ty); c.fillStyle = tone[l.tone] || "#b09a72"; c.fillText(`${l.label} ${l.v.toFixed(2)}`, 10, Math.max(26, ty)); }
      c.strokeStyle = last >= sc.vals[0] ? UPC : DNC; c.lineWidth = 1.6; c.beginPath(); sc.vals.forEach((v, i) => { const x = 8 + (i / (sc.vals.length - 1)) * (W - 16); i ? c.lineTo(x, Y(v)) : c.moveTo(x, Y(v)); }); c.stroke(); c.lineWidth = 1;
      c.fillStyle = "#f2f2f2"; c.font = "600 11px monospace"; c.textAlign = "right"; c.fillText(last.toFixed(2), W - 8, Math.max(34, Math.min(H - 4, Y(last) - 4))); c.textAlign = "left"; }
    else if (sc.kind === "line") { drew = lineIn(c, sc.vals || [], 8, 22, W - 16, H - 44, sc.color); if (sc.foot) { c.fillStyle = sc.color; c.font = "600 12px monospace"; c.textAlign = "right"; c.fillText(sc.foot, W - 8, H - 7); } }
    else if (sc.kind === "bars" && sc.bars && sc.bars.length) { drew = true; const n = sc.bars.length, mx = Math.max(...sc.bars.map((b) => Math.abs(b.v))) || 1, mid = 22 + (H - 40) / 2, bw = (W - 16) / n;
      c.strokeStyle = "#333"; c.beginPath(); c.moveTo(8, mid); c.lineTo(W - 8, mid); c.stroke();
      sc.bars.forEach((b, i) => { const hgt = (Math.abs(b.v) / mx) * (H - 44) / 2; c.fillStyle = b.v >= 0 ? UPC : DNC; c.fillRect(8 + i * bw + 2, b.v >= 0 ? mid - hgt : mid, bw - 4, Math.max(1, hgt));
        if (n <= 8) { c.fillStyle = "#8a8a8a"; c.font = "9px monospace"; c.textAlign = "center"; c.fillText(String(b.k).slice(0, 5), 8 + i * bw + bw / 2, H - 5); } }); }
    else if (sc.kind === "big") { drew = true; c.textAlign = "center"; c.fillStyle = "#f2f2f2"; c.font = `600 ${sc.text.length > 6 ? 22 : 34}px monospace`; c.fillText(sc.text, W / 2, H / 2 + 10); c.fillStyle = "#8a8a8a"; c.font = "10px monospace"; c.fillText(sc.sub || "", W / 2, H - 9); }
    else if (sc.kind === "gauge" && Number.isFinite(sc.v)) { drew = true; const f = Math.max(0, Math.min(1, sc.v)), cx = W / 2, cy = H - 18, r = Math.min(W / 2 - 12, H - 34);
      c.lineWidth = 8; c.strokeStyle = "#222"; c.beginPath(); c.arc(cx, cy, r, Math.PI, 0); c.stroke(); c.strokeStyle = f > 0.75 ? DNC : f > 0.4 ? OR : UPC; c.beginPath(); c.arc(cx, cy, r, Math.PI, Math.PI + f * Math.PI); c.stroke(); c.lineWidth = 1;
      c.fillStyle = "#d0d0d0"; c.font = "10px monospace"; c.textAlign = "center"; c.fillText(sc.sub || "", cx, cy + 2); }
    if (!drew) { c.fillStyle = "#4a4a4a"; c.font = "10px monospace"; c.textAlign = "center"; c.fillText("NOTHING RECORDED YET", W / 2, H / 2 + 6); }
    c.textAlign = "left";
  }
  function clip(c, text, max) { let s = String(text ?? ""); if (c.measureText(s).width <= max) return s; s = s.slice(0, Math.max(1, Math.ceil(s.length * max / c.measureText(s).width) + 1)); while (s.length > 1 && c.measureText(s + "…").width > max) s = s.slice(0, -1); return s.trimEnd() + "…"; }
  // The big wall: every bot's result on the left, and on the right what the bots just did, newest first. All from their records.
  const wallBots = () => D.bots.filter((x) => x.group !== "lab"), botName = (id) => (D.bots.find((x) => x.id === id) || { name: id }).name;
  function wallActions() {
    const now = Date.now(), S = D.raw.screens, out = C.mapEvents({ bots: D.bots, auto: D.raw.auto, swing: D.raw.swing }, now).map((e) => ({ t: e.t, who: botName(e.to), what: e.what, trade: e.trade }));
    for (const id of ["swing", "day", "quant"]) for (const l of (S && S.bots && S.bots[id] && S.bots[id].log) || []) if (l.t) out.push({ t: l.t, who: botName(id), what: l.text, now: l.now });
    return out.sort((a, b) => b.t - a.t);
  }
  function drawWall(c, W, H) {
    c.fillStyle = "#06080a"; c.fillRect(0, 0, W, H); c.strokeStyle = "rgba(255,153,31,.6)"; c.lineWidth = 4; c.strokeRect(2, 2, W - 4, H - 4); c.lineWidth = 1;
    const all = wallBots(), tot = all.reduce((s, x) => s + (x.value || 0), 0), st = all.reduce((s, x) => s + (x.start || 0), 0), ses = D.raw.screens && D.raw.screens.session;
    c.fillStyle = OR; c.font = "600 17px monospace"; c.fillText(`${ses ? (ses.open ? ses.name.toUpperCase() + " TRADING" : "PAUSED · " + String(ses.why).toUpperCase()) : "SESSION —"} · ${tm(Date.now())} ET`, 18, 28, W * 0.6);
    c.textAlign = "right"; c.fillStyle = "#e8e8e8"; c.fillText(all.length ? `${all.length} BOTS ${money(tot)} PAPER ${pct(st ? tot / st - 1 : null, 2)}` : "—", W - 18, 28, W * 0.36); c.textAlign = "left";
    const y0 = 52, cw = 235, rows = Math.max(1, Math.ceil(all.length / 2)), rh = Math.min(28, (H - y0 - 10) / rows);
    all.slice().sort((a, b) => (b.ret ?? -9) - (a.ret ?? -9)).forEach((b, i) => { const x = 18 + Math.floor(i / rows) * cw, y = y0 + (i % rows) * rh + 14; c.font = "13px monospace"; c.fillStyle = "#e2e2e2"; c.fillText(clip(c, b.name, cw - 84), x, y); c.textAlign = "right"; c.fillStyle = !(b.fills ?? b.trades.length) ? "#777" : b.ret >= 0 ? UPC : DNC; c.fillText((b.fills ?? b.trades.length) ? pct(b.ret, 2) : "no trades", x + cw - 18, y); c.textAlign = "left"; });
    const bx = 18 + 2 * cw + 10; c.strokeStyle = "#2a2016"; c.beginPath(); c.moveTo(bx - 10, y0 - 6); c.lineTo(bx - 10, H - 12); c.stroke();
    c.fillStyle = "#9a9a9a"; c.font = "600 12px monospace"; c.fillText("WHAT THE BOTS JUST DID", bx, y0 + 4);
    const acts = wallActions(), fit = Math.floor((H - y0 - 22) / 19); acts.slice(0, fit).forEach((e, i) => { const y = y0 + 24 + i * 19; c.font = "13px monospace"; c.fillStyle = "#7a7a7a"; c.fillText(tm(e.t).slice(0, 5), bx, y); c.fillStyle = OR; c.fillText(clip(c, e.who, 128), bx + 50, y); c.fillStyle = e.trade ? (/^(BUY|COVER)/.test(e.what) ? UPC : DNC) : "#dedede"; c.fillText(clip(c, e.what, W - bx - 200), bx + 185, y); });
    if (!acts.length) { c.fillStyle = "#6a6a6a"; c.font = "13px monospace"; c.fillText("Nothing in the last 24 hours", bx, y0 + 28); }
  }
  // right wall: orders waiting to fill, the risk desk's live limits, and the headlines the news trader just read
  function drawBoard(g) {
    g.fillStyle = "#07090b"; g.fillRect(0, 0, 1400, 190); g.strokeStyle = "#2a2016"; g.strokeRect(1, 1, 1398, 188);
    const col = (x, w2, title, lines) => { g.fillStyle = OR; g.font = "600 19px monospace"; g.fillText(title, x, 32); g.font = "17px monospace"; lines.slice(0, 5).forEach(([text, color], i) => { g.fillStyle = color || "#d8d8d8"; g.fillText(clip(g, text, w2 - 20), x, 62 + i * 27); }); };
    const orders = wallBots().flatMap((b) => b.plans.map((o, i) => ({ i, l: [`${b.name}: ${o.side} ${o.sym}`, null] }))).sort((x, y) => x.i - y.i).map((x) => x.l), dk = D.raw.desk, st = dk && dk.state, pol = dk && dk.policy, news = ((D.raw.screens && D.raw.screens.news && D.raw.screens.news.items) || []);
    col(20, 430, `ORDERS WAITING · ${orders.length}`, orders.length ? orders : [["None right now", "#8a8a8a"]]);
    col(470, 400, "RISK DESK", dk ? [[`${String(dk.mode).toUpperCase()}: ${dk.reason || ""}`, dk.mode === "armed" ? UPC : OR], ...(st && pol ? [[`Lost today ${money(st.dailyLoss)} of ${money(pol.hardDaily)}`], [`Below peak ${money(st.drawdown)} of ${money(pol.peakStop)}`]] : [])] : [["No answer yet", "#8a8a8a"]]);
    col(890, 500, "NEWS IT JUST READ", news.length ? news.map((n) => [`${n.sym ? n.sym + ": " : ""}${n.title}`, n.tone > 0 ? UPC : n.tone < 0 ? DNC : null]) : [["No headlines yet", "#8a8a8a"]]);
  }
  function hud() {
    const el = $("roomHud"); if (!el) return; const main = wallBots(), tot = main.reduce((s, x) => s + (x.value || 0), 0), st = main.reduce((s, x) => s + (x.start || 0), 0);
    const open = main.reduce((s, x) => s + x.positions.length, 0), today = Date.now() - 864e5, fills = main.reduce((s, x) => s + x.trades.filter((t) => t.t > today).length, 0);
    const q = D.raw.quant && D.raw.quant.latest, dk = D.raw.desk, k = D.coach;
    const cell = (l, v, c = "") => `<div><small>${l}</small><b class="${c}">${v}</b></div>`;
    const html = cell("PAPER EQUITY", main.length ? money(tot) : "—") + cell("SINCE START", main.length && st ? pct(tot / st - 1, 2) : "—", cls(tot - st)) + cell("OPEN POSITIONS", String(open)) + cell("FILLS · 24H", String(fills))
      + cell("REGIME", q ? h(String(q.regime).toUpperCase()) : "—") + cell("RISK DESK", dk ? h(String(dk.mode).toUpperCase()) : "—", dk && dk.mode !== "armed" ? "or" : "") + cell("COACH FIXES", k ? String((k.fixed || []).length) : "—", k && (k.fixed || []).length ? "or" : "")
      + cell("ANALYST", D.spider?.running || D.raw.work?.desks?.spider?.state === "running" ? "WORKING" : D.raw.work?.enabled ? "SCHEDULED" : "—", D.spider?.running ? "or" : "");
    if (el.innerHTML !== html) el.innerHTML = html;
  }
  function drawRoom() {
    if (D.view !== "inside") return; const k = setup($("room")); if (!k) return; const { c, w, hh } = k, t = performance.now() / 1000, p = (x, y, z) => P(x, y, z, w, hh);
    if (!drawRoom.hudAt || t - drawRoom.hudAt > 1) { drawRoom.hudAt = t; hud(); }
    const bg = c.createRadialGradient(w / 2, hh * 0.45, 40, w / 2, hh / 2, w * 0.75); bg.addColorStop(0, "#15110b"); bg.addColorStop(1, "#030303"); c.fillStyle = bg; c.fillRect(0, 0, w, hh);
    const quad = (pts, fill, stroke) => { c.beginPath(); pts.forEach((q, i) => (i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]))); c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.stroke(); } };
    // floor: polished dark tiles, a fine grid and the orange rim
    const F6 = FLOOR; quad([p(-F6, 0, -F6), p(F6, 0, -F6), p(F6, 0, F6), p(-F6, 0, F6)], "#0a0907");
    c.strokeStyle = "rgba(255,153,31,.06)"; for (let i = -F6; i <= F6; i += 0.8) { let a = p(i, 0, -F6), b = p(i, 0, F6); c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); a = p(-F6, 0, i); b = p(F6, 0, i); c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); }
    c.strokeStyle = "rgba(255,153,31,.5)"; c.lineWidth = 2; c.beginPath(); [[-F6, -F6], [F6, -F6], [F6, F6], [-F6, F6], [-F6, -F6]].forEach(([x, z], i) => { const q = p(x, 0, z); i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]); }); c.stroke(); c.lineWidth = 1;
    // back walls: a video wall (left) and an LED ticker ribbon (right)
    const back = p(-F6, 0, -F6)[2] < p(F6, 0, F6)[2];
    if (back) {
      quad([p(-F6, 0, -F6), p(-F6, 0, F6), p(-F6, 2.9, F6), p(-F6, 2.9, -F6)], "#0b0a09", "#2a2016");
      quad([p(-F6, 0, -F6), p(F6, 0, -F6), p(F6, 2.9, -F6), p(-F6, 2.9, -F6)], "#0d0b09", "#2a2016");
      onPlane(c, p(-F6, 2.7, 5.4), p(-F6, 2.7, -5.4), p(-F6, 0.35, 5.4), 1100, 300, (g) => drawWall(g, 1100, 300));
      // ticker ribbon: every holding with its P&L, scrolling
      const items = []; for (const b of wallBots()) for (const q of b.positions) if (Number.isFinite(q.pnl)) items.push(q);
      onPlane(c, p(-5.6, 2.75, -F6), p(5.6, 2.75, -F6), p(-5.6, 2.35, -F6), 1400, 56, (g) => {
        g.fillStyle = "#050505"; g.fillRect(0, 0, 1400, 56); g.strokeStyle = "rgba(255,153,31,.5)"; g.strokeRect(1, 1, 1398, 54); g.font = "600 26px monospace";
        if (!items.length) { g.fillStyle = "#4a4a4a"; g.fillText("NO OPEN POSITIONS", 20, 38); return; }
        const segs = items.map((q) => { const basis = Number.isFinite(q.value) ? q.value - q.pnl : null, pc = basis > 0 ? (q.pnl / basis) * 100 : null;
          const money2 = "$" + Math.abs(q.pnl).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          return [q.sym + " ", (q.pnl >= 0 ? "▲ +" : "▼ −") + money2 + (pc != null ? ` (${pc >= 0 ? "+" : "−"}${Math.abs(pc).toFixed(2)}%)` : "") + "    ", q.pnl >= 0 ? UPC : DNC]; });
        const width = segs.reduce((s, x) => s + g.measureText(x[0] + x[1]).width, 0); let x = 20 - ((t * 60) % Math.max(width, 1));
        g.save(); g.beginPath(); g.rect(4, 2, 1392, 52); g.clip();
        while (x < 1400) { for (const [a2, b2, col] of segs) { g.fillStyle = "#f2f2f2"; g.fillText(a2, x, 38); x += g.measureText(a2).width; g.fillStyle = col; g.fillText(b2, x, 38); x += g.measureText(b2).width; } if (width <= 0) break; }
        g.restore();
      });
      onPlane(c, p(-5.6, 2.2, -F6), p(5.6, 2.2, -F6), p(-5.6, 1.15, -F6), 1400, 190, drawBoard);
    }
    const A = agents(), labels = []; room.hits = [];
    if (back) for (const [id, ...pts] of [["wall-left", p(-F6, 2.7, 5.4), p(-F6, 0.35, -5.4)], ["wall-right", p(-5.6, 2.75, -F6), p(5.6, 1.15, -F6)]]) room.hits.push({ id, x0: Math.min(...pts.map((q) => q[0])), x1: Math.max(...pts.map((q) => q[0])), y0: Math.min(...pts.map((q) => q[1])), y1: Math.max(...pts.map((q) => q[1])) });
    // spotlights under each desk, tinted by that bot's result
    for (const a of A) { const q = p(a.x, 0, a.z + 0.3), r = Math.min(w / ROOM_W, hh / ROOM_H) * 2.4, tone = a.b ? (a.b.ret >= 0 ? "61,220,132" : "255,95,95") : "255,153,31";
      const gr = c.createRadialGradient(q[0], q[1], 2, q[0], q[1], r); gr.addColorStop(0, `rgba(${tone},.16)`); gr.addColorStop(1, "rgba(0,0,0,0)"); c.fillStyle = gr; c.beginPath(); c.ellipse(q[0], q[1], r, r * 0.5, 0, 0, Math.PI * 2); c.fill(); }
    // who informs whom: a faint line per real link, with lights only when something passed in the last 10 minutes
    const seat = Object.fromEntries(A.map((a) => [a.id, a])), ev = drawRoom.ev = drawRoom.evAt && t - drawRoom.evAt < 5 ? drawRoom.ev : (drawRoom.evAt = t, C.mapEvents({ bots: D.bots, auto: D.raw.auto, swing: D.raw.swing }, Date.now(), 10 * 60e3));
    ROOM_LINKS.forEach(([from, to, via], n) => { const a = seat[from], b = seat[to]; if (!a || !b) return; const live = via && ev.some((e) => e.from === via && e.to === to), p1 = p(a.x, 0.05, a.z), p2 = p(b.x, 0.05, b.z);
      c.setLineDash([3, 6]); c.strokeStyle = live ? "rgba(255,153,31,.55)" : "rgba(255,153,31,.16)"; c.beginPath(); c.moveTo(p1[0], p1[1]); c.lineTo(p2[0], p2[1]); c.stroke(); c.setLineDash([]);
      if (live) for (let k2 = 0; k2 < 2; k2++) { const f = (t * 0.35 + n * 0.17 + k2 * 0.5) % 1, X = p1[0] + (p2[0] - p1[0]) * f, Y = p1[1] + (p2[1] - p1[1]) * f; c.fillStyle = OR; c.beginPath(); c.arc(X, Y, 2.4, 0, Math.PI * 2); c.fill(); } });
    A.slice().sort((a, b) => p(a.x, 0, a.z)[2] - p(b.x, 0, b.z)[2]).forEach((a) => {
      const dx = 1.3, dz = 0.65, top = 0.75, on = a.busy, sc = screens(a);
      if (a.cube) { const px = dx + 0.12, b0 = a.z - dz - 0.55, f0 = a.z + dz + 0.25, ph = 1.05, wall = "rgba(34,30,26,.78)", edge = "rgba(255,153,31,.22)";
        quad([p(a.x - px, 0, b0), p(a.x + px, 0, b0), p(a.x + px, ph, b0), p(a.x - px, ph, b0)], wall, edge);
        for (const sx of [-px, px]) quad([p(a.x + sx, 0, b0), p(a.x + sx, 0, f0), p(a.x + sx, ph * 0.85, f0), p(a.x + sx, ph, b0)], wall, edge); }
      // desk: body, side, glass top with an orange edge light
      quad([p(a.x - dx, 0, a.z + dz), p(a.x + dx, 0, a.z + dz), p(a.x + dx, top, a.z + dz), p(a.x - dx, top, a.z + dz)], "#101010", "#2a2a2a");
      quad([p(a.x + dx, 0, a.z - dz), p(a.x + dx, 0, a.z + dz), p(a.x + dx, top, a.z + dz), p(a.x + dx, top, a.z - dz)], "#0b0b0b", "#222");
      const topPts = [[-dx, -dz], [dx, -dz], [dx, dz], [-dx, dz]].map(([x, z]) => p(a.x + x, top, a.z + z)); quad(topPts, "#181818", on ? OR : "#3a3a3a");
      // name plate on the desk front: name and result
      onPlane(c, p(a.x - dx + 0.12, top - 0.08, a.z + dz), p(a.x + dx - 0.12, top - 0.08, a.z + dz), p(a.x - dx + 0.12, top - 0.42, a.z + dz), 260, 40, (g) => {
        g.fillStyle = "#050505"; g.fillRect(0, 0, 260, 40); g.strokeStyle = on ? "rgba(255,153,31,.6)" : "#2a2a2a"; g.strokeRect(0.5, 0.5, 259, 39);
        g.font = "600 15px monospace"; g.fillStyle = on ? OR : "#bdbdbd"; g.fillText(a.name, 8, 26, a.b ? 172 : 244);
        if (a.b) { g.textAlign = "right"; g.fillStyle = a.b.ret >= 0 ? UPC : DNC; g.fillText(pct(a.b.ret, 1), 252, 26); g.textAlign = "left"; } });
      // keyboard
      quad([p(a.x - 0.45, top + 0.01, a.z + 0.05), p(a.x + 0.45, top + 0.01, a.z + 0.05), p(a.x + 0.45, top + 0.01, a.z + 0.35), p(a.x - 0.45, top + 0.01, a.z + 0.35)], "#222", "#333");
      // three monitors on stands, slightly angled, each showing real data
      [-0.86, 0, 0.86].forEach((m, i) => {
        const mw = 0.4, y0 = top + 0.18, y1 = top + 1.0, ang = m * 0.18, z = a.z - dz + 0.12 + Math.abs(m) * 0.12;
        const L = [a.x + m - mw, z + ang * mw], R = [a.x + m + mw, z - ang * mw];
        quad([p(a.x + m - 0.04, top, a.z - dz + 0.25), p(a.x + m + 0.04, top, a.z - dz + 0.25), p(a.x + m + 0.04, y0, z), p(a.x + m - 0.04, y0, z)], "#1a1a1a");
        quad([p(L[0], y0 - 0.02, L[1] - 0.02), p(R[0], y0 - 0.02, R[1] - 0.02), p(R[0], y1 + 0.02, R[1] - 0.02), p(L[0], y1 + 0.02, L[1] - 0.02)], "#111", on ? "rgba(255,153,31,.4)" : "#2c2c2c");
        if (sc[i]) onPlane(c, p(L[0], y1, L[1]), p(R[0], y1, R[1]), p(L[0], y0, L[1]), 200, 150, (g) => drawScreen(g, sc[i], 200, 150, on));
      });
      // the agent in a chair, facing the screens
      const bob = a.busy ? Math.sin(t * 3 + a.x) * 0.04 : 0, sx = a.x, sz = a.z + dz + 0.6, r = Math.min(w / ROOM_W, hh / ROOM_H) * 0.26;
      quad([p(sx - 0.35, 0.55, sz + 0.3), p(sx + 0.35, 0.55, sz + 0.3), p(sx + 0.35, 1.45, sz + 0.38), p(sx - 0.35, 1.45, sz + 0.38)], "#151515", "#2a2a2a"); // chair back
      const head = p(sx, 1.3 + bob, sz), body = p(sx, 0.85 + bob, sz);
      c.fillStyle = "#2b2b2b"; c.beginPath(); c.ellipse(body[0], body[1], r * 1.15, r * 1.3, 0, 0, Math.PI * 2); c.fill(); // jacket
      c.fillStyle = "#d9d9d9"; c.beginPath(); c.moveTo(body[0] - r * 0.25, body[1] - r * 1.1); c.lineTo(body[0] + r * 0.25, body[1] - r * 1.1); c.lineTo(body[0], body[1] - r * 0.2); c.closePath(); c.fill(); // shirt
      c.fillStyle = on ? OR : "#666"; c.fillRect(body[0] - r * 0.08, body[1] - r * 0.95, r * 0.16, r * 0.9); // tie
      c.fillStyle = "#e8e8e8"; c.beginPath(); c.arc(head[0], head[1], r, 0, Math.PI * 2); c.fill();
      c.strokeStyle = on ? OR : "#7a7a7a"; c.lineWidth = 3; c.beginPath(); c.arc(head[0], head[1], r * 1.1, Math.PI * 1.05, Math.PI * 1.95); c.stroke(); c.lineWidth = 1; // headset
      c.fillStyle = on ? OR : "#7a7a7a"; c.beginPath(); c.arc(head[0] - r * 1.05, head[1], r * 0.22, 0, Math.PI * 2); c.fill();
      if (a.busy) { c.strokeStyle = "rgba(255,153,31,.45)"; c.beginPath(); c.arc(head[0], head[1], r * (1.6 + (t % 1)), 0, Math.PI * 2); c.stroke(); }
      const lp = [head[0], head[1] - r * 2.6];
      labels.push({ agent: a, at: lp });
      const xs = [...topPts.map((q) => q[0]), head[0]], ys = [...topPts.map((q) => q[1]), head[1] + r * 2, lp[1] - 12];
      room.hits.push({ id: a.id, x0: Math.min(...xs) - 12, x1: Math.max(...xs) + 12, y0: Math.min(...ys) - 60, y1: Math.max(...ys) });
    });
    // Labels go on top of everything, nearest desk first, and move up rather than cover each other. Each keeps to its own
    // desk's width; what a desk is doing is on its page (click it) and in the bot map.
    c.textAlign = "center"; const cell = Math.min(w / ROOM_W, hh / ROOM_H) * 4.7 * 1.55, big = cell > 120, fit = (text, max) => { if (c.measureText(text).width <= max) return text; let s = text; while (s.length > 1 && c.measureText(s + "…").width > max) s = s.slice(0, -1); return s.trimEnd() + "…"; };
    const boxes = labels.slice().reverse().map(({ agent: a, at: [x, y] }) => { c.font = `600 ${big ? 11 : 9}px monospace`; const name = fit(a.name, Math.max(cell, 60)), nw = c.measureText(name).width; c.font = "11px sans-serif"; const line = big ? fit(a.headline, cell) : "", bw = Math.max(nw, line ? c.measureText(line).width : 0) + 10;
      return { a, name, line, w: bw, h: line ? 30 : 14, x: Math.max(bw / 2 + 4, Math.min(w - bw / 2 - 4, x)), y: y - 12 }; });
    C.spread(boxes).forEach((top, i) => { const b = boxes[i], y = Math.max(2, top); c.fillStyle = "rgba(6,6,6,.78)"; c.fillRect(b.x - b.w / 2, y, b.w, b.h);
      c.font = `600 ${big ? 11 : 9}px monospace`; c.fillStyle = b.a.busy ? OR : b.a.status === "check failed" ? DN : "#d6d6d6"; c.fillText(b.name, b.x, y + 11);
      if (b.line) { c.font = "11px sans-serif"; c.fillStyle = "#a8a8a8"; c.fillText(b.line, b.x, y + 25); } });
    c.textAlign = "left";
    // enlarge what the mouse is on, inside the part of the room that is on screen
    const box = rc.getBoundingClientRect(), headH = 44, vTop = Math.max(0, headH - box.top), vBot = Math.min(hh, window.innerHeight - box.top), put = (h2, low) => (low ? vTop + 8 : Math.max(vTop + 8, vBot - h2 - 8));
    if (!room.drag?.moved && /^wall/.test(room.over || "")) { const left = room.over === "wall-left", W0 = left ? 1100 : 1400, H0 = left ? 300 : 190, k2 = Math.min((w - 24) / W0, 1.2), y1 = put(H0 * k2, false); c.save(); c.translate((w - W0 * k2) / 2, y1); c.scale(k2, k2); (left ? (g) => drawWall(g, W0, H0) : drawBoard)(c); c.restore(); c.strokeStyle = OR; c.strokeRect((w - W0 * k2) / 2, y1, W0 * k2, H0 * k2); }
    const over = !room.drag?.moved && A.find((a) => a.id === room.over); if (over) { const sc = screens(over).filter(Boolean), sw = Math.min(330, (w - 40) / sc.length - 8), sh = sw * 0.75, bw = sc.length * (sw + 8) + 12, seatY = p(over.x, 0, over.z)[1], x0 = (w - bw) / 2, y1 = put(sh + 36, seatY > (vTop + vBot) / 2);
      c.fillStyle = "rgba(8,8,8,.96)"; c.fillRect(x0, y1, bw, sh + 36); c.strokeStyle = OR; c.strokeRect(x0, y1, bw, sh + 36); c.fillStyle = OR; c.font = "600 12px monospace"; c.fillText(clip(c, `${over.name} · ${over.headline}`, bw - 20), x0 + 10, y1 + 18);
      sc.forEach((x, i) => { c.save(); c.translate(x0 + 10 + i * (sw + 8), y1 + 27); c.scale(sw / 260, sh / 195); drawScreen(c, x, 260, 195, over.busy); c.restore(); }); }
  }
  const rc = $("room"), hitAt = (e) => { const r = rc.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return room.hits.slice().reverse().find((k) => x >= k.x0 && x <= k.x1 && y >= k.y0 && y <= k.y1); };
  rc.addEventListener("mousemove", (e) => { const k = hitAt(e); room.over = k ? k.id : null; }); rc.addEventListener("mouseleave", () => { room.over = null; });
  rc.addEventListener("mousedown", (e) => { room.drag = { x: e.clientX, rot: D.rot, moved: false }; });
  window.addEventListener("mousemove", (e) => { if (!room.drag) return; const dx = e.clientX - room.drag.x; if (Math.abs(dx) > 3) room.drag.moved = true; D.rot = room.drag.rot + dx / 240; });
  window.addEventListener("mouseup", (e) => {
    const d = room.drag; room.drag = null; if (!d || d.moved || e.target !== rc) return;
    const hit = hitAt(e);
    if (hit && !/^(open\d|wall)/.test(hit.id)) { D.botId = hit.id; D.tab = "overview"; show("bot"); }
  });
  function agentCard() {
    const el = $("agent"), a = agents().find((x) => x.id === D.agent && !x.open); if (!a) { el.hidden = true; return; } el.hidden = false;
    el.innerHTML = `<span class="state ${a.busy ? "" : "idle"}">${h(a.status.toUpperCase())}</span><h4>${h(a.name)}</h4><div class="role">${h(a.role)}</div>
      <small>NOW</small><p class="now">${h(a.headline)}</p><small>WHY</small><p>${h(a.why || "—")}</p><small>FOUND</small><p>${h(a.found || "—")}</p><small>NEXT STEP</small><p>${h(a.next || "—")}</p>
      <small>ON ITS SCREEN</small><canvas id="agentPic"></canvas><button class="back" id="agentBack">Back to the room · Esc</button>`;
    $("agentBack").onclick = () => { D.agent = null; agentCard(); };
    if (a.b && a.b.equity.length > 1) line($("agentPic"), [{ values: a.b.equity.map((q) => q.v), color: OR, fill: "rgba(255,153,31,.2)" }], { fmt: (v) => "$" + (v / 1000).toFixed(0) + "k" });
    else { const k = setup($("agentPic")); if (k) { k.c.font = "11px monospace"; k.c.fillStyle = "#8a8a8a"; (a.jobs || []).slice(0, 6).forEach((j, i) => k.c.fillText(`${tm(j.started)} ${String(j.label).slice(0, 40)}`, 10, 18 + i * 17)); if (!(a.jobs || []).length) k.c.fillText("Nothing on screen yet", 10, 20); } }
  }

  // ---------------------------------------------------------------- BOT MAP: what feeds each bot, what just passed, and how alike they are
  const M = { pick: null, seen: null, hist: null, histKey: "", histAt: 0 };
  const FEEDS_L = [["prices", "Live prices", "Yahoo's stream, Robinhood overnight"], ["headlines", "Headlines", "company news feeds, every 20 seconds"], ["scan", "S&P 500 scan", "every stock ranked, every 30 minutes"], ["research", "Analyst", "filings, earnings, macro"]];
  const FEEDS_R = [["risk", "Risk desk", "shared loss limits"], ["coach", "Coach", "fixes bad habits"], ["review", "Nightly review", "8 to 9 PM, while trading pauses"]];
  const DESK_N = { day: "Day desk", swing: "Swing desk", quant: "Quant desk", news: "News", portfolio: "Portfolios" }, deskOf = (b) => b.desk || b.id;
  const mapBots = () => { const o = Object.keys(DESK_N); return D.bots.filter((b) => b.group !== "lab").sort((a, b) => o.indexOf(deskOf(a)) - o.indexOf(deskOf(b))); };
  async function loadHist(bots) { // past daily returns of what the bots hold, for the estimate until their own records are long enough
    const syms = [...new Set(bots.flatMap((b) => b.positions.map((p) => p.sym)))].filter(Boolean).sort().slice(0, 150), key = syms.join(); if (!syms.length || (key === M.histKey && Date.now() - M.histAt < 30 * 60e3)) return; M.histKey = key; M.histAt = Date.now();
    try { M.hist = await get("/api/auto-bots/returns?symbols=" + encodeURIComponent(key)); if (D.view === "map") mapView(); } catch { M.histAt = Date.now() - 29 * 60e3; }
  }
  function mapView() {
    const el = $("map"), bots = mapBots(); if (!bots.length) { el.innerHTML = '<div class="empty" role="status">Loading the bots…</div>'; return; }
    loadHist(bots); const ev = C.mapEvents({ bots, auto: D.raw.auto, swing: D.raw.swing }), links = C.linksFor(bots), cor = C.correlations(bots, M.hist), name = Object.fromEntries([...FEEDS_L, ...FEEDS_R, ...bots.map((b) => [b.id, b.name])]);
    if (M.pick && !name[M.pick]) M.pick = null;
    const near = new Set(links.filter((l) => l.from === M.pick || l.to === M.pick).flatMap((l) => [l.from, l.to])), dim = (id) => (M.pick && id !== M.pick && !near.has(id) ? " off" : ""), press = (id) => `data-n="${h(id)}" aria-pressed="${M.pick === id}"`;
    const feed = ([id, n, sub]) => { const last = ev.find((e) => e.from === id && !e.trade); return `<button type="button" class="mn${dim(id)}" ${press(id)}><b>${h(n)}</b><small>${h(sub)}</small>${last ? `<small class="or">last passed on ${h(when(last.t))}</small>` : ""}</button>`; };
    const bot = (b) => { const on = (b.fills ?? b.trades.length) > 0; return `<button type="button" class="mb${dim(b.id)}" ${press(b.id)}><b>${h(b.name)}</b><span class="${on ? cls(b.ret) : "dim"}">${on ? pct(b.ret) : "no trades"}</span><small>${b.positions.length ? `${b.positions.length} open: ${h(b.positions.slice(0, 3).map((p) => p.sym).join(", "))}${b.positions.length > 3 ? "…" : ""}` : "in cash"}</small></button>`; };
    const i = bots.findIndex((b) => b.id === M.pick), alike = i < 0 ? [] : bots.map((b, j) => ({ b, c: cor[i][j] })).filter((x, j) => j !== i && x.c.r != null).sort((a, b) => b.c.r - a.c.r);
    const say = (r) => (r >= 0.8 ? "move almost as one" : r >= 0.5 ? "usually move together" : r > 0.2 ? "loosely together" : r >= -0.2 ? "unrelated" : "tend to move opposite"), num = (r) => (r < 0 ? "−" : "") + Math.abs(r).toFixed(2);
    const side = i >= 0 ? `<h3>${h(bots[i].name)}</h3><p>${h(bots[i].status)}</p><h4>What reaches it</h4>${links.filter((l) => l.to === M.pick).map((l) => `<div class="row"><span>${h(name[l.from])}</span><span class="muted">${h(l.what)}</span></div>`).join("")}<h4>Most and least alike</h4>${alike.length ? [...new Set([...alike.slice(0, 3), ...alike.slice(-2)])].map((x) => `<div class="row"><span>${h(x.b.name)}<small class="dim"> ${say(x.c.r)}${x.c.by === "holdings" ? ", estimated" : ""}</small></span><span class="mono">${num(x.c.r)}</span></div>`).join("") : '<div class="note">Nothing to compare yet: it is in cash, or its history is too short.</div>'}<button type="button" class="btn" id="mapOpen">Open its trades</button>`
      : `<h3>${M.pick ? h(name[M.pick]) : "Just passed between them"}</h3>`;
    const list = ev.filter((e) => !M.pick || e.from === M.pick || e.to === M.pick).slice(0, i >= 0 ? 8 : 18);
    const short = (b) => b.name.replace(/ (Trader|trader|bot|Bot)$/, "").replace(/ Portfolio$/, "").split(" ").map((x, k, a) => (a.length > 1 && k ? x.slice(0, 4) : x.slice(0, 7))).slice(0, 2).join(" ");
    const shade = (r) => (r == null ? "transparent" : r >= 0 ? `rgba(255,153,31,${(r * 0.75).toFixed(2)})` : `rgba(230,230,230,${(-r * 0.6).toFixed(2)})`);
    const est = cor.some((row) => row.some((x) => x.by === "holdings"));
    const html = `<div class="mapg"><div class="mapw" id="mapw"><svg id="mapsvg" aria-hidden="true"></svg><div class="mc">${FEEDS_L.map(feed).join("")}</div><div class="mm">${Object.entries(DESK_N).map(([d, n]) => { const list2 = bots.filter((b) => deskOf(b) === d); return list2.length ? `<div class="mg"><h4>${n}</h4>${list2.map(bot).join("")}</div>` : ""; }).join("")}</div><div class="mc">${FEEDS_R.map(feed).join("")}</div></div>
      <div class="card maps"><div class="cb">${side}${i >= 0 ? "<h4>Its last events</h4>" : ""}${list.length ? list.map((e) => `<div class="me"><time>${h(when(e.t))}</time><span>${e.trade ? "" : `${h(name[e.from])} → `}<b>${h(name[e.to] || e.to)}</b> ${h(e.what)}</span></div>`).join("") : '<div class="note">Nothing in the last 24 hours.</div>'}</div></div></div>
      <div class="card" style="margin-top:12px"><div class="ch">How alike the bots are <em>· 1 moves together, 0 unrelated, −1 opposite</em></div><div class="cb"><div class="corw"><table class="cor"><thead><tr><th></th>${bots.map((b) => `<th scope="col" title="${h(b.name)}">${h(short(b))}</th>`).join("")}</tr></thead><tbody>${bots.map((b, r) => `<tr><th scope="row">${h(b.name)}</th>${bots.map((b2, k) => { const x = cor[r][k]; return x.by === "self" ? '<td class="dim">·</td>' : `<td style="background:${shade(x.r)}" class="${x.by === "holdings" ? "est" : ""}" title="${h(b.name)} and ${h(b2.name)}: ${x.r == null ? h(x.why) : `${num(x.r)}, ${say(x.r)} (${x.by === "returns" ? `${x.n} days of real results` : "estimated from today's holdings"})`}">${x.r == null ? "—" : num(x.r)}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>
      <div class="note">${est ? "Italic numbers are estimates: what each bot holds today, run over the last three months of daily prices. A pair switches to its real daily results once both have 10 days in common. " : ""}Two bots that move together lose together, so a high number means less protection than it looks. A dash means one of them is in cash or lacks history.</div></div></div>`;
    if (el._html !== html) { const f = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.n : null, sx = el.querySelector(".corw")?.scrollLeft || 0; el.innerHTML = html; el._html = html;
      el.querySelectorAll("[data-n]").forEach((n) => { n.onclick = () => { M.pick = M.pick === n.dataset.n ? null : n.dataset.n; mapView(); }; if (n.dataset.n === f) n.focus({ preventScroll: true }); });
      el.querySelector(".corw").scrollLeft = sx; const o = $("mapOpen"); if (o) o.onclick = () => { D.sel = M.pick; D.tab = "overview"; show("strategies"); }; }
    wires(links, ev);
  }
  function wires(links, ev) {
    const box = $("mapw"), svg = $("mapsvg"); if (!box || getComputedStyle(svg).display === "none") return; const o = box.getBoundingClientRect(), at = Object.fromEntries([...box.querySelectorAll("[data-n]")].map((n) => [n.dataset.n, n.getBoundingClientRect()]));
    svg.setAttribute("viewBox", `0 0 ${o.width} ${o.height}`); const now = Date.now(), key = (e) => e.t + e.from + e.to + e.what, isNew = M.seen ? ev.filter((e) => !M.seen.has(key(e))) : []; M.seen = new Set(ev.map(key));
    const path = (l) => { const a = at[l.from], b = at[l.to]; if (!a || !b) return ""; const right = a.left > b.left, x1 = (right ? a.left : a.right) - o.left, x2 = (right ? b.right : b.left) - o.left, y1 = a.top + a.height / 2 - o.top, y2 = b.top + b.height / 2 - o.top, mx = (x1 + x2) / 2; return `M${x1.toFixed(1)} ${y1.toFixed(1)}C${mx.toFixed(1)} ${y1.toFixed(1)} ${mx.toFixed(1)} ${y2.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`; };
    const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    svg.innerHTML = links.map((l) => { const d = path(l); if (!d) return ""; const hot = ev.some((e) => e.from === l.from && e.to === l.to && now - e.t < 3600e3), on = M.pick && (l.from === M.pick || l.to === M.pick), fresh = !still && isNew.some((e) => e.from === l.from && e.to === l.to);
      return `<path d="${d}" class="${on ? "on" : M.pick ? "off" : hot ? "hot" : ""}"/>${fresh ? `<circle r="4"><animateMotion dur="1.4s" repeatCount="3" fill="remove" begin="indefinite" path="${d}"/></circle>` : ""}`; }).join("");
    svg.querySelectorAll("animateMotion").forEach((a) => { try { a.beginElement(); a.onendEvent = null; setTimeout(() => a.parentNode && a.parentNode.remove(), 4300); } catch {} });
  }

  // ---------------------------------------------------------------- PAPER, DECISIONS, COSTS, MACHINES
  function paper() {
    const rows = D.bots.flatMap((b) => b.positions.map((q) => ({ ...q, bot: b.name })));
    $("paper").innerHTML = `<div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:12px">${D.bots.filter((b) => b.group === "main").map((b) => `<div class="card"><div class="cb"><div class="dim mono" style="font-size:10px;letter-spacing:.14em">${h(b.name.toUpperCase())} · PAPER</div><div class="mono" style="font-size:24px;margin:4px 0">${money(b.value)}</div><div class="${cls(b.ret)} mono">${pct(b.ret)}${b.benchRet != null ? ` <span class="dim">vs S&amp;P ${pct(b.benchRet)}</span>` : ""}</div></div></div>`).join("")}</div>
      ${rows.length ? `<table><tr><th>BOT</th><th>STOCK</th><th>VALUE</th><th>P&amp;L</th><th>WEIGHT</th></tr>${rows.map((q) => `<tr><td>${h(q.bot)}</td><td>${h(q.sym)}</td><td>${money(q.value)}</td><td class="${cls(q.pnl)}">${money(q.pnl)}</td><td>${q.weight != null ? (q.weight * 100).toFixed(1) + "%" : ""}</td></tr>`).join("")}</table>` : '<div class="empty">No open positions.</div>'}
      <div class="note">Live trading: none. Every account here is paper money; fills use real quotes with modeled costs.</div>`;
  }
  function declog() {
    const items = [...gates().map((g) => ({ t: null, kind: g.status === "fail" ? "PAUSED" : g.status === "pass" ? "PASSED" : "WAITING", cls: g.status === "fail" ? "bad" : g.status === "pass" ? "ok" : "warn", text: `${g.name}: ${g.label}`, sub: g.gate || g.detail || "" })),
      ...checks().map((c) => ({ t: c.t, kind: c.verdict === "veto" ? "VETO" : "CAUTION", cls: c.verdict === "veto" ? "bad" : "warn", text: `${c.sym} (#${c.rank}) · ${c.note}`, sub: (c.evidence || []).map((e) => e.headline + (e.source ? ` (${e.source})` : "")).join(" · ") }))];
    const q = D.raw.quant && D.raw.quant.latest; if (q && q.regimeNote) items.unshift({ t: q.t, kind: "REGIME", cls: "warn", text: `Quant trader: ${q.regimeNote}`, sub: q.spiderStress ? `Analyst: ${q.spiderStress}` : "" });
    const sw = D.raw.swing && D.raw.swing.lastScan; if (sw && (sw.stress || sw.caution)) items.unshift({ t: sw.t, kind: sw.stress ? "DEFENSE" : "CAUTION", cls: sw.stress ? "bad" : "warn", text: `Swing bot: ${sw.stress || sw.caution}`, sub: sw.stress ? "High-risk holdings trimmed first; no new high-risk buys today." : "New high-risk buys paused." });
    $("declog").innerHTML = items.length ? items.map((x) => `<div class="row"><span><span class="tag ${x.cls}">${x.kind}</span>${h(x.text)}${x.sub ? `<div class="note" style="margin:3px 0 0">${h(x.sub)}</div>` : ""}</span><span class="dim mono" style="white-space:nowrap">${x.t ? h(when(x.t)) : ""}</span></div>`).join("") + '<div class="note">All of these are made by fixed rules on their own. Nothing waits for your approval.</div>' : '<div class="empty">No decisions yet.</div>';
  }
  function costs() {
    const sum = (j) => ((j && j.trades) || []).reduce((a, t) => a + (Number.isFinite(t.cost) ? t.cost : 0), 0);
    const rows = [["Swing bot", sum(D.raw.swing)], ["Day trader", sum(D.raw.day)], ["Quant trader", sum(D.raw.quant)], ...D.bots.filter((b) => b.group === "desk").map((b) => [b.name, b.costs]), ...((D.raw.lab && D.raw.lab.experiments) || []).map((e) => [e.label, e.costs])];
    const total = rows.reduce((a, r) => a + (r[1] || 0), 0), box = (k, v, s) => `<div class="card"><div class="cb"><div class="dim mono" style="font-size:10px;letter-spacing:.14em">${k}</div><div class="mono" style="font-size:26px">${v}</div><div class="dim" style="font-size:11.5px">${s}</div></div></div>`;
    $("costs").innerHTML = `<div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:12px">${box("AI MODEL SPEND", "$0", "no paid AI in the bots or the analyst")}${box("DATA", "$0", "SEC, FRED, Treasury, Yahoo, Finnhub free tiers")}${box("TRADING COSTS (MODELED)", money(total), "spread + slippage on paper fills")}</div>
      ${rows.map(([n, c]) => `<div class="row"><span>${h(n)}</span><span class="mono">${money(c, 2)}</span></div>`).join("")}`;
  }
  function machines() {
    const s = D.raw.sys; if (!s) { $("machines").innerHTML = '<div class="empty">System health unavailable.</div>'; return; }
    const ok = (t) => (t ? `<span class="up">● ${h(when(t))}</span>` : '<span class="dim">● never</span>'), col = (t) => `<div class="dim mono" style="font-size:10px;letter-spacing:.14em;margin-bottom:6px">${t}</div>`;
    $("machines").innerHTML = `<div class="grid g2"><div>${col("PUBLIC SERVER · RUNS THE BOTS AND THE ANALYST")}
      <div class="row"><span>Version</span><span class="mono">${h(((s.deployed && s.deployed.commit) || "—").slice(0, 7))} · node ${h(s.deployed && s.deployed.node)}</span></div>
      <div class="row"><span>Up for</span><span class="mono">${s.deployed && s.deployed.uptimeSec != null ? (s.deployed.uptimeSec / 3600).toFixed(1) + " h" : "—"}</span></div>
      <div class="row"><span>Durable storage</span><span>${s.config && s.config.durableStorage ? '<span class="up">on</span>' : '<span class="down">off</span>'}</span></div>
      <div class="row"><span>Analyst scheduler</span><span>${h(s.scheduler ? `${s.scheduler.state}${s.scheduler.running ? " · " + s.scheduler.running : ""}` : "—")}</span></div>
      <div class="row"><span>Swing bot last tick</span><span>${ok(s.trader && s.trader.swing && s.trader.swing.lastTick)}</span></div></div>
      <div>${col("DATA SOURCES")}${(s.sources || []).map((x) => `<div class="row"><span>${h(x.name)}</span><span>${x.lastFail && (!x.lastOk || x.lastFail > x.lastOk) ? '<span class="down">● failing</span>' : ok(x.lastOk)}</span></div>`).join("")}</div></div>
      <div class="note">This laptop runs Market Desk and Bot HQ; the always-on public server runs the bots and the analyst.</div>`;
  }

  // ---------------------------------------------------------------- animation loop + start
  // ~30 frames a second (12 when the system asks for reduced motion) instead of every screen refresh: the same picture
  // for about half the work. Browsers already pause this loop in a hidden tab.
  const FRAME_MS = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches ? 83 : 33; let lastFrame = 0;
  function frame(now) { requestAnimationFrame(frame); if (now - lastFrame < FRAME_MS - 2) return; lastFrame = now; try { drawGlobe(); drawBrain(); drawRoom(); } catch (e) { console.warn(e); } }
  window.addEventListener("resize", () => render());
  window.addEventListener("hashchange", () => { const v = location.hash.slice(1); if (/^bot\/[a-z-]+$/.test(v)) { if (D.view !== "bot" || D.botId !== v.slice(4)) { D.botId = v.slice(4); show("bot"); } } else if ((ALIAS[v] || v) !== D.view && document.getElementById("v-" + (ALIAS[v] || v))) show(v); });
  get("/api/health").then((x) => { if (x.duty) { D.duty = x.duty; try { top(); } catch {} } if (x.mainUrl && /^https?:\/\//.test(x.mainUrl)) $("homeLink").href = x.mainUrl; if (x.mode === "local") $("signOut").hidden = true; }).catch(() => {});
  $("homeBtn").onclick = () => { G.open = false; show("globe"); };
  $("toGlobe").onclick = () => show(D.view === "inside" ? "globe" : "inside");
  const start = location.hash.slice(1); if (/^bot\/[a-z-]+$/.test(start)) { D.botId = start.slice(4); show("bot"); } else if (["inside", "board", "globe", "overview", "lab", "research", "strategies", "rules", "map", "room", "paper", "decisions", "costs", "machines"].includes(start)) show(start); else show("globe");
  loadBots(); loadSpider(); loadCoach(); loadPm(); loadGh(); setInterval(loadCoach, 10 * 60_000); setInterval(() => { if (!document.hidden) loadBots(); }, 10_000); setInterval(loadSpider, 5_000); setInterval(loadFlow, 1_000); // live research stream: new arrivals and results light the globe about every second
  requestAnimationFrame(frame);
})();
