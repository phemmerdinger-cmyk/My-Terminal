/* Market Desk extras: My day (Overview), economic calendar (Macro) and the decision journal (Portfolio).
 * Thin UI over my-day-core.js, journal-core.js and /api/econ-calendar. The journal lives in MDDesk ("journal"). */
(function () {
  "use strict";
  if (typeof S === "undefined" || typeof VIEW === "undefined" || VIEW) return;
  const C = window.MDMyDayCore, J = window.MDJournalCore, D = window.MDDesk;
  const usd = (n) => (n < 0 ? "−$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const plus = (n) => (n > 0 ? "+" : "") + usd(n), p2 = (n) => (n == null ? "—" : (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toFixed(2) + "%");
  const tone = (n) => (n > 0 ? "up" : n < 0 ? "down" : "");
  const etTime = (t) => new Date(t).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
  const dayName = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  const calendar = () => MD.cached("econcal", 10 * 60e3, () => api("/api/econ-calendar"));
  const link = (s) => `<a href="#research/${esc(s)}" data-x-sym="${esc(s)}">${esc(s)}</a>`;
  document.addEventListener("click", (e) => { const a = e.target.closest("[data-x-sym]"); if (a && !e.metaKey && !e.ctrlKey && typeof openQuote === "function") { e.preventDefault(); openQuote(a.dataset.xSym); } });
  const eventRow = (e) => `<li><span class="x-dim">${etTime(e.t)}</span> <b>${esc(e.title)}</b><span class="x-r">${e.actual != null ? `actual ${e.actual}${esc(e.unit || "")}` : e.forecast ? `forecast ${esc(e.forecast)}` : "no forecast"}</span></li>`;

  // ---------------------------------------------------------------- My day
  const M = { cal: null, calErr: null, earn: null, at: 0 };
  function dayRender() {
    const el = $("myDay"); if (!el || S.tab !== "data") return;
    const s = C.summary(S.pfs, S.quotes), own = [...C.holdings(S.pfs).keys()], mv = s.rows.length ? s.rows.slice(0, 4).map((r) => ({ sym: r.sym, pct: r.pct, day: r.day })) : C.movers(S.wl, S.quotes);
    const rel = C.releases(M.cal && M.cal.events), er = C.earnings(M.earn && M.earn.yours), al = C.alerts(S.alerts, S.quotes);
    const card = (h, body, go, label) => `<section><h3>${h}${go ? `<a href="#${go}">${label}</a>` : ""}</h3>${body}</section>`;
    put("myDay", card("My holdings today", own.length ? `<p class="x-big ${tone(s.day)}">${s.day == null ? "Prices unavailable" : `${plus(s.day)} <small>${p2(s.dayPct)}</small>`}</p>${s.value != null ? `<p class="x-dim">${usd(s.value)} across ${s.count} holding${s.count === 1 ? "" : "s"}${s.unpriced ? ` · ${s.unpriced} without a price, left out` : ""}</p>` : ""}`
        : `<p class="x-dim">No holdings on this device. ${S.sync.code ? "Add some in My Portfolio." : "Turn on Sync in Desk tools to load the ones on your other devices, or add some."}</p>`, "portfolio", "Portfolio")
      + card(s.rows.length ? "Moving my money" : "Watchlist movers", mv.length ? `<ul>${mv.map((r) => `<li>${link(r.sym)}<span class="x-r ${tone(r.pct)}">${p2(r.pct)}${r.day != null ? ` · ${plus(r.day)}` : ""}</span></li>`).join("")}</ul>` : '<p class="x-dim">Waiting for prices.</p>')
      + card(rel.today || !rel.day ? "Economic releases today" : `Next releases: ${dayName(rel.day)}`, rel.items.length ? `<ul>${rel.items.slice(0, 4).map(eventRow).join("")}</ul>` : `<p class="x-dim">${M.calErr || (M.cal && M.cal.error && !M.cal.events.length) ? "The calendar is unavailable right now." : M.cal ? "No major U.S. releases left this week." : "Loading…"}</p>`, "macro", "Calendar")
      + card("Earnings and alerts", `<ul>${er.slice(0, 3).map((e) => `<li>${link(e.symbol)}<span class="x-r">reports ${esc(dayName(e.date))}</span></li>`).join("")}${al.map((a) => `<li>${link(a.symbol)}<span class="x-r ${a.hit ? "x-hit" : ""}">${a.hit ? "alert hit" : `${a.dir === "above" ? "above" : "below"} ${usd(a.price)}${a.away != null ? ` · ${a.away.toFixed(1)}% away` : ""}`}</span></li>`).join("")}</ul>${er.length || al.length ? "" : `<p class="x-dim">${M.earn ? "No reports in the next 7 days and no price alerts set." : "Loading…"}</p>`}`, "portfolio", "Alerts"));
  }
  async function dayOpen() {
    dayRender();
    if (Date.now() - M.at < 5 * 60e3) return; M.at = Date.now();
    const syms = [...new Set([...C.holdings(S.pfs).keys(), ...S.wl])].filter((s) => /^[A-Z][A-Z.\-]{0,6}$/.test(s) && !/-USD$/.test(s)).slice(0, 40);
    await Promise.all([calendar().then((j) => { M.cal = j; M.calErr = null; }).catch((e) => { M.calErr = e.message; }), MD.earnings(syms).then((j) => { M.earn = j; }).catch(() => { M.earn = { yours: [] }; })]);
    dayRender();
  }

  // ---------------------------------------------------------------- economic calendar
  async function calOpen() {
    const el = $("ecCal"); if (!el) return;
    if (!el.firstChild) el.innerHTML = '<div class="fx-empty"><span class="spin"></span> Loading the calendar…</div>';
    let j; try { j = await calendar(); } catch (e) { el.innerHTML = `<div class="fx-empty">The economic calendar is unavailable (${esc(e.message)}).</div>`; return; }
    const now = Date.now(), rows = j.events.filter((e) => e.impact !== "low"), up = rows.filter((e) => e.t >= now), past = rows.filter((e) => e.t < now).reverse().slice(0, 15);
    const val = (e, k) => (e[k] ? esc(e[k]) : "—");
    const head = "<tr><th>When (ET)</th><th>Release</th><th>Previous</th><th>Forecast</th><th>Actual</th><th>Surprise</th></tr>";
    const row = (e) => `<tr><td>${esc(dayName(C.etDay(e.t)))}, ${etTime(e.t)}</td><td class="n"><b>${esc(e.title)}</b>${e.impact === "high" ? ' <span class="fx-badge">High impact</span>' : ""}</td><td>${val(e, "previous")}</td><td>${val(e, "forecast")}</td><td>${e.actual != null ? e.actual + esc(e.unit || "") : "—"}</td><td>${e.surprise != null ? (e.surprise > 0 ? "+" : e.surprise < 0 ? "−" : "") + Math.abs(e.surprise) + esc(e.unit || "") : "—"}</td></tr>`;
    el.innerHTML = `<h3>Economic calendar <em>U.S. releases, high and medium impact</em></h3>${rows.length ? `<div class="ap-wrap"><table class="ap-tbl x-cal"><thead>${head}</thead><tbody>${up.map(row).join("") || '<tr><td colspan="6" class="x-dim">No more major releases this week.</td></tr>'}${past.length ? `<tr class="x-sep"><td colspan="6">Already released</td></tr>${past.map(row).join("")}` : ""}</tbody></table></div>` : `<p class="x-dim">${j.error ? "The forecast feed didn't answer: " + esc(j.error) : "No major U.S. releases this week."}</p>`}
      <p class="fx-note">${esc(j.source)} Surprise = actual − forecast; above forecast isn't always good news. Actuals are filled in for CPI, payrolls and unemployment${j.fredKey ? ", and core PCE" : "; core PCE needs a FRED key"}. Other releases show “—”.${j.error && rows.length ? " The feed's last refresh failed, so forecasts may be out of date." : ""}</p>`;
  }

  // ---------------------------------------------------------------- decision journal
  let trades = null, tradesErr = null;
  const list = () => { const l = D.get("journal", []); return Array.isArray(l) ? l : []; };
  const f = (id) => $("jr-" + id);
  function jForm() {
    return `<form class="fx-card x-form" id="jrForm"><h3>New decision</h3><input type="hidden" id="jr-tradeId"><input type="hidden" id="jr-at">
      <div class="x-row"><label>Ticker<input id="jr-symbol" maxlength="12" autocomplete="off" required></label><label>Direction<select id="jr-dir"><option value="long">Buy</option><option value="short">Short</option></select></label>
      <label>Entry price<input id="jr-entry" inputmode="decimal"></label><label>Exit if wrong<input id="jr-stop" inputmode="decimal"></label><label>Target<input id="jr-target" inputmode="decimal"></label>
      <label>Confidence<select id="jr-confidence"><option value="1">1 · low</option><option value="2">2</option><option value="3" selected>3</option><option value="4">4</option><option value="5">5 · high</option></select></label></div>
      <label>Why am I making this trade?<textarea id="jr-why" rows="3" maxlength="1200" required></textarea></label>
      <label>What would prove me wrong?<textarea id="jr-wrong" rows="2" maxlength="600"></textarea></label>
      <div class="x-acts"><button class="btn">Save decision</button><span class="down" id="jrErr" role="alert"></span></div></form>`;
  }
  function jStats(s) {
    const box = (k, v, sub) => `<div><span>${k}</span><b>${v}</b><small>${sub || ""}</small></div>`;
    return `<div class="x-stats">${box("Open", s.open)}${box("Closed", s.closed)}${box("Win rate", s.winRate == null ? "—" : s.winRate + "%")}${box("Average win / loss", `${p2(s.avgWin)} / ${p2(s.avgLoss)}`)}${box("Followed the plan", p2(s.followed.avg), `average of ${s.followed.n}`)}${box("Broke the plan", p2(s.broke.avg), `average of ${s.broke.n}`)}${box("High confidence", p2(s.sure.avg), `average of ${s.sure.n}`)}${box("Low confidence", p2(s.unsure.avg), `average of ${s.unsure.n}`)}</div>${s.enough ? "" : `<p class="fx-note">Averages start to mean something after about 20 closed decisions (${s.closed} so far).</p>`}`;
  }
  function jEntry(e) {
    const r = J.planRatio(e), c = e.closed, x = c ? null : J.exitFill(trades, e);
    return `<article class="fx-card x-entry"><h3><span>${link(e.symbol)} · ${e.dir === "short" ? "Short" : "Buy"}${c ? ` · <span class="${tone(c.ret)}">${p2(c.ret)}</span>` : " · open"}</span><em>${new Date(e.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</em></h3>
      <p class="x-dim">${[e.entry && "entry " + usd(e.entry), e.stop && "exit if wrong " + usd(e.stop), e.target && "target " + usd(e.target), r && `reward/risk ${r}`, `confidence ${e.confidence}/5`].filter(Boolean).join(" · ")}</p>
      <p>${esc(e.why)}</p>${e.wrong ? `<p><b>Wrong if:</b> ${esc(e.wrong)}</p>` : ""}
      ${c ? `<p><b>Closed</b> at ${usd(c.exit)} · ${c.followed ? "followed the plan" : "broke the plan"}${c.lesson ? ` · ${esc(c.lesson)}` : ""}</p>` : `<details><summary>Record the result</summary><form class="x-form" data-jr-close="${esc(e.id)}"><div class="x-row"><label>Exit price<input name="exit" inputmode="decimal" value="${x ? x.price : ""}" required></label><label>Did I follow the plan?<select name="followed"><option value="yes">Yes</option><option value="no">No</option></select></label></div><label>What did I learn?<textarea name="lesson" rows="2" maxlength="800"></textarea></label><div class="x-acts"><button class="btn">Save result</button><span class="down" role="alert"></span></div></form></details>`}
      <button type="button" class="x-del" data-jr-del="${esc(e.id)}">Delete</button></article>`;
  }
  function jList() {
    const l = list(), todo = J.unlogged(trades, l);
    $("jrTodo").innerHTML = todo.length ? `<div class="fx-card"><h3>My Trader trades without a reason</h3><div class="x-chips">${todo.map((t) => `<button type="button" class="btn ghost" data-jr-use="${esc(String(t.id))}">${esc(t.symbol)} · ${t.dir === "short" ? "short" : "buy"} at ${usd(t.entry)}</button>`).join("")}</div></div>` : tradesErr ? `<p class="fx-note">My Trader's trades couldn't be loaded (${esc(tradesErr)}). You can still write entries by hand.</p>` : "";
    $("jrStats").innerHTML = jStats(J.stats(l));
    $("jrList").innerHTML = l.map(jEntry).join("") || '<div class="fx-empty">No decisions yet. Write the reason before you trade; the result comes later.</div>';
  }
  async function jOpen() {
    const el = $("tab-journal");
    if (!el.dataset.ready) {
      el.dataset.ready = "1";
      el.innerHTML = `<div class="fx-head"><div><h1>Decision journal</h1><p class="fx-sub">Write why you made a trade and what would prove you wrong. Then record how it went.</p></div></div><div id="jrTodo"></div>${jForm()}<div id="jrStats"></div><div id="jrList"></div>`;
      $("jrForm").onsubmit = (ev) => {
        ev.preventDefault();
        const v = Object.fromEntries(["symbol", "dir", "entry", "stop", "target", "confidence", "why", "wrong", "at"].map((k) => [k, f(k).value])), tid = f("tradeId").value;
        const t = tid && (trades || []).find((x) => String(x.id) === tid), r = J.make({ ...v, tradeId: t && t.sym === v.symbol.trim().toUpperCase() ? t.id : null });
        $("jrErr").textContent = r.error || ""; if (r.error) return;
        D.set("journal", J.add(list(), r.entry)); ev.target.reset(); f("tradeId").value = f("at").value = ""; jList();
      };
      el.addEventListener("submit", (ev) => {
        const id = ev.target.dataset.jrClose; if (!id) return; ev.preventDefault();
        const l = list(), i = l.findIndex((e) => e.id === id); if (i < 0) return;
        const r = J.close(l[i], Object.fromEntries(new FormData(ev.target))); if (r.error) { ev.target.querySelector("[role=alert]").textContent = r.error; return; }
        l[i] = r.entry; D.set("journal", l); jList();
      });
      el.addEventListener("click", (ev) => {
        const use = ev.target.closest("[data-jr-use]"), del = ev.target.closest("[data-jr-del]");
        if (use) { const t = J.unlogged(trades, list()).find((x) => String(x.id) === use.dataset.jrUse); if (!t) return; f("symbol").value = t.symbol; f("dir").value = t.dir; f("entry").value = t.entry; f("tradeId").value = t.id; f("at").value = t.at; f("why").focus(); }
        if (del) { if (del.dataset.sure) { D.set("journal", list().filter((e) => e.id !== del.dataset.jrDel)); jList(); } else { del.dataset.sure = "1"; del.textContent = "Press again to delete"; setTimeout(() => { if (del.isConnected) { delete del.dataset.sure; del.textContent = "Delete"; } }, 4000); } }
      });
    }
    jList();
    try { const j = await api("/api/mytrader"); trades = j.trades || []; tradesErr = null; } catch (e) { tradesErr = e.message; }
    // don't redraw over something being typed
    if (!$("jrList").contains(document.activeElement)) jList();
  }
  D.on((k) => { if (k === "journal" && S.tab === "journal" && $("tab-journal").dataset.ready && !$("jrList").contains(document.activeElement)) jList(); });

  // ---------------------------------------------------------------- the sync code follows the owner's sign-in
  // The code is kept in the owner-only desk store, so a new browser loads the portfolios by itself. Only after the
  // server copy has been read (never overwrite it), only into an empty browser, and never after "turn sync off" here.
  async function syncFollow() {
    await D.pull(); if (D.state().status !== "synced") return;
    const prefs = D.get("prefs", {}) || {}, code = S.sync.code;
    if (code) { if (prefs.syncCode !== code) D.set("prefs", { ...prefs, syncCode: code }); return; }
    if (!prefs.syncCode || store.get("syncOff", false) || S.pfs.some((p) => (p.holdings || []).length)) return;
    const j = await api("/api/sync?code=" + encodeURIComponent(prefs.syncCode)); if (!j.doc) return;
    S.sync.code = prefs.syncCode; store.set("syncCode", S.sync.code); S.sync.updated = 0; S.sync.durable = j.durable; S.sync.last = Date.now(); S.sync.status = "ok";
    syncApply(j.doc); syncUI(); M.at = 0; if (S.tab === "data") dayOpen();
  }
  setTimeout(() => syncFollow().catch(() => {}), 1200);

  window.MDExtras = { open(t) { if (t === "data") dayOpen(); if (t === "macro") calOpen(); if (t === "journal") jOpen(); }, followSync: () => syncFollow().catch(() => {}) };
  MDExtras.open(S.tab);
  setInterval(() => { if (!document.hidden && S.tab === "data") dayOpen(); }, 15e3);
})();
