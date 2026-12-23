// Desk traders panel: picking Day, Swing or Quant shows that desk's four paper traders, each against the S&P 500 over its
// own dates, and whether it is making money. Data: GET /api/desk-traders?desk= (owner-only). Rules live on the server.
(() => {
  "use strict";
  if (window.__VISITOR) return;
  const DESK = { day: "Day trading desk", swing: "Swing trading desk", quant: "Quant desk" };
  const STATUS = { profit: "Profitable", loss: "Losing money", even: "Break-even", waiting: "No trades yet" };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ok = (x) => typeof x === "number" && Number.isFinite(x);
  const money = (x, d = 0) => (ok(x) ? (x < 0 ? "−" : "") + "$" + Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
  const plus = (x, d = 0) => (ok(x) ? (x > 0 ? "+" : "") + money(x, d) : "—");
  const pct = (x) => (ok(x) ? (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(2) + "%" : "—");
  const tone = (x) => (x > 0 ? "up" : x < 0 ? "down" : "");
  const date = (t) => (t ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }) : null);
  const stamp = (t) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const cache = {}, open = new Set();

  function chart(pts) {
    const rows = pts.filter((p) => ok(p.r) && ok(p.s)); if (rows.length < 2) return '<p class="dim">The chart starts after two closing values.</p>';
    const all = rows.flatMap((p) => [p.r, p.s]).concat(0), lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
    const y = (v) => (104 - ((v - lo) / span) * 98).toFixed(1), line = (k) => rows.map((p, i) => `${((i / (rows.length - 1)) * 300).toFixed(1)},${y(p[k])}`).join(" ");
    const last = rows.at(-1);
    return `<svg viewBox="0 0 300 110" preserveAspectRatio="none" role="img" aria-label="Return at the last close ${pct(last.r)}, S&amp;P 500 ${pct(last.s)}"><line x1="0" x2="300" y1="${y(0)}" y2="${y(0)}" stroke="currentColor" opacity=".2" vector-effect="non-scaling-stroke"/><polyline points="${line("s")}" fill="none" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/><polyline points="${line("r")}" fill="none" stroke="#ff991f" stroke-width="2" vector-effect="non-scaling-stroke"/></svg><p class="dim">Orange: this trader. Dashed gray: S&amp;P 500. Daily closes since ${esc(rows[0].d)}.</p>`;
  }
  function replayed(t, desk) {
    if (desk === "day") return "<p>Not available: free minute-by-minute history is too short to test a day trader. Its live record is the test.</p>";
    const x = t.replay; if (!x) return "<p>Runs once a week, outside market hours. The first result isn't in yet.</p>";
    if (!x.ok) return `<p>Couldn't run: ${esc(x.why)}.</p>`;
    const row = (l, a, b) => `<tr><td>${l}</td><td class="${tone(a)}">${pct(a)}</td><td class="${tone(b)}">${pct(b)}</td></tr>`;
    return `<div class="dt4-w"><table><thead><tr><th></th><th>Trader</th><th>S&amp;P</th></tr></thead><tbody>${row("Return per year", x.annual, x.spxAnnual)}${row("Worst drop", x.drop, x.spxDrop)}${row(`Since ${esc(x.laterFrom)}`, x.later, x.spxLater)}</tbody></table></div>
      <p class="dim">${esc(x.from)} to ${esc(x.to)}, ${x.trades} closed trades. Hypothetical: today's rules and symbol list on past prices, next-open fills, modeled costs, no dividends.</p>`;
  }
  function card(t, desk) {
    const on = t.status !== "waiting", lead = ok(t.lead) ? t.lead * 100 : null, since = date(t.since), title = t.main ? t.style : t.name;
    const against = !on ? "Waiting for its first signal" : lead == null ? "S&amp;P 500 comparison unavailable" : `<span class="${tone(lead)}">${Math.abs(lead).toFixed(2)} pts ${lead >= 0 ? "ahead of" : "behind"} the S&amp;P</span>`;
    const facts = [money(t.value), `${t.closed} closed trade${t.closed === 1 ? "" : "s"}`, t.winRate != null ? `${Math.round(t.winRate * 100)}% won` : null, since ? `since ${since}` : null].filter(Boolean).join(" · ");
    const pos = t.positions || [], pend = t.pending || [], log = t.log || [];
    return `<details class="dt4-c" data-id="${esc(t.id)}" ${open.has(t.id) ? "open" : ""}><summary>
      <span class="dt4-n"><b>${esc(title)}<small>${t.main ? "Your original trader" : esc(t.style)}</small></b><span class="dt4-t ${t.status}">${STATUS[t.status]}</span></span>
      <span class="dt4-s"><span><small>Return</small><b class="${on ? tone(t.ret) : ""}">${on ? pct(t.ret) : "—"}</b><small>${on ? plus(t.profit) : ""}</small></span><span><small>S&amp;P 500</small><b>${pct(t.spxRet)}</b></span></span>
      <span class="dt4-v">${against}</span><span class="dt4-m">${facts}</span></summary>
      <div class="dt4-b"><div><h4>How it trades</h4><p>${esc(t.summary)}</p><ul>${(t.rules || []).map((r) => `<li>${esc(r)}</li>`).join("")}</ul></div>
      ${t.main ? `<div><h4>Record</h4><p>Its account and history continue unchanged. Positions and every trade are in the full view${document.getElementById("apBox") ? " below" : ""}.</p><p class="dim">Source: ${esc(t.source)}</p>${t.note ? `<p class="dim">Latest: ${esc(t.note)}</p>` : ""}${t.size ? `<p><b>${esc(t.size.name)}: trading at ${Math.round(t.size.x * 100)}% of normal size.</b> ${esc(t.size.why)}</p>` : ""}</div>`
      : `<div><h4>Published backtest, not this trader's record</h4><p>${esc(t.published)}</p><p class="dim">${esc(t.caveat)}</p><p><a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">${esc(t.source)}</a></p></div>
      <div><h4>This exact version on recent prices</h4>${replayed(t, desk)}</div>
      <div><h4>Live return vs the S&amp;P 500</h4>${chart(t.curve || [])}</div>
      <div><h4>Right now</h4>${t.error ? `<p class="down">${esc(t.error)}</p>` : ""}${t.note ? `<p>${esc(t.note)}</p>` : ""}${t.size ? `<p><b>${esc(t.size.name)}: trading at ${Math.round(t.size.x * 100)}% of normal size.</b> ${esc(t.size.why)}</p>` : ""}${t.stoppedToday ? "<p>Stopped for today after losing 3%.</p>" : ""}${t.guard < 1 ? `<p>Trading at ${t.guard * 100}% size until it recovers from its drawdown.</p>` : ""}
        ${pos.length ? `<div class="dt4-w"><table><thead><tr><th>Holding</th><th>Value</th><th>Entry</th><th>Now</th><th>P&amp;L</th></tr></thead><tbody>${pos.map((p) => `<tr><td>${esc(p.sym)}${p.shares < 0 ? " short" : ""}</td><td>${money(Math.abs(p.value))}</td><td>${money(p.entry, 2)}</td><td>${money(p.price, 2)}</td><td class="${tone(p.pnl)}">${plus(p.pnl)}</td></tr>`).join("")}</tbody></table></div>` : "<p>In cash.</p>"}
        ${t.stale ? '<p class="dim">Some live prices are unavailable; the last real price is shown.</p>' : ""}
        ${pend.length ? `<p class="dim">Queued: ${pend.map((o) => `${o.weight === 0 ? "exit" : o.weight < 0 ? "short" : "hold"} ${esc(o.sym)}${o.weight ? ` at ${Math.round(Math.abs(o.weight) * 100)}%` : ""}`).join("; ")}. Fills at the next real price within its limit, or at the 9:30 open.</p>` : ""}
        <p class="dim">Trading costs so far ${money(t.costs, 2)}${t.dividends ? ` · dividends ${money(t.dividends, 2)}` : ""}${t.profitFactor != null ? ` · profit factor ${t.profitFactor.toFixed(2)}` : ""}</p></div>
      <div style="grid-column:1/-1"><h4>Recent trades</h4>${log.length ? `<div class="dt4-w"><table><thead><tr><th>Time (ET)</th><th>Action</th><th>Shares</th><th>Price</th><th>Result</th><th style="text-align:left">Why</th></tr></thead><tbody>${log.map((x) => `<tr><td>${stamp(x.t)}</td><td>${esc(x.side)} ${esc(x.sym)}</td><td>${x.shares.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td><td>${money(x.price, 2)}</td><td class="${tone(x.pnl)}">${x.pnl == null ? "—" : plus(x.pnl, 2)}</td><td style="text-align:left">${esc(x.why)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="dim">No trades yet.</p>'}</div>`}
      </div></details>`;
  }
  function render(el, desk) {
    const d = cache[desk], top = `<div class="dt4-h"><h3>${DESK[desk]}: four traders</h3>`;
    if (!d || !d.traders) { el.innerHTML = `<section class="dt4">${top}<p role="status">${d && d.failed ? "Couldn't load these traders. Trying again shortly." : "Loading…"}</p></div></section>`; return; }
    const c = d.counts, missing = d.traders.length < 4 ? " · your original trader's figures are unavailable right now" : "";
    const now = d.session ? ` · ${esc(d.session === "regular" ? "regular session" : d.session + " session")} now` : " · market closed";
    const line = c.started ? `<b>${c.profitable} of ${c.traders}</b> profitable · <b>${c.beating} of ${c.traders}</b> ahead of the S&amp;P 500` : "None has traded yet";
    const html = `<section class="dt4" aria-label="${DESK[desk]}">${top}<p>${line}${missing}${now}</p></div><div class="dt4-g">${d.traders.map((t) => card(t, desk)).join("")}</div>
      <p class="dt4-f">${d.failed ? "Updating is delayed; these are the last figures received. " : ""}Paper money, $30,000 each. Returns include open positions, trading costs (the real bid and ask when a feed has them, otherwise an estimate) and interest on idle cash; dividends are counted for the traders and for the S&amp;P 500. The three newer traders trade half size when 10% below their peak and quarter size at 20%. They trade the 23-hour market (9 PM to 8 PM ET, five days a week) and pay higher modeled costs outside 9:30 AM–4 PM. The S&amp;P 500 index itself only moves in regular hours. Traders that started on different days are compared with the S&amp;P 500 over their own dates.${d.fault ? ` Last check had a problem: ${esc(d.fault)}` : ""}</p></section>`;
    if (el._html === html && el.firstElementChild) return; // keep focus and scroll when nothing changed
    const focus = document.activeElement && el.contains(document.activeElement) ? document.activeElement.closest("details")?.dataset.id : null;
    el.innerHTML = html; el._html = html;
    if (focus) el.querySelector(`details[data-id="${CSS.escape(focus)}"] summary`)?.focus({ preventScroll: true });
  }
  const mounts = new Map();
  async function load(desk) {
    const c = cache[desk]; if (c && (c.busy || Date.now() - c.at < 10_000)) return;
    cache[desk] = { ...c, busy: true, at: Date.now() };
    try { const r = await fetch("/api/desk-traders?desk=" + desk, { cache: "no-store", signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(); cache[desk] = { ...(await r.json()), at: Date.now() }; }
    catch { cache[desk] = { ...c, at: Date.now(), failed: true }; }
    for (const [el, d] of mounts) if (d === desk) render(el, desk);
  }
  // Show a desk in an element; anything that isn't a desk (My Trader) clears it.
  function show(el, desk) {
    if (!el) return;
    if (!DESK[desk]) { mounts.delete(el); el.innerHTML = ""; el._html = ""; el.hidden = true; return; }
    el.hidden = false; if (mounts.get(el) !== desk) { mounts.set(el, desk); el._html = ""; render(el, desk); }
    if (!el._wired) { el._wired = true; el.addEventListener("toggle", (e) => { const id = e.target.dataset && e.target.dataset.id; if (id) { if (e.target.open) open.add(id); else open.delete(id); const m = mounts.get(el); el._html = ""; if (m) load(m); } }, true); }
    load(desk);
  }
  setInterval(() => { if (!document.hidden) for (const [el, d] of mounts) if (el.offsetParent !== null) load(d); }, 10_000);
  window.MDTraders = { show };

  // Bots vs S&P 500: follow the Swing / Day / Quant tabs
  const box = document.getElementById("deskTeam");
  if (box && typeof BOTS !== "undefined") show(box, BOTS.sel);
  // Trade Desk: follow the SWG / DAY / QNT buttons in the left rail
  const rail = document.getElementById("paperBots"), side = document.getElementById("botTeam");
  if (rail && side) {
    const sync = () => show(side, rail.querySelector('[data-bot][aria-expanded="true"]')?.dataset.bot);
    new MutationObserver(sync).observe(rail, { subtree: true, attributes: true, attributeFilter: ["aria-expanded"] }); sync();
  }
})();
