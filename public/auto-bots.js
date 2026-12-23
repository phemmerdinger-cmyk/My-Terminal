// Latest news (News page) and the portfolio bots (Portfolio page). Data: GET /api/latest-news and /api/auto-bots, both
// owner-only. Rules and books live on the server; "Copy into a bot" sends a copy of the holdings and changes nothing here.
(() => {
  "use strict";
  if (window.__VISITOR) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ok = (x) => typeof x === "number" && Number.isFinite(x), tone = (x) => (x > 0 ? "up" : x < 0 ? "down" : "");
  const money = (x, d = 0) => (ok(x) ? (x < 0 ? "−" : "") + "$" + Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
  const pct = (x) => (ok(x) ? (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(2) + "%" : "—"), share = (x) => (ok(x) ? (x * 100).toFixed(1) + "%" : "—");
  const stamp = (t) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : stamp(t); };
  const get = async (p) => { const r = await fetch(p, { cache: "no-store", signal: AbortSignal.timeout(20_000) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status); return j; };
  const put = (el, html) => { if (el._html === html) return; const f = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.k : null; el.innerHTML = html; el._html = html; if (f) el.querySelector(`[data-k="${CSS.escape(f)}"]`)?.focus({ preventScroll: true }); };
  const READ = { 2: ["Good", "up"], 1: ["Mildly good", "up"], 0: ["No clear direction", ""], "-1": ["Mildly bad", "down"], "-2": ["Bad", "down"] };

  // ---- latest news
  const newsTab = document.getElementById("tab-news"), nBox = document.createElement("section"); let news = null, newsErr = false, only = "judged", more = false;
  if (newsTab) { nBox.className = "ln"; nBox.setAttribute("aria-label", "Latest news"); newsTab.prepend(nBox); }
  function drawNews() {
    if (!newsTab) return;
    const tabs = `<div class="ln-t" role="group" aria-label="Which headlines">${[["judged", "Good or bad"], ["matched", "S&P 500 companies"], ["all", "Everything"]].map(([k, l]) => `<button type="button" data-k="${k}" aria-pressed="${only === k}">${esc(l)}</button>`).join("")}</div>`;
    const head = `<div class="ln-h"><h2>Latest news</h2>${tabs}<p role="status">${newsErr ? "Updating is delayed; these are the last headlines received." : !news ? "Loading…" : news.error ? "The news feeds aren't answering right now." : news.checked ? "Checked every 20 seconds" : "First check is under way."}</p></div>`;
    const all = (news && news.items) || [], items = all.filter((i) => (only === "all" ? true : only === "matched" ? i.sym : i.sym && i.tone)), shown = items.slice(0, more ? 60 : 8);
    const row = (i) => { const [word, c] = READ[i.tone] || READ[0]; return `<li><time title="${esc(i.time ? stamp(i.time) : "The feed gave no time")}">${i.time ? ago(i.time) : "no time given"}</time><div><a href="${esc(/^https?:/.test(i.link) ? i.link : "#")}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a><small>${esc(i.source)}${i.time && i.caught && i.seen - i.time > 90_000 ? ` · reached us ${Math.round((i.seen - i.time) / 60_000)} min after it was published` : ""}</small></div><div class="ln-r">${i.sym ? `<b>${esc(i.sym)}</b> <span class="${c}">${word}</span>` : ""}${i.sym && i.tone && i.result ? `<small>News Trader: ${esc(i.result)}</small>` : ""}</div></li>`; };
    put(nBox, head + (shown.length ? `<ol>${shown.map(row).join("")}</ol>` : news ? `<p class="ln-e">${only === "judged" ? "No clearly good or bad company headline yet. Most headlines are opinion or recaps, which the bots ignore." : "No headlines yet."}</p>` : "")
      + (items.length > 8 ? `<button type="button" class="ln-m" data-k="more">${more ? "Show fewer" : `Show ${Math.min(60, items.length) - 8} more`}</button>` : ""));
  }
  nBox.addEventListener("click", (e) => { const k = e.target.closest("[data-k]")?.dataset.k; if (!k) return; if (k === "more") more = !more; else only = k; drawNews(); });
  async function loadNews() { try { news = await get("/api/latest-news"); newsErr = false; } catch { newsErr = true; } drawNews(); }

  // ---- portfolio bots
  const pfTab = document.getElementById("tab-portfolio"), pBox = document.createElement("section"); let bots = null, botsErr = false, msg = {}, busy = null, sure = null; const open = new Set();
  if (pfTab) { pBox.className = "dt4 pfb"; pBox.setAttribute("aria-label", "Portfolio bots"); const bar = pfTab.querySelector(".pf-bar"); if (bar) bar.after(pBox); else pfTab.prepend(pBox); }
  const mine = () => (typeof S !== "undefined" && Array.isArray(S.pfs) ? S.pfs : []).filter((p) => p.holdings && p.holdings.length);
  const guess = (id) => { const re = { "pf-aggressive": /aggress/i, "pf-average": /average|balanc|moderate/i, "pf-safety": /safe|conserv/i }[id]; return mine().find((p) => re.test(p.name)) || null; };
  const picked = {};
  function card(t) {
    const on = t.status !== "waiting", st = t.stockShare, off = ok(st) && Math.abs(st - t.stockTarget) > 0.02, pfs = mine(), sel = picked[t.id] || (guess(t.id) || pfs[0] || {}).id;
    const pos = t.positions || [], log = t.log || [];
    return `<details class="dt4-c" data-id="${esc(t.id)}" ${open.has(t.id) ? "open" : ""}><summary data-k="${esc(t.id)}">
      <span class="dt4-n"><b>${esc(t.name)}<small>${t.link ? `Started from ${esc(t.link.name)}` : "Started with $30,000 of paper money"}</small></b><span class="mono">${money(t.value)}</span></span>
      <span class="pfb-s"><i style="width:${Math.max(0, Math.min(100, (st || 0) * 100))}%"></i><u style="left:${t.stockTarget * 100}%"></u></span>
      <span class="dt4-v">${!pos.length ? "Building its first portfolio" : `${share(st)} stocks, ${share(1 - st)} T-bills and cash`}<small class="dt4-m"> · target ${Math.round(t.stockTarget * 100)}/${Math.round(100 - t.stockTarget * 100)}${off && pos.length ? ", rebalancing" : ""}</small></span>
      <span class="dt4-s"><span><small>Return</small><b class="${on ? tone(t.ret) : ""}">${on ? pct(t.ret) : "—"}</b></span><span><small>S&amp;P 500</small><b>${pct(t.spxRet)}</b></span></span></summary>
      <div class="dt4-b"><div><h4>How it trades</h4><p>${esc(t.summary)}</p><ul>${(t.rules || []).map((r) => `<li>${esc(r)}</li>`).join("")}</ul><p class="dim">${esc(t.caveat)}</p></div>
      <div><h4>Start it from one of your portfolios</h4>${pfs.length ? `<p>Copies the holdings at live prices and restarts this bot's record. Your own portfolio stays as it is.</p><div class="pfb-l"><select data-pick="${esc(t.id)}" data-k="s-${esc(t.id)}" aria-label="Portfolio to copy into ${esc(t.name)}">${pfs.map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select><button type="button" class="btn" data-copy="${esc(t.id)}" data-k="c-${esc(t.id)}" ${busy ? "disabled" : ""}>${busy === t.id ? "Copying…" : sure === t.id ? "Erase its record and copy" : "Copy into bot"}</button></div>` : "<p>Add holdings to a portfolio first.</p>"}${msg[t.id] ? `<p role="status">${esc(msg[t.id])}</p>` : ""}
        ${t.error ? `<p class="down">${esc(t.error)}</p>` : ""}<p class="dim">Trading costs so far ${money(t.costs, 2)}${t.dividends ? ` · dividends ${money(t.dividends, 2)}` : ""} · S&amp;P 500 at the same stock share ${pct(t.mixRet)}</p></div>
      <div style="grid-column:1/-1"><h4>Holdings</h4>${pos.length ? `<div class="dt4-w"><table><thead><tr><th>Holding</th><th>Share</th><th>Value</th><th>Entry</th><th>Now</th><th>P&amp;L</th></tr></thead><tbody>${pos.map((p) => `<tr><td>${esc(p.sym)}${p.safe ? " (T-bills or bonds)" : ""}</td><td>${share(p.weight)}</td><td>${money(p.value)}</td><td>${money(p.entry, 2)}</td><td>${money(p.price, 2)}</td><td class="${tone(p.pnl)}">${money(p.pnl)}</td></tr>`).join("")}</tbody></table></div>` : "<p>In cash until its first scan and the next live prices.</p>"}${t.stale ? '<p class="dim">A live price is missing; the last real one is shown.</p>' : ""}</div>
      <div style="grid-column:1/-1"><h4>Recent trades</h4>${log.length ? `<div class="dt4-w"><table><thead><tr><th>Time (ET)</th><th>Action</th><th>Shares</th><th>Price</th><th>Result</th><th style="text-align:left">Why</th></tr></thead><tbody>${log.map((x) => `<tr><td>${stamp(x.t)}</td><td>${esc(x.side)} ${esc(x.sym)}</td><td>${x.shares.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td><td>${money(x.price, 2)}</td><td class="${tone(x.pnl)}">${x.pnl != null ? money(x.pnl, 2) : ""}</td><td style="text-align:left;white-space:normal;min-width:220px">${esc(x.why)}</td></tr>`).join("")}</tbody></table></div>` : "<p>None yet.</p>"}</div></div></details>`;
  }
  function drawBots() {
    if (!pfTab || (document.activeElement && document.activeElement.tagName === "SELECT" && pBox.contains(document.activeElement))) return; // don't close an open menu
    const list = ((bots && bots.traders) || []).filter((t) => t.desk === "portfolio"), s = bots && bots.scan, r = bots && bots.review;
    const line = botsErr ? "Updating is delayed; these are the last figures received." : !bots ? "Loading…" : `${bots.session ? `${esc(bots.session)} session, trading now` : "Trading is paused"}${s && s.scanned ? ` · ${s.scanned} stocks ranked ${ago(s.at)}` : " · first scan is under way"}`;
    put(pBox, `<div class="dt4-h"><h3>Portfolio bots</h3><p role="status">${line}</p></div>${list.length ? `<div class="dt4-g">${list.map(card).join("")}</div>` : ""}${bots && bots.fault ? `<p class="dt4-f down">Last check had a problem: ${esc(bots.fault)}</p>` : ""}
      ${r ? `<p class="dt4-f"><b>Review of ${esc(r.day)}:</b> ${r.lines.map(esc).join(". ")}.</p>` : ""}<p class="dt4-f">Paper money only: these bots can't touch a real account. Returns include open positions, trading costs, interest on idle cash and dividends (T-bill income too), and the S&amp;P 500 includes its dividends. Their rules are new and untested on past prices.</p>`);
  }
  pBox.addEventListener("toggle", (e) => { const id = e.target.dataset?.id; if (id) e.target.open ? open.add(id) : open.delete(id); }, true);
  pBox.addEventListener("change", (e) => { const id = e.target.dataset?.pick; if (id) { picked[id] = e.target.value; sure = null; e.target.blur(); drawBots(); } });
  pBox.addEventListener("click", async (e) => {
    const id = e.target.closest("[data-copy]")?.dataset.copy; if (!id || busy) return; const t = bots.traders.find((x) => x.id === id), pf = mine().find((p) => p.id === (picked[id] || (guess(id) || mine()[0] || {}).id)); if (!pf) return;
    if (t.trades > 0 && sure !== id) { sure = id; msg[id] = `This erases the bot's ${t.trades} trades so far. Press again to go ahead.`; return drawBots(); }
    sure = null; busy = id; msg[id] = ""; drawBots();
    try { const r = await fetch("/api/auto-bots/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ bot: id, name: pf.name, holdings: pf.holdings.map((h) => ({ symbol: h.symbol, shares: h.shares })) }) }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
      msg[id] = `Copied ${j.copied} holding${j.copied === 1 ? "" : "s"} worth ${money(j.start)}.${j.left.length ? ` Left out: ${j.left.join(", ")} (only U.S. stocks and funds with a live price).` : ""}`; }
    catch (err) { msg[id] = `Couldn't copy: ${err.message}`; }
    busy = null; loadBots();
  });
  async function loadBots() { try { bots = await get("/api/auto-bots"); botsErr = false; } catch { botsErr = true; } drawBots(); }

  const seen = (el) => el && el.offsetParent !== null && !document.hidden; let nAt = 0, pAt = 0;
  setInterval(() => { const t = Date.now(); if (seen(nBox) && t - nAt > 10_000) { nAt = t; loadNews(); } if (seen(pBox) && t - pAt > 10_000) { pAt = t; loadBots(); } }, 500);
  drawNews(); drawBots();
})();
