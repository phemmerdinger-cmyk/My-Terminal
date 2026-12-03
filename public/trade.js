/* MD Trade: the full-screen My Trader page (/trade). Same $30,000 paper account and house rules as the AI Lab tab:
 * orders go to /api/mytrader/order (fills at a fresh quote after the order + modeled costs), nothing is simulated here.
 * Chart: Lightweight Charts (TradingView's open-source library) with candles, volume, SMA/EMA/VWAP overlays, an RSI pane
 * and simple drawings. Watchlist, layout and drawings are saved in the personal store (MDDesk "prefs".trade). */
(function () {
  "use strict";
  const T = window.MDTrade, LC = window.LightweightCharts, $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cls = (n) => (n > 0 ? "up" : n < 0 ? "down" : "dim");
  const IND = [["ext", "EXT"], ["vol", "VOL"], ["sma20", "SMA20"], ["sma50", "SMA50"], ["ema9", "EMA9"], ["vwap", "VWAP"], ["rsi", "RSI"]];
  const COLORS = { sma20: "#ffb340", sma50: "#4aa3ff", ema9: "#e46cff", vwap: "#d9d9d9", trend: "#ff991f", hline: "#ff991f" };
  const DEF = { sym: "SPY", tf: "5m", ind: { ext: false, vol: true, sma20: true, sma50: false, ema9: false, vwap: true, rsi: true },
    watch: ["SPY", "QQQ", "IWM", "DIA", "AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA"], draw: {} };

  // ---- saved layout (personal store when available, else this browser)
  const store = {
    get() { try { const p = window.MDDesk ? window.MDDesk.get("prefs", {}) : JSON.parse(localStorage.getItem("md_trade") || "{}"); return { ...DEF, ...(p && p.trade || (window.MDDesk ? {} : p)) }; } catch { return { ...DEF }; } },
    set(v) { try { if (window.MDDesk) { const p = window.MDDesk.get("prefs", {}) || {}; window.MDDesk.set("prefs", { ...p, trade: v }); } else localStorage.setItem("md_trade", JSON.stringify(v)); } catch {} },
  };
  const S = { ...store.get(), tool: "cross", side: "BUY", mode: "shares", review: false, busy: false, tab: "pos", candles: [], acct: null, quotes: {}, pend: null, lines: {} };
  S.ind = { ...DEF.ind, ...S.ind }; S.draw = S.draw || {};
  const save = () => store.set({ sym: S.sym, tf: S.tf, ind: S.ind, watch: S.watch, draw: S.draw });

  async function api(path, opts) {
    const r = await fetch(path, { credentials: "same-origin", cache: "no-store", ...opts });
    if (r.status === 401) { location.href = "/login"; throw new Error("Signed out"); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
    return j;
  }

  // ---- clock
  const nyFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  setInterval(() => { $("clock").textContent = nyFmt.format(new Date()); }, 1000);

  // ---- charts (New York time on the axis and crosshair)
  const nyTime = (t, withDate) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", ...(withDate ? { month: "short", day: "numeric" } : {}), hour: "numeric", minute: "2-digit" });
  const nyDate = (t) => new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "2-digit" });
  const base = (el) => LC.createChart(el, {
    autoSize: true, layout: { background: { type: "solid", color: "#050505" }, textColor: "#8a8a8a", fontFamily: "ui-monospace,Menlo,Consolas,monospace", fontSize: 11 },
    grid: { vertLines: { color: "#141414" }, horzLines: { color: "#141414" } },
    crosshair: { mode: LC.CrosshairMode.Normal, vertLine: { color: "#ff991f66", labelBackgroundColor: "#ff991f" }, horzLine: { color: "#ff991f66", labelBackgroundColor: "#ff991f" } },
    rightPriceScale: { borderColor: "#232323" }, timeScale: { borderColor: "#232323", timeVisible: true, secondsVisible: false },
    localization: { timeFormatter: (t) => (T.TIMEFRAMES[S.tf].intraday ? nyTime(t, true) : nyDate(t)) },
  });
  const main = base($("chartMain")), sub = base($("chartRsi"));
  main.applyOptions({ timeScale: { tickMarkFormatter: (t) => (T.TIMEFRAMES[S.tf].intraday ? nyTime(t) : nyDate(t)) } });
  sub.applyOptions({ timeScale: { visible: false } });
  const candle = main.addCandlestickSeries({ upColor: "#21c37a", downColor: "#ff5c5c", borderVisible: false, wickUpColor: "#21c37a", wickDownColor: "#ff5c5c" });
  const volume = main.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
  main.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  const over = {}; for (const k of ["sma20", "sma50", "ema9", "vwap"]) over[k] = main.addLineSeries({ color: COLORS[k], lineWidth: k === "vwap" ? 1 : 2, lineStyle: k === "vwap" ? 2 : 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
  const rsiS = sub.addLineSeries({ color: "#ffb340", lineWidth: 1.5, priceLineVisible: false });
  for (const lv of [70, 30]) rsiS.createPriceLine({ price: lv, color: "#444", lineWidth: 1, lineStyle: 2, axisLabelVisible: true });
  // keep the RSI pane scrolled with the main chart
  let syncing = false;
  main.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (syncing || !r) return; syncing = true; sub.timeScale().setVisibleLogicalRange(r); syncing = false; });
  sub.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (syncing || !r) return; syncing = true; main.timeScale().setVisibleLogicalRange(r); syncing = false; });

  // ---- legend (OHLC + volume under the crosshair, else the last bar)
  function legend(c) {
    const q = S.quotes[S.sym], nm = q && q.name ? q.name : "";
    const bar = c || S.candles[S.candles.length - 1], prev = bar ? S.candles[S.candles.indexOf(bar) - 1] : null;
    const ch = bar && prev ? (bar.close / prev.close - 1) * 100 : null;
    $("legend").innerHTML = `<span class="sym">${esc(S.sym)}</span><span class="nm">${esc(nm)} · ${S.tf}</span>` + (bar ? `<span><i>O</i> ${T.num(bar.open)}</span><span><i>H</i> ${T.num(bar.high)}</span><span><i>L</i> ${T.num(bar.low)}</span><span><i>C</i> <b class="${cls(ch)}">${T.num(bar.close)}</b></span>${ch != null ? `<span class="${cls(ch)}">${T.pct(ch)}</span>` : ""}<span><i>V</i> ${T.vol(bar.volume)}</span>${bar.ext ? `<span class="amb">${bar.ext === "pre" ? "PRE-MARKET" : "AFTER HOURS"}</span>` : ""}` : "");
  }
  main.subscribeCrosshairMove((p) => { if (!p || !p.time) return legend(null); legend(S.candles.find((c) => c.time === p.time) || null); });

  // ---- indicators
  function drawIndicators() {
    const c = S.candles, cl = c.map((x) => x.close);
    volume.setData(S.ind.vol ? c.map((x) => ({ time: x.time, value: x.volume, color: x.close >= x.open ? "#21c37a55" : "#ff5c5c55" })) : []);
    over.sma20.setData(S.ind.sma20 ? T.line(c, T.sma(cl, 20)) : []); over.sma50.setData(S.ind.sma50 ? T.line(c, T.sma(cl, 50)) : []);
    over.ema9.setData(S.ind.ema9 ? T.line(c, T.ema(cl, 9)) : []);
    over.vwap.setData(S.ind.vwap && T.TIMEFRAMES[S.tf].intraday ? T.line(c, T.vwap(c)) : []);
    rsiS.setData(S.ind.rsi ? T.line(c, T.rsi(cl, 14)) : []); $("chartRsi").classList.toggle("off", !S.ind.rsi);
  }

  // ---- drawings (saved per symbol)
  function drawLines() {
    for (const pl of S.lines.price || []) candle.removePriceLine(pl);
    for (const ls of S.lines.trend || []) main.removeSeries(ls);
    S.lines = { price: [], trend: [] };
    for (const d of S.draw[S.sym] || []) {
      if (d.type === "h") S.lines.price.push(candle.createPriceLine({ price: d.price, color: COLORS.hline, lineWidth: 1, lineStyle: 0, axisLabelVisible: true, title: "" }));
      if (d.type === "t" && d.a.time !== d.b.time) {
        const s = main.addLineSeries({ color: COLORS.trend, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        s.setData([d.a, d.b].sort((x, y) => x.time - y.time).map((p) => ({ time: p.time, value: p.price }))); S.lines.trend.push(s);
      }
    }
  }
  main.subscribeClick((p) => {
    if (!p || !p.point || S.tool === "cross") return;
    const price = candle.coordinateToPrice(p.point.y); if (price == null) return;
    const list = (S.draw[S.sym] = S.draw[S.sym] || []);
    if (S.tool === "hline") { list.push({ type: "h", price: +price.toFixed(4) }); setTool("cross"); }
    else if (S.tool === "trend" && p.time) {
      if (!S.pend) { S.pend = { time: p.time, price }; $("chartMsg").hidden = true; return; }
      list.push({ type: "t", a: S.pend, b: { time: p.time, price } }); S.pend = null; setTool("cross");
    }
    save(); drawLines();
  });
  function setTool(t) {
    if (t === "clear") { delete S.draw[S.sym]; save(); drawLines(); t = "cross"; }
    if (t === "fit") { main.timeScale().fitContent(); t = "cross"; }
    S.tool = t; S.pend = null;
    document.querySelectorAll("#tools [data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
  }
  $("tools").onclick = (e) => { const b = e.target.closest("[data-tool]"); if (b) setTool(b.dataset.tool); };

  // ---- data
  let loadSeq = 0;
  async function loadChart(fit = true) {
    const seq = ++loadSeq, tf = T.TIMEFRAMES[S.tf], msg = $("chartMsg");
    if (fit) { msg.hidden = false; msg.textContent = `Loading ${S.sym} ${S.tf}…`; }
    try {
      const h = await api(`/api/history?symbol=${encodeURIComponent(S.sym)}&range=${tf.range}&interval=${tf.interval}${tf.intraday && S.ind.ext ? "&ext=1" : ""}`);
      if (seq !== loadSeq) return;
      const c = (h.candles || []).filter((x) => [x.open, x.high, x.low, x.close].every(Number.isFinite)).sort((a, b) => a.time - b.time)
        .filter((x, i, a) => !i || x.time !== a[i - 1].time);
      if (!c.length) { msg.hidden = false; msg.textContent = `No chart data for ${S.sym} (unavailable).`; S.candles = []; candle.setData([]); drawIndicators(); legend(null); return; }
      S.candles = c; candle.setData(c); drawIndicators(); drawLines(); legend(null);
      if (fit) { const n = c.length; main.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 160), to: n + 6 }); }
      msg.hidden = true;
    } catch (e) { if (seq !== loadSeq) return; msg.hidden = false; msg.textContent = `Chart unavailable: ${e.message}`; }
  }
  async function loadQuotes() {
    const syms = [...new Set([S.sym, ...S.watch, ...((S.acct && S.acct.positions) || []).map((p) => p.sym)])].slice(0, 60);
    try { const j = await api(`/api/quotes?symbols=${encodeURIComponent(syms.join(","))}`); S.quotes = { ...S.quotes, ...j.quotes }; } catch {}
    renderWatch(); renderQuote(); renderEst(); legend(null);
  }
  async function loadAcct() {
    try { S.acct = await api("/api/mytrader"); } catch (e) { $("status").textContent = "Account unavailable: " + e.message; return; }
    renderAcct(); renderEst();
  }

  // ---- symbol change
  function setSym(sym) {
    const s = T.cleanSym(sym); if (!s) return;
    S.sym = s; save(); $("cmd").value = ""; $("tSym").value = s; S.review = false; renderTicket(); renderWatch();
    loadChart(true); loadQuotes();
  }

  // ---- command line with suggestions
  let sugT = 0, sugIx = -1, sugList = [];
  $("cmd").addEventListener("input", () => {
    clearTimeout(sugT); const q = $("cmd").value.trim(); if (q.length < 1) { $("sugg").hidden = true; return; }
    sugT = setTimeout(async () => {
      try { const j = await api(`/api/search?q=${encodeURIComponent(q)}`); sugList = (j.results || []).slice(0, 8); } catch { sugList = []; }
      sugIx = -1; $("sugg").innerHTML = sugList.map((r, i) => `<button type="button" data-i="${i}"><b>${esc(r.symbol)}</b><span>${esc(r.name || "")}</span><span class="dim">${esc(r.exchange || r.exchDisp || "")}</span></button>`).join("");
      $("sugg").hidden = !sugList.length;
    }, 220);
  });
  $("cmd").addEventListener("keydown", (e) => {
    if ($("sugg").hidden || !sugList.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sugIx = (sugIx + (e.key === "ArrowDown" ? 1 : -1) + sugList.length) % sugList.length; [...$("sugg").children].forEach((b, i) => b.classList.toggle("on", i === sugIx)); }
    if (e.key === "Escape") $("sugg").hidden = true;
  });
  $("sugg").onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) { $("sugg").hidden = true; setSym(sugList[+b.dataset.i].symbol); } };
  $("cmdForm").onsubmit = (e) => { e.preventDefault(); $("sugg").hidden = true; setSym(sugIx >= 0 && sugList[sugIx] ? sugList[sugIx].symbol : $("cmd").value); };
  document.addEventListener("keydown", (e) => { // type anywhere to jump to the command line, like a terminal
    if (e.target.closest("input,textarea") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[a-zA-Z]$/.test(e.key)) { $("cmd").focus(); }
    if (e.key === "Escape") setTool("cross");
  });

  // ---- bars: timeframe + indicators
  $("tfBar").innerHTML = Object.keys(T.TIMEFRAMES).map((k) => `<button data-tf="${k}">${k}</button>`).join("");
  $("indBar").innerHTML = IND.map(([k, l]) => `<button data-ind="${k}">${l}</button>`).join("");
  const markBars = () => { document.querySelectorAll("[data-tf]").forEach((b) => b.classList.toggle("on", b.dataset.tf === S.tf)); document.querySelectorAll("[data-ind]").forEach((b) => b.classList.toggle("on", !!S.ind[b.dataset.ind])); };
  $("tfBar").onclick = (e) => { const b = e.target.closest("[data-tf]"); if (!b) return; S.tf = b.dataset.tf; save(); markBars(); loadChart(true); };
  $("indBar").onclick = (e) => { const b = e.target.closest("[data-ind]"); if (!b) return; S.ind[b.dataset.ind] = !S.ind[b.dataset.ind]; save(); markBars(); if (b.dataset.ind === "ext") loadChart(true); else drawIndicators(); };

  // ---- watchlist
  function renderWatch() {
    $("watch").innerHTML = S.watch.map((s) => { const q = S.quotes[s], ok = q && !q.error && q.price > 0;
      return `<tr data-w="${esc(s)}" class="${s === S.sym ? "on" : ""}"><td>${esc(s)}</td><td>${ok ? T.num(q.price) : '<span class="dim">—</span>'}</td><td class="${ok ? cls(q.changePct) : "dim"}">${ok && q.changePct != null ? T.pct(q.changePct) : "—"}</td><td class="x" data-del="${esc(s)}" title="Remove">✕</td></tr>`; }).join("");
  }
  $("watch").onclick = (e) => {
    const d = e.target.closest("[data-del]"); if (d) { S.watch = S.watch.filter((x) => x !== d.dataset.del); save(); renderWatch(); return; }
    const r = e.target.closest("[data-w]"); if (r) setSym(r.dataset.w);
  };
  $("wAdd").onclick = () => { if (!S.watch.includes(S.sym)) { S.watch.push(S.sym); save(); renderWatch(); } };

  // ---- quote panel
  function renderQuote() {
    const q = S.quotes[S.sym];
    if (!q || q.error || !(q.price > 0)) { $("quote").innerHTML = `<h3>QUOTE · ${esc(S.sym)}</h3><div class="tr-q dim">Quote unavailable.</div>`; return; }
    const chg = q.prevClose ? q.price - q.prevClose : null;
    $("quote").innerHTML = `<h3>QUOTE · ${esc(S.sym)}</h3><div class="tr-q"><div class="nm">${esc(q.name || "")}</div>
      <div class="big"><b>${T.num(q.price)}</b><span class="${cls(chg)}">${chg == null ? "" : (chg >= 0 ? "+" : "−") + T.num(Math.abs(chg))} ${T.pct(q.changePct)}</span></div>
      <dl><dt>OPEN</dt><dd>${T.num(q.open ?? q.regularMarketOpen)}</dd><dt>PREV</dt><dd>${T.num(q.prevClose)}</dd>
      <dt>HIGH</dt><dd>${T.num(q.dayHigh)}</dd><dt>LOW</dt><dd>${T.num(q.dayLow)}</dd>
      <dt>VOL</dt><dd>${T.vol(q.volume)}</dd><dt>AS OF</dt><dd>${q.marketTime ? nyTime(q.marketTime > 1e12 ? q.marketTime / 1000 : q.marketTime) : "—"}</dd></dl></div>`;
  }

  // ---- order ticket (REVIEW → PLACE, same server rules as the AI Lab ticket)
  const held = () => { const p = S.acct && S.acct.positions.find((x) => x.sym === $("tSym").value.trim().toUpperCase()); return p ? p.shares : 0; };
  function renderTicket() {
    document.querySelectorAll("#sides [data-s]").forEach((b) => b.classList.toggle("on", b.dataset.s === S.side));
    document.querySelectorAll("#modes [data-m]").forEach((b) => b.classList.toggle("on", b.dataset.m === S.mode));
    const allOk = S.side === "SELL" || S.side === "COVER"; if (!allOk && S.mode === "all") S.mode = "shares";
    document.querySelector('#modes [data-m="all"]').disabled = !allOk;
    $("qtyWrap").style.display = S.mode === "all" ? "none" : ""; $("qtyLab").textContent = S.mode === "amount" ? "$ AMT" : "QTY";
    const g = $("tGo"); g.textContent = S.busy ? "SENDING…" : S.review ? `PLACE ${S.side}` : "REVIEW"; g.disabled = S.busy;
    g.className = "tr-submit" + (S.review ? " place" + (S.side === "SELL" || S.side === "SHORT" ? " s" : "") : "");
    renderEst();
  }
  function renderEst() {
    const sym = $("tSym").value.trim().toUpperCase(), q = S.quotes[sym], price = q && !q.error ? q.price : null, cost = S.acct ? S.acct.rules.cost : 0;
    const e = T.estimate({ side: S.side, mode: S.mode, qty: $("tQty").value, price, cost, held: held() });
    const bp = S.acct ? S.acct.buyingPower ?? S.acct.cash : null;
    $("est").innerHTML = !sym ? "Pick a symbol" : e.ok ? `≈ <b>${T.num(e.shares, e.shares % 1 ? 4 : 0)}</b> sh × ${T.num(price)} = <b>${T.usd(e.value)}</b><br>+ modeled costs ${T.usd(e.fees)} · buying power ${T.usd(bp, 0)}${held() ? ` · you hold ${T.num(held(), held() % 1 ? 4 : 0)}` : ""}` : `<span class="dim">${esc(e.why)}</span>`;
  }
  $("sides").onclick = (e) => { const b = e.target.closest("[data-s]"); if (!b) return; S.side = b.dataset.s; S.review = false; renderTicket(); };
  $("modes").onclick = (e) => { const b = e.target.closest("[data-m]"); if (!b || b.disabled) return; S.mode = b.dataset.m; S.review = false; renderTicket(); };
  for (const id of ["tSym", "tQty"]) $(id).addEventListener("input", () => { S.review = false; renderTicket(); if (id === "tSym") { const s = T.cleanSym($("tSym").value); if (s && !S.quotes[s]) { clearTimeout(S.qT); S.qT = setTimeout(async () => { try { const j = await api(`/api/quotes?symbols=${s}`); Object.assign(S.quotes, j.quotes); renderEst(); } catch {} }, 400); } } });
  $("ticket").onsubmit = async (e) => {
    e.preventDefault(); const sym = T.cleanSym($("tSym").value); if (!sym) { $("tMsg").innerHTML = '<span class="down">Enter a symbol</span>'; return; }
    if (!S.review) { const q = S.quotes[sym], ok = T.estimate({ side: S.side, mode: S.mode, qty: $("tQty").value, price: q && q.price, cost: 0, held: held() });
      if (!ok.ok && q && q.price) { $("tMsg").innerHTML = `<span class="down">${esc(ok.why)}</span>`; return; }
      S.review = true; $("tMsg").innerHTML = `<span class="amb">Review: ${S.side} ${S.mode === "all" ? "whole position" : S.mode === "amount" ? T.usd(+$("tQty").value) : $("tQty").value + " sh"} of ${esc(sym)} at the next fresh quote. Click PLACE to send.</span>`; renderTicket(); return; }
    const body = { side: S.side, sym, note: "MD Trade" }; if (S.mode === "all") body.all = true; else body[S.mode] = +$("tQty").value;
    S.busy = true; renderTicket();
    try {
      const r = await api("/api/mytrader/order", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      $("tMsg").innerHTML = r.filled ? `<span class="up">FILLED</span> ${esc(r.trade.side)} ${T.num(r.trade.shares, r.trade.shares % 1 ? 4 : 0)} ${esc(r.trade.sym)} @ ${T.num(r.trade.price)} (${T.usd(r.trade.amount)})${r.trade.pnl != null ? ` · <span class="${cls(r.trade.pnl)}">${T.usd(r.trade.pnl)}</span>` : ""}`
        : `<span class="amb">QUEUED</span> ${esc(r.why || r.message || "Waiting for the first fresh quote after your order")}`;
      $("tQty").value = "";
    } catch (err) { $("tMsg").innerHTML = `<span class="down">${esc(err.message || "Order failed")}</span>`; }
    S.busy = false; S.review = false; renderTicket(); await loadAcct(); loadQuotes();
  };

  // ---- account panel + status bar
  function renderAcct() {
    const d = S.acct; if (!d) return;
    const ret = d.value / d.startValue - 1, spx = d.spx0 && d.spxNow ? d.spxNow / d.spx0 - 1 : null;
    $("mkt").textContent = d.marketOpen ? "● MARKET OPEN" : "● MARKET CLOSED"; $("mkt").className = "tr-mkt " + (d.marketOpen ? "open" : "closed");
    $("status").innerHTML = `<span>ACCT ${T.usd(d.value, 0)}</span><span class="${ret >= 0 ? "pos" : "neg"}">P&amp;L ${T.usd(d.value - d.startValue, 0)} (${T.pct(ret * 100)})</span>`
      + (spx != null ? `<span>S&amp;P ${T.pct(spx * 100)}</span><span class="${ret - spx >= 0 ? "pos" : "neg"}">VS S&amp;P ${T.pct((ret - spx) * 100)}</span>` : "<span>S&amp;P race starts with your first trade</span>")
      + `<span>BUYING POWER ${T.usd(d.buyingPower ?? d.cash, 0)}</span><span>${d.positions.length} POS · ${d.pending.length} ORD</span><span style="margin-left:auto">PAPER MONEY · ${(d.rules.cost * 1e4).toFixed(1)} BPS COSTS</span>`;
    renderTab();
  }
  const when = (t) => (t ? new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
  const sh = (n) => T.num(n, n % 1 ? 4 : 0);
  function renderTab() {
    const d = S.acct; document.querySelectorAll("#tabs [data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === S.tab)); if (!d) return;
    let h = "";
    if (S.tab === "pos") h = d.positions.length ? `<table><thead><tr><th>SYMBOL</th><th>SIDE</th><th>SHARES</th><th>AVG</th><th>LAST</th><th>VALUE</th><th>TODAY</th><th>P&amp;L</th><th>WEIGHT</th><th></th></tr></thead><tbody>${d.positions.map((p) => `<tr><td class="sym" data-go="${esc(p.sym)}">${esc(p.sym)}</td><td class="${p.dir === "short" ? "down" : "up"}">${p.dir === "short" ? "SHORT" : "LONG"}</td><td>${sh(p.shares)}</td><td>${T.num(p.cost)}</td><td>${p.priced ? T.num(p.price) : '<span class="dim">unavailable</span>'}</td><td>${T.usd(p.value, 0)}</td><td class="${cls(p.dayPct)}">${T.pct(p.dayPct)}</td><td class="${cls(p.pnl)}">${T.usd(p.pnl, 0)}</td><td>${p.weight != null ? (p.weight * 100).toFixed(1) + "%" : "—"}</td><td><button class="act" data-close="${esc(p.sym)}" data-side="${p.dir === "short" ? "COVER" : "SELL"}">${p.dir === "short" ? "COVER" : "CLOSE"}</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty">No open positions. Pick a symbol and use the order ticket.</div>`;
    if (S.tab === "ord") h = d.pending.length ? `<table><thead><tr><th>PLACED</th><th>SIDE</th><th>SYMBOL</th><th>SIZE</th><th class="l">NOTE</th><th></th></tr></thead><tbody>${d.pending.map((o) => `<tr><td>${when(o.at)}</td><td class="${o.side === "BUY" || o.side === "COVER" ? "up" : "down"}">${esc(o.side)}</td><td class="sym" data-go="${esc(o.sym)}">${esc(o.sym)}</td><td>${o.all ? "ALL" : o.shares != null ? sh(o.shares) + " sh" : T.usd(o.amount, 0)}</td><td class="l why">${esc(o.note || o.why || "")}</td><td><button class="act" data-cancel="${esc(o.id)}">CANCEL</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty">No waiting orders. Orders outside market hours wait here for the first fresh quote.</div>`;
    if (S.tab === "hist") h = d.trades.length ? `<table><thead><tr><th>TIME</th><th>ACTION</th><th>SYMBOL</th><th>SHARES</th><th>FILL</th><th>AMOUNT</th><th>RESULT</th><th class="l">WHY</th></tr></thead><tbody>${d.trades.slice(0, 200).map((t) => `<tr><td>${when(t.t)}</td><td class="${t.side === "BUY" || t.side === "COVER" ? "up" : t.side === "SELL" || t.side === "SHORT" ? "down" : "dim"}">${esc(t.side)}</td><td class="sym" data-go="${esc(t.sym)}">${esc(t.sym)}</td><td>${t.shares != null ? sh(t.shares) : "—"}</td><td>${T.num(t.price)}</td><td>${T.usd(t.amount)}</td><td class="${cls(t.pnl)}">${t.pnl != null ? T.usd(t.pnl) : ""}</td><td class="l why">${esc(t.why || t.note || "")}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">No trades yet.</div>`;
    if (S.tab === "acct") { const s = d.stats || {};
      h = `<div class="tr-acct">${[["ACCOUNT VALUE", T.usd(d.value, 0)], ["START", T.usd(d.startValue, 0)], ["CASH", T.usd(d.cash, 0)], ["BUYING POWER", T.usd(d.buyingPower ?? d.cash, 0)], ["CLOSED TRADES", String(s.closed || 0)], ["WIN RATE", s.winRate != null ? Math.round(s.winRate * 100) + "%" : "—"], ["REALIZED P&L", T.usd(s.realized, 0)], ["COSTS PAID", T.usd((s.costs || 0) + (s.borrow || 0), 0)]].map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join("")}</div>
      <div class="tr-rules">Paper money, same rules as the bots: fills at a live quote no more than ${Math.round(d.rules.maxQuoteAge / 60000)} min old (otherwise the first fresh quote after your order), ${(d.rules.cost * 1e4).toFixed(1)} bps modeled costs per side, shorts reserve 2× their value with a ${(d.rules.borrowYr * 100).toFixed(0)}%/yr borrow fee and an automatic buy-back ${Math.round(d.rules.shortStop * 100)}% above entry.${d.durable ? "" : ' <span class="down">Not saved between server restarts.</span>'}</div>`; }
    $("tab").innerHTML = h;
  }
  $("tabs").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) { S.tab = b.dataset.t; renderTab(); } };
  $("tab").onclick = async (e) => {
    const g = e.target.closest("[data-go]"); if (g) return setSym(g.dataset.go);
    const c = e.target.closest("[data-close]"); if (c) { $("tSym").value = c.dataset.close; S.side = c.dataset.side; S.mode = "all"; S.review = false; renderTicket(); $("tMsg").innerHTML = '<span class="amb">Ticket set to close the whole position. Click REVIEW, then PLACE.</span>'; return; }
    const x = e.target.closest("[data-cancel]"); if (x) { x.disabled = true; try { await api("/api/mytrader/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: x.dataset.cancel }) }); } catch (err) { alert(err.message); } loadAcct(); }
  };

  // ---- start + live refresh
  $("tSym").value = S.sym; markBars(); renderTicket(); renderWatch();
  loadChart(true); loadAcct().then(loadQuotes);
  if (window.MDDesk && window.MDDesk.on) window.MDDesk.on((sec) => { if (sec === "prefs" && !S.busy) { const v = store.get(); S.watch = v.watch; S.draw = v.draw || {}; renderWatch(); drawLines(); } });
  setInterval(() => { if (!document.hidden) loadQuotes(); }, 15_000);
  setInterval(() => { if (!document.hidden) loadAcct(); }, 20_000);
  setInterval(() => { if (!document.hidden && T.TIMEFRAMES[S.tf].intraday) loadChart(false); }, 45_000);
})();
