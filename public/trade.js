/* Trade Desk (/trade): the full-screen My Trader page. Same $30,000 paper account and house rules as the AI Lab tab:
 * orders → /api/mytrader/order, stop loss / take profit → /api/mytrader/brackets, cancel → /api/mytrader/cancel.
 * Fills happen on the server at a fresh quote plus modeled costs; this page never simulates a fill.
 * Chart: Lightweight Charts (TradingView's open-source library). Markets panel: categories from MDTrade.CATALOG plus a
 * worldwide search; Sell / Buy show the account's own fill prices (last ∓ modeled cost), since the feed has no bid/ask.
 * Layout, favorites and drawings are saved in the personal store (MDDesk "prefs".trade). */
(function () {
  "use strict";
  const T = window.MDTrade, TB = window.MDTickBars, Q = window.MDQuoteStream, J = window.MDJournalCore, I = window.MDInstruments, LC = window.LightweightCharts, $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cls = (n) => (n > 0 ? "up" : n < 0 ? "down" : "dim");
  // [key, plain name, color, what it means]
  const IND = [
    ["vol", "Volume", "#5d5d5d", "How many shares traded in each bar. Tall bars = lots of buying and selling."],
    ["sma9", "9-bar average", "#4aa3ff", "Average closing price of the last 9 bars (SMA 9). Shows the very short-term trend."],
    ["sma20", "20-bar average", "#ffb340", "Average of the last 20 bars (SMA 20). Price above it = short-term uptrend."],
    ["sma50", "50-bar average", "#e46cff", "Average of the last 50 bars (SMA 50). The bigger, slower trend."],
    ["ema9", "9-bar fast average", "#21c3c3", "Like the 9-bar average but weights the newest bars more (EMA 9), so it turns sooner."],
    ["vwap", "Average price paid today", "#d9d9d9", "VWAP: today's average price weighted by volume. Above it = buyers in control today. Intraday charts only."],
    ["rsi", "Momentum (RSI 14)", "#ffb340", "Lower panel, 0–100. Above 70 = rose fast, may be stretched. Below 30 = fell fast, may bounce."],
    ["sr", "Resistance & support", "#ffb340", "Dashed lines where the price turned back before. Resistance is above the price, support below. ×3 means it turned there three times. They describe the past; price can go straight through."],
    ["ext", "Pre-market & after-hours", "#7a7a7a", "Also show trading outside 9:30 AM–4 PM ET: pre-market, after-hours and, with Robinhood connected, overnight."],
  ];
  const INDN = Object.fromEntries(IND.map(([k, n]) => [k, n]));
  const TYPES = [["candle", "Candles", "🕯"], ["bar", "Bars", "┃"], ["line", "Line", "〰"], ["area", "Area", "◢"]];
  const RANGES = [["1d", "1m"], ["5d", "5m"], ["1M", "15m"], ["3M", "1H"], ["1y", "1D"], ["5y", "1W"], ["All", "1Mo"]];
  const DEF = { sym: "SPY", tf: "5m", ctype: "candle", scale: "auto", cat: "US ETFs", fav: ["SPY", "EURUSD=X", "BTC-USD", "GC=F"], panels: { markets: true, order: true, account: true }, scroll: false,
    ind: { vol: true, sma9: true, sma20: true, sma50: false, ema9: false, vwap: false, rsi: true, sr: true, ext: true }, draw: {} };

  // ---- saved layout (personal store when available, else this browser)
  const store = {
    get() { try { const p = window.MDDesk ? (window.MDDesk.get("prefs", {}) || {}).trade : JSON.parse(localStorage.getItem("md_trade") || "null"); return { ...DEF, ...(p || {}) }; } catch { return { ...DEF }; } },
    set(v) { try { if (window.MDDesk) { const p = window.MDDesk.get("prefs", {}) || {}; window.MDDesk.set("prefs", { ...p, trade: v }); } else localStorage.setItem("md_trade", JSON.stringify(v)); } catch {} },
  };
  const S = { ...store.get(), tool: "cross", pend: null, candles: [], quotes: {}, acct: null, rows: [], search: null, side: "BUY", mode: "shares", review: false, busy: false, edit: null, sl: { on: false, px: "" }, tp: { on: false, px: "" }, tab: "pos", undo: [], redo: [], lines: { price: [], trend: [], pos: [] } };
  S.ind = { ...DEF.ind, ...S.ind }; if (!S.all24) { S.ind.ext = true; S.all24 = true; } // owner's choice 2026-12-22: charts run around the clock (still switchable under Indicators)
  S.panels = { ...DEF.panels, ...S.panels }; S.draw = S.draw || {}; S.fav = S.fav || [];
  let watchedBot = null;
  const chartSymbol = () => watchedBot?.symbol || S.sym;
  if (!T.TIMEFRAMES[S.tf]) S.tf = "5m";
  S.scroll = true; // the page always scrolls (owner's choice: the SCROLL toggle was removed 2026-12-03)
  const save = () => store.set({ sym: S.sym, tf: S.tf, ctype: S.ctype, scale: S.scale, cat: S.cat, fav: S.fav, panels: S.panels, scroll: S.scroll, roomyV2: S.roomyV2, all24: S.all24, ind: S.ind, draw: S.draw, watch: S.watch });

  async function api(path, opts) {
    const r = await fetch(path, { credentials: "same-origin", cache: "no-store", ...opts });
    if (r.status === 401) { location.href = "/login"; throw new Error("Signed out"); }
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status); return j;
  }
  const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  // ---- instruments
  const inst = (sym) => { try { return I.normalize(sym); } catch { return { symbol: sym, displaySymbol: sym, assetClass: "stock" }; } };
  const disp = (sym) => { try { return I.displaySymbolOf(sym, I.assetClassOf(sym)); } catch { return sym; } };
  const dec = (sym, px) => { try { return I.decimals(inst(sym), px); } catch { return 2; } };
  const fpx = (sym, px) => (Number.isFinite(px) ? T.num(px, Math.max(2, dec(sym, px))) : "—");
  const badge = (sym) => { const a = inst(sym).assetClass || "stock", lab = { forex: "FX", crypto: "CRY", future: "FUT", index: "IDX", etf: "ETF", fund: "ETF", option: "OPT", stock: "STK", equity: "STK" }[a] || a.slice(0, 3).toUpperCase(); return `<span class="badge ${esc(a)}">${lab}</span>`; };
  const cost = () => (S.acct && S.acct.rules ? S.acct.rules.cost : 0.00075);
  // the account is in US dollars: foreign quotes convert at the live rate (1 ÷ USDxxx); forex pairs not quoted in USD are view-only
  const curOf = (sym) => { const q = S.quotes[sym]; return q && q.currency && q.currency !== "USD" ? q.currency : null; };
  const usdPer = (cur) => { const m = T.majorOf(cur); if (!m) return 1; const r = S.quotes["USD" + m.ccy + "=X"]; return r && r.price > 0 ? 1 / r.price : null; };
  const isFx = (sym) => inst(sym).assetClass === "forex" || (S.quotes[sym] && S.quotes[sym].instrumentType === "CURRENCY");
  const viewOnly = (sym) => inst(sym).assetClass === "index" || (isFx(sym) && !!curOf(sym));
  const usdOf = (sym, px) => { const c = curOf(sym); return c && !isFx(sym) ? T.usdPrice(px, c, usdPer(c)) : px; };
  // Everything tradable shows in US$. A foreign stock's local price converts at the live rate; forex pairs stay exchange
  // rates and indexes stay points (neither is a dollar price). fu = convert + format a LOCAL price; fq = format a price
  // that is ALREADY in US$ (account, fills).
  const foreign = (sym) => !!curOf(sym) && !isFx(sym) && inst(sym).assetClass !== "index";
  const fus = (v) => (Number.isFinite(v) ? T.num(v, Math.abs(v) < 1 ? 4 : 2) : "—");
  const fu = (sym, px) => (foreign(sym) ? fus(usdOf(sym, px)) : fpx(sym, px));
  const fq = (sym, v) => (foreign(sym) ? fus(v) : fpx(sym, v));
  const curTag = (sym) => { const c = curOf(sym); return c && !isFx(sym) ? ` <span class="dim" style="font-size:9.5px;font-weight:500" title="Shown in US$, converted from ${esc(c)} at the live rate">US$</span>` : ""; };

  // 8 PM–4 AM ET: the server adds the Robinhood 24 Hour Market print to US stock quotes (owner's login); the paper
  // account fills at it while it is fresh, so the ticket prices from it too
  // overnight session (8 PM–4 AM ET, Sun night–Fri morning): the chart refreshes about once a minute for new Robinhood bars
  let lastAuto = 0;
  const nightNow = () => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", weekday: "short", hour: "2-digit" }).formatToParts(new Date()).map((x) => [x.type, x.value])), h = +p.hour;
    return h >= 20 ? ["Sun", "Mon", "Tue", "Wed", "Thu"].includes(p.weekday) : h < 4 ? ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(p.weekday) : false; };
  const livePx = (q) => (q && q.overnight && q.overnight.fresh && q.overnight.price > 0 ? q.overnight.price : q && q.price);
  const nightTxt = (q) => { const o = q && q.overnight; if (!o) return ""; const t = new Date(o.marketTime).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
    return `<span class="amb" title="Robinhood 24 Hour Market, last trade ${t} ET${o.fresh ? "" : " (no trade in the last 15 minutes)"}">OVERNIGHT ${fpx(chartSymbol(), o.price)}${o.changePct != null ? ` (${T.pct(o.changePct)})` : ""} · ${t} ET</span>`; };
  // ---- clock + market status
  const nyFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  setInterval(() => { $("clock").textContent = nyFmt.format(new Date()) + " ET"; }, 1000);
  function renderStatus() {
    const q = S.quotes[chartSymbol()], el = $("mstat"); let code = null, label = "—";
    try { const st = I.marketStatus(inst(chartSymbol()), Date.now(), q && q.periods); code = st.code; label = st.label; } catch {}
    if (!code || code === "UNKNOWN") { const open = S.acct && S.acct.marketOpen; code = open ? "OPEN" : "CLOSED"; label = open ? "Open" : "Closed"; }
    if (q && q.overnight && !(code === "OPEN" || code === "LIVE")) { el.textContent = "● Overnight (Robinhood)" + (q.overnight.fresh ? "" : " · quiet"); el.className = "mstat night"; return; }
    const open = code === "OPEN" || code === "LIVE"; el.textContent = "● " + (open ? "Open" : String(label || code).replace(/^./, (c) => c.toUpperCase()).toLowerCase().replace(/^./, (c) => c.toUpperCase())); el.className = "mstat " + (open ? "open" : "closed");
  }

  // ---- chart (New York time on the axis)
  const nyT = (t, d) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", ...(d ? { month: "short", day: "numeric" } : {}), hour: "numeric", minute: "2-digit" });
  const nyS = (t) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", second: "2-digit" });
  const isLive = () => !!T.TIMEFRAMES[S.tf].live;
  const nyD = (t) => new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "2-digit" });
  const intraday = () => T.TIMEFRAMES[S.tf].intraday;
  const base = (el) => LC.createChart(el, {
    autoSize: true, layout: { background: { type: "solid", color: "#101010" }, textColor: "#8b8b8b", fontFamily: "ui-monospace,Menlo,Consolas,monospace", fontSize: 11 },
    grid: { vertLines: { color: "#181818" }, horzLines: { color: "#181818" } },
    crosshair: { mode: LC.CrosshairMode.Normal, vertLine: { color: "#ff991f66", labelBackgroundColor: "#ff991f" }, horzLine: { color: "#ff991f66", labelBackgroundColor: "#ff991f" } },
    rightPriceScale: { borderColor: "#222" }, timeScale: { borderColor: "#222", timeVisible: true, secondsVisible: false, rightOffset: 6 },
    localization: { timeFormatter: (t) => (isLive() ? nyS(t) : intraday() ? nyT(t, true) : nyD(t)), priceFormatter: (p) => (loadedChart?.usd ? fus(p) : fpx(chartSymbol(), p)) },
  });
  const main = base($("chartMain")), sub = base($("chartRsi"));
  main.applyOptions({ timeScale: { tickMarkFormatter: (t) => (intraday() ? nyT(t) : nyD(t)) } });
  sub.applyOptions({ timeScale: { visible: false } });
  let price = null, loadedChart = null, lastMarkers = "[]", lastBotEntry = null, tripSeries = [], lastTrips = "";
  function makePrice() {
    if (price) main.removeSeries(price);
    const o = { priceLineVisible: true, lastValueVisible: true };
    price = S.ctype === "bar" ? main.addBarSeries({ ...o, upColor: "#21c37a", downColor: "#ff5c5c" })
      : S.ctype === "line" ? main.addLineSeries({ ...o, color: "#ff991f", lineWidth: 2 })
      : S.ctype === "area" ? main.addAreaSeries({ ...o, lineColor: "#ff991f", topColor: "rgba(255,153,31,.28)", bottomColor: "rgba(255,153,31,0)", lineWidth: 2 })
      : main.addCandlestickSeries({ ...o, upColor: "#21c37a", downColor: "#ff5c5c", borderVisible: false, wickUpColor: "#21c37a", wickDownColor: "#ff5c5c" });
    S.lines = { price: [], trend: S.lines.trend, pos: [] };
    lastMarkers = "[]"; lastTrips = "";
    lastBotEntry = null;
  }
  makePrice();
  const volume = main.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
  main.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  main.priceScale("right").applyOptions({ scaleMargins: { top: 0.16, bottom: 0.1 } }); // keep candles clear of the legend
  const over = {}; for (const [k, , c] of IND) if (/^(sma|ema|vwap)/.test(k)) over[k] = main.addLineSeries({ color: c, lineWidth: k === "vwap" ? 1 : 1.5, lineStyle: k === "vwap" ? 2 : 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
  const rsiS = sub.addLineSeries({ color: "#ffb340", lineWidth: 1.5, priceLineVisible: false });
  for (const lv of [70, 30]) rsiS.createPriceLine({ price: lv, color: "#444", lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
  let syncing = false;
  main.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (syncing || !r) return; syncing = true; sub.timeScale().setVisibleLogicalRange(r); syncing = false; });
  sub.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (syncing || !r) return; syncing = true; main.timeScale().setVisibleLogicalRange(r); syncing = false; });
  const seriesData = (c) => (S.ctype === "line" || S.ctype === "area" ? c.map((x) => ({ time: x.time, value: x.close })) : c);
  function applyScale() {
    main.priceScale("right").applyOptions({ mode: S.scale === "log" ? 1 : S.scale === "pct" ? 2 : 0, autoScale: true });
    document.querySelectorAll("[data-scale]").forEach((b) => b.classList.toggle("on", b.dataset.scale === S.scale || (b.dataset.scale === "auto" && S.scale === "auto")));
  }

  // ---- legend
  // when the newest price on screen traded, in seconds, so you can see how live it is
  function liveTag() { const q = S.quotes[chartSymbol()]; if (!q) return ""; const at = Math.max(q.marketTime || 0, q.postMarket?.marketTime || 0, q.preMarket?.marketTime || 0, q.overnight?.marketTime || 0), s = Math.round((Date.now() - at) / 1000); return at && s < 3600 ? ` · last trade ${s < 90 ? Math.max(0, s) + "s" : Math.round(s / 60) + " min"} ago` : ""; }
  function legend(c) {
    const lt = isLive() && loadedChart?.live;
    const q = S.quotes[chartSymbol()], nm = q && q.name ? q.name : "", bars = S.candles, bar = c || bars[bars.length - 1], i = bar ? bars.indexOf(bar) : -1, prev = i > 0 ? bars[i - 1] : null;
    const ch = bar && prev ? bar.close - prev.close : null, chp = ch != null ? (ch / prev.close) * 100 : null, f = (v) => (loadedChart?.usd ? fus(v) : fpx(chartSymbol(), v));
    const cl = bars.map((x) => x.close), at = (arr) => (i >= 0 && arr[i] != null ? f(arr[i]) : "—");
    const lines = []; if (S.ind.sma9) lines.push([INDN.sma9, at(T.sma(cl, 9)), "#4aa3ff"]); if (S.ind.sma20) lines.push([INDN.sma20, at(T.sma(cl, 20)), "#ffb340"]); if (S.ind.sma50) lines.push([INDN.sma50, at(T.sma(cl, 50)), "#e46cff"]);
    if (S.ind.ema9) lines.push([INDN.ema9, at(T.ema(cl, 9)), "#21c3c3"]); if (S.ind.vwap && intraday()) lines.push([INDN.vwap, at(T.vwap(bars)), "#d9d9d9"]); if (S.ind.vol && bar) lines.push(["Vol", T.vol(bar.volume), "#8b8b8b"]);
    $("legend").innerHTML = `<div class="l1"><span class="sym">${esc(disp(chartSymbol()))}</span><span class="meta">${esc(nm)} · ${esc(S.tf)} · ${esc(inst(chartSymbol()).assetClass || "")}${lt && loadedChart.fallback ? ` · <b class="amb">showing 1-minute candles</b>: ${lt.why ? esc(lt.why) : lt.bars.length ? "ten-second candles are building" : `no trades arriving right now; the last was ${nyD(S.candles.at(-1).time)}, ${nyT(S.candles.at(-1).time)}`}` : lt ? ` · real trades from ${esc(lt.source)}${lt.delayMin ? `, <b class="amb">delayed ${lt.delayMin} min by the exchange</b>` : ""}${lt.since ? `, recording since ${nyT(lt.since / 1000)}` : ""}${lt.lastTrade && Date.now() - lt.lastTrade > 60_000 + (lt.delayMin || 0) * 60_000 ? ` · last trade ${nyS(lt.lastTrade / 1000)}` : ""}` : ""}${lt && curOf(chartSymbol()) ? ` · prices in ${esc(curOf(chartSymbol()))}` : ""}${!lt && !loadedChart?.usd ? liveTag() : ""}${loadedChart?.usd ? ` · US$ (from ${esc(loadedChart.usd)})` : loadedChart?.local ? ` · ${esc(loadedChart.local)}: US$ rate unavailable` : ""}</span>`
      + (bar ? `<span><i>O</i>${f(bar.open)}</span><span><i>H</i>${f(bar.high)}</span><span><i>L</i>${f(bar.low)}</span><span><i>C</i><b class="${cls(ch)}">${f(bar.close)}</b></span>${ch != null ? `<span class="${cls(ch)}">${ch >= 0 ? "+" : "−"}${f(Math.abs(ch))} (${T.pct(chp)})</span>` : ""}${bar.ext ? `<span class="amb">${bar.ext === "pre" ? "PRE" : bar.ext === "night" ? "NIGHT · RH" : "POST"}</span>` : ""}` : "") + (!c ? nightTxt(q) : "") + `</div>`
      + (lines.length ? `<div class="l2">${lines.map(([n, v, col]) => `<span>${n} <b style="color:${col}">${v}</b></span>`).join("")}</div>` : "");
  }
  let hovering = false;
  main.subscribeCrosshairMove((p) => { hovering = !!(p && p.time); });
  main.subscribeCrosshairMove((p) => legend(p && p.time ? S.candles.find((c) => c.time === p.time) || null : null));

  // ---- indicators
  function drawIndicators() {
    const c = S.candles, cl = c.map((x) => x.close);
    volume.setData(S.ind.vol ? c.map((x) => ({ time: x.time, value: x.volume, color: x.close >= x.open ? "#21c37a55" : "#ff5c5c55" })) : []);
    over.sma9.setData(S.ind.sma9 ? T.line(c, T.sma(cl, 9)) : []); over.sma20.setData(S.ind.sma20 ? T.line(c, T.sma(cl, 20)) : []); over.sma50.setData(S.ind.sma50 ? T.line(c, T.sma(cl, 50)) : []);
    over.ema9.setData(S.ind.ema9 ? T.line(c, T.ema(cl, 9)) : []); over.vwap.setData(S.ind.vwap && intraday() ? T.line(c, T.vwap(c)) : []);
    rsiS.setData(S.ind.rsi ? T.line(c, T.rsi(cl, 14)) : []); $("chartRsi").classList.toggle("off", !S.ind.rsi);
  }
  function renderIndPop() {
    $("indPop").innerHTML = IND.map(([k, n, c, d]) => `<label title="${d}"><input type="checkbox" data-ind="${k}" ${S.ind[k] ? "checked" : ""}><i style="background:${c}"></i><span class="ind-txt"><b>${n}</b><small>${d}</small></span></label>`).join("");
  }
  $("indBtn").onclick = (e) => { e.stopPropagation(); renderIndPop(); $("indPop").hidden = !$("indPop").hidden; };
  $("indPop").onchange = (e) => { const k = e.target.dataset.ind; if (!k) return; S.ind[k] = e.target.checked; save(); if (k === "ext") loadChart(true); else { drawIndicators(); drawLevels(); legend(null); } };
  document.addEventListener("click", (e) => { if (!e.target.closest(".ind-wrap")) $("indPop").hidden = true; if (!e.target.closest(".cmd")) $("sugg").hidden = true; });

  // ---- drawings with undo / redo (saved per symbol)
  const snap = () => JSON.stringify(S.draw[chartSymbol()] || []);
  function pushUndo() { S.undo.push({ sym: chartSymbol(), v: snap() }); if (S.undo.length > 50) S.undo.shift(); S.redo = []; }
  function drawLines() {
    for (const pl of S.lines.price) try { price.removePriceLine(pl); } catch {}
    for (const ls of S.lines.trend) try { main.removeSeries(ls); } catch {}
    S.lines.price = []; S.lines.trend = [];
    for (const d of S.draw[chartSymbol()] || []) {
      if (d.type === "h") S.lines.price.push(price.createPriceLine({ price: d.price, color: "#ff991f", lineWidth: 1, lineStyle: 0, axisLabelVisible: true, title: "" }));
      if (d.type === "t" && d.a.time !== d.b.time) { const sr = main.addLineSeries({ color: "#ff991f", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }); sr.setData([d.a, d.b].sort((x, y) => x.time - y.time).map((p) => ({ time: p.time, value: p.price }))); S.lines.trend.push(sr); }
    }
    drawPosLines(); drawLevels();
  }
  // resistance above the price, support below (tick-bars-core.js). The 10-second chart also uses today's 1-minute bars, so
  // levels from before it was opened show too.
  function drawLevels() {
    const L = S.lines, c = S.candles, on = S.ind.sr && c.length && loadedChart?.sym === chartSymbol();
    let rows = [];
    if (on) {
      const px = c[c.length - 1].close, sets = [TB.levels(c.slice(-600), { price: px })];
      if (isLive() && loadedChart.minutes && !loadedChart.fallback) sets.push(TB.levels(loadedChart.minutes, { price: px }));
      const tol = Math.max(...sets.map((s) => s.tol || 0));
      const near = (k, sign) => sets.flatMap((s) => s[k]).sort((a, b) => sign * (a.price - b.price) || b.touches - a.touches)
        .reduce((a, x) => { const e = a[a.length - 1]; if (e && Math.abs(e.price - x.price) <= tol) { e.touches = Math.max(e.touches, x.touches); return a; } a.push({ ...x }); return a; }, []).slice(0, 2);
      rows = [...near("resistance", 1).map((x, i) => ["R" + (i + 1), x, "#ffb340"]), ...near("support", -1).map((x, i) => ["S" + (i + 1), x, "#8b8b8b"])];
    }
    const key = JSON.stringify(rows.map(([n, x]) => [n, x.price, x.touches]));
    if (L.lv && L.lvKey === key && L.lvOn === price) return;
    for (const pl of L.lv || []) try { L.lvOn.removePriceLine(pl); } catch {}
    L.lv = rows.map(([n, x, color]) => price.createPriceLine({ price: x.price, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: `${n} ×${x.touches}` })); L.lvKey = key; L.lvOn = price;
  }
  // the open position's entry, stop loss and take profit on the chart, with their P&L
  function drawPosLines() {
    const sym = chartSymbol();
    const botPosition = loadedChart?.sym === sym && watchedBot?.data?.positions?.find((p) => p.sym === sym);
    const botEntry = loadedChart?.usd ? botPosition?.entry ?? null : botPosition?.chartEntry ?? (botPosition && !botPosition.market ? botPosition.entry : null);
    const key = watchedBot ? `${sym}:${botEntry}:${botPosition?.dir}` : null;
    if (watchedBot && key === lastBotEntry) return;
    lastBotEntry = key;
    for (const pl of S.lines.pos) try { price.removePriceLine(pl); } catch {}
    S.lines.pos = [];
    if (watchedBot) {
      if (Number.isFinite(botEntry) && botEntry > 0) {
        const short = botPosition.dir === "short";
        S.lines.pos.push(price.createPriceLine({ price: botEntry, color: short ? "#ff5c5c" : "#21c37a", lineWidth: 1, lineStyle: 2,
          axisLabelVisible: true, title: "ENTRY" }));
      }
      return;
    }
    const p = S.acct && S.acct.positions.find((x) => x.sym === S.sym); if (!p) return;
    const lvl = (v) => T.levelPnl({ dir: p.dir, entry: p.cost, shares: p.shares, mult: p.mult || 1, level: v });
    const loc = !loadedChart?.usd && p.local && p.price > 0 ? p.local.price / p.price : 1, at = (usd) => usd * loc; // local currency per US$
    S.lines.pos.push(price.createPriceLine({ price: at(p.cost), color: p.pnl >= 0 ? "#21c37a" : "#ff5c5c", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: `${p.dir === "short" ? "SHORT" : "LONG"} ${p.pnl != null ? T.usd(p.pnl) : ""}` }));
    const sl = S.edit === S.sym && S.sl.on && +S.sl.px > 0 ? +S.sl.px : p.stop, tp = S.edit === S.sym && S.tp.on && +S.tp.px > 0 ? +S.tp.px : p.target;
    if (sl) { const x = lvl(sl); S.lines.pos.push(price.createPriceLine({ price: at(sl), color: "#ff5c5c", lineWidth: 1, lineStyle: 0, axisLabelVisible: true, title: x ? `SL ${T.usd(x.usd)} / ${T.pct(x.pct)}` : "SL" })); }
    if (tp) { const x = lvl(tp); S.lines.pos.push(price.createPriceLine({ price: at(tp), color: "#21c37a", lineWidth: 1, lineStyle: 0, axisLabelVisible: true, title: x ? `TP ${T.usd(x.usd)} / ${T.pct(x.pct)}` : "TP" })); }
  }
  main.subscribeClick((p) => {
    if (!p || !p.point || S.tool === "cross") return;
    const v = price.coordinateToPrice(p.point.y); if (v == null) return;
    if (S.tool === "hline") { pushUndo(); (S.draw[chartSymbol()] = S.draw[chartSymbol()] || []).push({ type: "h", price: +v.toFixed(6) }); setTool("cross"); }
    else if (S.tool === "trend" && p.time) { if (!S.pend) { S.pend = { time: p.time, price: v }; return; } pushUndo(); (S.draw[chartSymbol()] = S.draw[chartSymbol()] || []).push({ type: "t", a: S.pend, b: { time: p.time, price: v } }); S.pend = null; setTool("cross"); }
    save(); drawLines();
  });
  function setTool(t) {
    const ts = main.timeScale(), r = ts.getVisibleLogicalRange();
    if (t === "clear") { if ((S.draw[chartSymbol()] || []).length) { pushUndo(); delete S.draw[chartSymbol()]; save(); drawLines(); } t = "cross"; }
    if (t === "fit") { ts.fitContent(); t = "cross"; }
    if ((t === "zoomin" || t === "zoomout") && r) { const mid = (r.from + r.to) / 2, half = ((r.to - r.from) / 2) * (t === "zoomin" ? 0.7 : 1.4); ts.setVisibleLogicalRange({ from: mid - half, to: mid + half }); t = "cross"; }
    S.tool = t; S.pend = null; document.querySelectorAll("#tools [data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
  }
  $("tools").onclick = (e) => { const b = e.target.closest("[data-tool]"); if (b) setTool(b.dataset.tool); };
  const undoRedo = (from, to) => { const s = from.pop(); if (!s) return; to.push({ sym: s.sym, v: JSON.stringify(S.draw[s.sym] || []) }); S.draw[s.sym] = JSON.parse(s.v); if (!S.draw[s.sym].length) delete S.draw[s.sym]; save(); if (s.sym === chartSymbol()) drawLines(); };
  $("undo").onclick = () => undoRedo(S.undo, S.redo); $("redo").onclick = () => undoRedo(S.redo, S.undo);

  // ---- chart data
  let seq = 0, ticking = false;
  // Ten-second candles: bars the server built from real trades. The first load takes all it has, then every second the
  // newest bar and anything after it.
  async function loadTicks(fit) {
    if (!fit && ticking) return; ticking = true;
    const n = fit ? ++seq : seq, sym = chartSymbol(), msg = $("chartMsg"), same = !fit && loadedChart?.sym === sym && loadedChart.frame === "10s", was1m = same && loadedChart.fallback;
    if (fit) { msg.hidden = false; msg.textContent = `Loading ${disp(sym)} 10s…`; }
    try {
      const last = same && !was1m && S.candles.length ? S.candles[S.candles.length - 1].time : 0;
      const j = await api(`/api/ticks10?symbol=${encodeURIComponent(sym)}${last ? `&after=${last}` : ""}`);
      if (n !== seq || sym !== chartSymbol() || S.tf !== "10s") return;
      let minutes = same ? loadedChart.minutes : null, at = same ? loadedChart.minutesAt : 0;
      if (Date.now() - at > 60_000) { at = Date.now(); try { const h = await api(`/api/history?symbol=${encodeURIComponent(sym)}&range=1d&interval=1m&ext=1`); minutes = (h.candles || []).filter((x) => [x.open, x.high, x.low, x.close].every(Number.isFinite)); } catch {} if (n !== seq || S.tf !== "10s") return; }
      const ts = main.timeScale(), edge = !fit && ts.scrollPosition() > -2;
      // Too few ten-second bars yet (a quiet or closed market, or just opened): real one-minute candles, labelled as such,
      // with the newest trades folded into the last one. Never ten-second bars made out of minutes.
      const fallback = (!same || was1m) && j.bars.length < 6 && minutes?.length > 0;
      if (fallback) { const m = [...minutes]; for (const b of j.bars) for (const p of [b.open, b.high, b.low, b.close]) TB.applyTick(m, { p, t: b.time * 1000 }, 60); S.candles = m; }
      else S.candles = same && !was1m ? TB.merge(S.candles, j.bars) : j.bars;
      if (was1m && !fallback) fit = true;
      loadedChart = { sym, frame: "10s", usd: null, local: null, live: j, minutes, minutesAt: at, fallback };
      price.setData(seriesData(S.candles)); drawIndicators(); drawLines(); drawBotMarkers(); legend(null);
      if (fit) ts.setVisibleLogicalRange({ from: Math.max(0, S.candles.length - 120), to: Math.max(40, S.candles.length) + 6 }); else if (edge) ts.scrollToRealTime();
      msg.hidden = S.candles.length > 0;
      if (!S.candles.length) msg.textContent = j.why || (j.connected ? `${disp(sym)} hasn't traded since you opened it, and its one-minute history is unavailable. Candles start with the next trade.` : "Connecting to the live trade feed…");
    } catch (e) { if (n === seq && fit) { msg.hidden = false; msg.textContent = `Chart unavailable: ${e.message}`; } }
    finally { ticking = false; }
  }
  async function loadChart(fit = true) {
    if (isLive()) return loadTicks(fit);
    const n = ++seq, sym = chartSymbol(), frame = S.tf, tf = T.TIMEFRAMES[frame], msg = $("chartMsg");
    if (fit) { msg.hidden = false; msg.textContent = `Loading ${disp(sym)} ${frame}…`; }
    try {
      const h = await api(`/api/history?symbol=${encodeURIComponent(sym)}&range=${tf.range}&interval=${tf.interval}${tf.intraday && S.ind.ext ? "&ext=1" : ""}`);
      if (n !== seq) return;
      const c = (h.candles || []).filter((x) => [x.open, x.high, x.low, x.close].every(Number.isFinite)).sort((a, b) => a.time - b.time).filter((x, i, a) => !i || x.time !== a[i - 1].time);
      if (!c.length) { msg.hidden = false; msg.textContent = `No chart data for ${disp(sym)} (unavailable).`; S.candles = []; loadedChart = null; drawBotMarkers(); price.setData([]); drawIndicators(); legend(null); return; }
      let candles = c, usd = null, local = null;
      if (!S.quotes[sym]) { try { Object.assign(S.quotes, (await api(`/api/quotes?symbols=${encodeURIComponent(sym)}`)).quotes); } catch {} }
      if (n !== seq) return;
      if (foreign(sym)) { // US$ chart: each bar converted at its own moment's exchange rate
        const cur = curOf(sym), m = T.majorOf(cur), pair = `USD${m.ccy}=X`;
        let fx = [];
        try { fx = (await api(`/api/history?symbol=${encodeURIComponent(pair)}&range=${tf.range}&interval=${tf.interval}`)).candles || []; } catch {}
        if (n !== seq) return;
        const conv = T.usdCandles(c, fx, m.div);
        if (conv) { candles = conv; usd = cur; } else local = cur;
      }
      loadedChart = { sym, frame, usd, local };
      S.candles = candles; price.setData(seriesData(candles)); drawIndicators(); drawLines(); drawBotMarkers(); legend(null);
      if (fit) {
        const k = c.length; let from = frame === "1Mo" ? 0 : Math.max(0, k - 150);
        if (watchedBot) { // open far enough back to show the trader's entries on this symbol
          const first = Math.min(...T.tradeTrips(watchedBot.data?.trades, sym).map((tr) => tr.entryT ?? tr.exitT).filter(Number.isFinite));
          const i = Number.isFinite(first) ? c.findIndex((x) => x.time >= Math.floor(first / 1000)) : -1;
          if (i >= 0) from = Math.max(0, Math.min(from, i - 20));
        }
        main.timeScale().setVisibleLogicalRange({ from, to: k + 6 });
      }
      msg.hidden = true;
    } catch (e) { if (n !== seq) return; msg.hidden = false; msg.textContent = `Chart unavailable: ${e.message}`; }
  }

  // ---- toolbars
  $("tfBar").innerHTML = Object.keys(T.TIMEFRAMES).map((k) => `<button class="tbtn" data-tf="${k}">${k}</button>`).join("");
  $("typeBar").innerHTML = TYPES.map(([k, n, ic]) => `<button class="tbtn icon" data-type="${k}" title="${n}">${ic}</button>`).join("");
  $("rangeBar").innerHTML = RANGES.map(([r, tf]) => `<button class="tbtn sm" data-range="${tf}">${r}</button>`).join("");
  const markBars = () => {
    document.querySelectorAll("[data-tf]").forEach((b) => b.classList.toggle("on", b.dataset.tf === S.tf));
    document.querySelectorAll("[data-range]").forEach((b) => b.classList.toggle("on", b.dataset.range === S.tf));
    document.querySelectorAll("[data-type]").forEach((b) => b.classList.toggle("on", b.dataset.type === S.ctype));
  };
  const setTf = (tf) => { if (!T.TIMEFRAMES[tf]) return; S.tf = tf; save(); markBars(); loadChart(true); };
  $("tfBar").onclick = (e) => { const b = e.target.closest("[data-tf]"); if (b) setTf(b.dataset.tf); };
  $("rangeBar").onclick = (e) => { const b = e.target.closest("[data-range]"); if (b) setTf(b.dataset.range); };
  $("typeBar").onclick = (e) => { const b = e.target.closest("[data-type]"); if (!b) return; S.ctype = b.dataset.type; save(); markBars(); makePrice(); price.setData(seriesData(S.candles)); drawLines(); drawBotMarkers(); };
  document.querySelector(".bbar").addEventListener("click", (e) => { const b = e.target.closest("[data-scale]"); if (!b) return; S.scale = b.dataset.scale === S.scale ? "auto" : b.dataset.scale; save(); applyScale(); });
  $("shot").onclick = () => { try { const cv = main.takeScreenshot(); cv.toBlob((bl) => { const a = document.createElement("a"); a.href = URL.createObjectURL(bl); a.download = `${disp(chartSymbol())}-${S.tf}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }); } catch {} };
  $("full").onclick = () => { const on = !$("td").classList.contains("full"); $("td").classList.toggle("full", on); applyScrollLayout(); try { if (on && !document.fullscreenElement) document.documentElement.requestFullscreen(); else if (!on && document.fullscreenElement) document.exitFullscreen(); } catch {} };
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) { $("td").classList.remove("full"); applyScrollLayout(); } });

  function applyScrollLayout() {
    const desk = $("td"), enabled = S.scroll === true;
    desk.classList.toggle("roomy", enabled);
    const chartScroll = !enabled || desk.classList.contains("full");
    const controls = { handleScroll: { mouseWheel: chartScroll, vertTouchDrag: chartScroll }, handleScale: { mouseWheel: chartScroll } };
    main.applyOptions(controls);
    sub.applyOptions(controls);
  }

  // ---- panels on / off
  function applyPanels() {
    const td = $("td"); td.classList.toggle("no-markets", !S.panels.markets); td.classList.toggle("no-order", !S.panels.order); td.classList.toggle("no-account", !S.panels.account);
    document.querySelectorAll("#panels [data-panel]").forEach((b) => b.classList.toggle("on", !!S.panels[b.dataset.panel]));
  }
  $("panels").onclick = (e) => { const b = e.target.closest("[data-panel]"); if (!b) return; S.panels[b.dataset.panel] = !S.panels[b.dataset.panel]; save(); applyPanels(); };

  // ---- symbol change + command line (with worldwide search)
  function setSym(sym) {
    const s = T.cleanSym(sym); if (!s) return;
    if (watchedBot) { setBotFollowing(false); watchSymbol(s); $("cmd").value = ""; return; }
    S.sym = s;
    S.pend = null; save(); $("cmd").value = ""; S.review = false; if (S.edit && S.edit !== s) S.edit = null;
    renderOrder(); renderMarkets(); loadChart(true); loadQuotes([s]); $("fav").textContent = S.fav.includes(s) ? "★" : "☆";
  }
  let sugT = 0, sugIx = -1, sugList = [];
  async function searchApi(q) { try { const j = await api(`/api/search?q=${encodeURIComponent(q)}`); return (j.results || []).slice(0, 12); } catch { return []; } }
  $("cmd").addEventListener("input", () => {
    clearTimeout(sugT); const q = $("cmd").value.trim(); if (!q) { $("sugg").hidden = true; return; }
    sugT = setTimeout(async () => { sugList = await searchApi(q); sugIx = -1;
      $("sugg").innerHTML = sugList.map((r, i) => `<button type="button" data-i="${i}"><b>${esc(r.symbol)}</b><span>${esc(r.name || "")}</span><em>${esc(r.exchange || r.exchDisp || r.assetClass || "")}</em></button>`).join("");
      $("sugg").hidden = !sugList.length; }, 220);
  });
  $("cmd").addEventListener("keydown", (e) => {
    if ($("sugg").hidden || !sugList.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sugIx = (sugIx + (e.key === "ArrowDown" ? 1 : -1) + sugList.length) % sugList.length; [...$("sugg").children].forEach((b, i) => b.classList.toggle("on", i === sugIx)); }
    if (e.key === "Escape") $("sugg").hidden = true;
  });
  $("sugg").onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) { $("sugg").hidden = true; setSym(sugList[+b.dataset.i].symbol); } };
  $("cmdForm").onsubmit = (e) => { e.preventDefault(); $("sugg").hidden = true; setSym(sugIx >= 0 && sugList[sugIx] ? sugList[sugIx].symbol : $("cmd").value); };
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input,textarea,select") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[a-zA-Z]$/.test(e.key)) $("cmd").focus();
    if (e.key === "Escape") setTool("cross");
  });

  // ---- markets panel
  const cats = () => ["★ Favorites", ...Object.keys(T.CATALOG), ...(S.search ? ["Search results"] : [])];
  function listSyms() { if (S.cat === "★ Favorites") return S.fav; if (S.cat === "Search results" && S.search) return S.search.map((r) => r.symbol); return T.CATALOG[S.cat] || T.CATALOG["US ETFs"]; }
  function renderCats() { $("mCat").innerHTML = cats().map((c) => `<option ${c === S.cat ? "selected" : ""}>${esc(c)}</option>`).join(""); }
  function renderMarkets() {
    const syms = listSyms(), c = cost();
    $("mRows").innerHTML = syms.length ? syms.map((s) => { const q = S.quotes[s], ok = q && !q.error && q.price > 0, idx = viewOnly(s), fp = ok && !idx ? T.fillPrices(livePx(q), c) : null;
      return `<tr data-s="${esc(s)}" class="${s === S.sym ? "on" : ""}" title="${esc((q && q.name) || s)}"><td><span class="ins">${badge(s)}${esc(disp(s))}${curTag(s)}</span></td>
        <td class="down">${fp ? fu(s, fp.sell) : idx ? '<span class="dim">view</span>' : "—"}</td><td class="up">${fp ? fu(s, fp.buy) : idx ? '<span class="dim">only</span>' : "—"}</td>
        <td class="dim">${fp ? fu(s, fp.spread) : "—"}</td><td>${ok ? fu(s, q.dayHigh) : "—"}</td><td class="${ok ? cls(q.changePct) : "dim"}">${ok && q.changePct != null ? T.pct(q.changePct) : "—"}</td></tr>`; }).join("")
      : `<tr><td colspan="6" class="dim" style="text-align:left;padding:14px">${S.cat === "★ Favorites" ? "No favorites yet: pick a symbol and press ☆." : "Nothing here."}</td></tr>`;
  }
  $("mCat").onchange = () => { S.cat = $("mCat").value; save(); renderMarkets(); loadQuotes(listSyms()); };
  $("mRows").onclick = (e) => { const r = e.target.closest("[data-s]"); if (r) setSym(r.dataset.s); };
  let msT = 0;
  $("mSearch").addEventListener("input", () => { clearTimeout(msT); const q = $("mSearch").value.trim(); msT = setTimeout(async () => {
    if (!q) { S.search = null; if (S.cat === "Search results") S.cat = DEF.cat; renderCats(); renderMarkets(); return; }
    S.search = await searchApi(q); S.cat = "Search results"; renderCats(); renderMarkets(); loadQuotes(listSyms()); }, 260); });
  $("fav").onclick = () => { const sym = chartSymbol(); S.fav = S.fav.includes(sym) ? S.fav.filter((x) => x !== sym) : [...S.fav, sym]; save(); $("fav").textContent = S.fav.includes(sym) ? "★" : "☆"; if (S.cat === "★ Favorites") { renderMarkets(); loadQuotes(S.fav); } };

  async function loadQuotes(extra = []) {
    const symbols = watchedBot ? [chartSymbol()] : [S.sym, ...listSyms(), ...(S.acct?.positions || []).map((p) => p.sym)];
    const want = [...new Set([...symbols, ...extra])].slice(0, 80);
    for (let i = 0; i < want.length; i += 40) { try { const j = await api(`/api/quotes?symbols=${encodeURIComponent(want.slice(i, i + 40).join(","))}`); putQuotes(j.quotes); } catch {} }
    const rates = [...new Set(Object.values(S.quotes).filter((q) => q && q.currency && q.currency !== "USD" && q.instrumentType !== "CURRENCY").map((q) => "USD" + T.majorOf(q.currency).ccy + "=X"))];
    if (rates.length) { try { const j = await api(`/api/quotes?symbols=${encodeURIComponent(rates.join(","))}`); Object.assign(S.quotes, j.quotes); } catch {} }
    paintQuotes();
  }
  const putQuotes = (incoming) => { for (const [s, q] of Object.entries(incoming || {})) S.quotes[s] = Q.mergeQuote(S.quotes[s], q); };
  function paintQuotes() {
    if (watchedBot) { renderStatus(); if (!hovering) legend(null); return; }
    renderMarkets(); renderStatus(); if (!hovering) legend(null); if (!S.edit) renderEst(); else renderEditVals();
    { const q = S.quotes[S.sym], fp = q && q.price > 0 ? T.fillPrices(livePx(q), cost()) : null; // live Sell / Buy on the ticket, without redrawing what you're typing
      const sb = document.querySelector("#pOrder .side.sell b"), bb = document.querySelector("#pOrder .side.buy b"); if (fp && sb && bb) { sb.textContent = fu(S.sym, fp.sell); bb.textContent = fu(S.sym, fp.buy); } }
  }

  // Ten-second chart: a new look every second
  setInterval(() => { if (!document.hidden && isLive() && loadedChart?.live?.ready !== false) loadTicks(false); }, 1000);

  // ---- live prices: the server pushes every trade it hears (Yahoo, Finnhub, Coinbase). Screens repaint at most once a
  // second, and never while a button is being pressed.
  let es = null, esKey = "", dirty = false, pressing = false, lastPaint = 0;
  addEventListener("pointerdown", () => { pressing = true; }, true); for (const ev of ["pointerup", "pointercancel", "blur"]) addEventListener(ev, () => setTimeout(() => { pressing = false; }, 60), true);
  const SPANS = { "1m": 60, "5m": 300, "15m": 900, "1H": 3600 };
  function liveCandle(sym, t) {
    if (isLive() || sym !== chartSymbol() || loadedChart?.sym !== sym || loadedChart.frame !== S.tf || loadedChart.usd || !S.candles.length) return;
    const q = S.quotes[sym], rs = q && q.regularSession, a = inst(sym).assetClass, stock = a === "equity" || a === "stock" || a === "etf", regular = !!rs && t.t >= rs.start && t.t < rs.end;
    if (stock && !regular && !(SPANS[S.tf] && S.ind.ext)) return; // regular-hours charts stay regular-hours
    let bar = null;
    if (SPANS[S.tf]) bar = TB.applyTick(S.candles, t, SPANS[S.tf]);
    else { const last = S.candles[S.candles.length - 1]; if (T.candleAt(S.candles, Math.floor(t.t / 1000), S.tf) === last.time) bar = TB.applyTick(S.candles, { p: t.p, t: last.time * 1000 }, 1e9); }
    if (!bar) return; if (stock && !regular) { const pe = q?.periods || {}; bar.ext = pe.pre && t.t >= pe.pre.start && t.t < pe.pre.end ? "pre" : pe.post && t.t >= pe.post.start && t.t < pe.post.end ? "post" : "night"; }
    try { price.update(seriesData([bar])[0]); } catch {}
    dirty = true;
  }
  function startLive() {
    if (!("EventSource" in window)) return;
    const syms = [...new Set([chartSymbol(), ...(S.acct?.positions || []).map((p) => p.sym), ...(watchedBot ? [] : listSyms())])].slice(0, 60), key = `/api/stream?symbols=${encodeURIComponent(syms.join(","))}&focus=${encodeURIComponent(chartSymbol())}`;
    if (key === esKey && es && es.readyState !== 2) return;
    if (es) es.close(); esKey = key; es = new EventSource(key);
    es.onmessage = (e) => { let d; try { d = JSON.parse(e.data); } catch { return; } const now = Date.now();
      for (const [s, t] of Object.entries(d)) { const q = S.quotes[s], next = q ? Q.applyTrade(q, t, now) : q; if (next !== q) { S.quotes[s] = next; dirty = true; } liveCandle(s, t); } };
  }
  setInterval(startLive, 1500);
  setInterval(() => {
    if (!dirty || document.hidden || pressing || Date.now() - lastPaint < 900) return; dirty = false; lastPaint = Date.now();
    paintQuotes(); drawLevels();
    if (S.acct && !watchedBot && S.tab === "pos") { // your positions at live prices: regular-session trades, or a fresh overnight print
      const px = {}; for (const p of S.acct.positions) { const q = S.quotes[p.sym]; if (q && !q.error && !p.local && !curOf(p.sym) && q.price > 0) px[p.sym] = livePx(q); }
      const next = T.markLive(S.acct, px); if (next !== S.acct) { S.acct = next; if (!$("abody").contains(document.activeElement)) { renderAcct(); drawPosLines(); } }
    }
  }, 250);

  // ---- order panel: new order (Buy / Sell) or edit an open position (stop loss / take profit)
  const posOf = (sym) => (S.acct ? S.acct.positions.find((p) => p.sym === sym) : null);
  // Buy covers a short you hold, otherwise buys; Sell closes a long you hold, otherwise opens a short
  const action = (side) => { const p = posOf(S.sym); return side === "BUY" ? (p && p.dir === "short" ? "COVER" : "BUY") : (p && p.dir === "long" ? "SELL" : "SHORT"); };
  function renderOrder() { if (S.edit && posOf(S.edit)) renderEdit(); else { S.edit = null; renderNew(); } drawPosLines(); }
  function renderNew() {
    const q = S.quotes[S.sym], fp = q && q.price > 0 ? T.fillPrices(q.price, cost()) : null, idx = viewOnly(S.sym), act = action(S.side), cc = curOf(S.sym) && !isFx(S.sym) ? curOf(S.sym) : "";
    $("pOrder").innerHTML = `<div class="ohead">New order <span class="tag ${S.side === "BUY" ? "buy" : "sell"}">${act}</span></div><div class="obody">
      <div class="oinst"><span>${badge(S.sym)} <b>${esc(disp(S.sym))}</b></span><span>${esc((q && q.name) || "")}</span></div>
      ${idx ? `<div class="omsg dim">${inst(S.sym).assetClass === "index" ? `${esc(disp(S.sym))} is an index, which can't be traded directly. Pick its future or an ETF from the markets list.` : `${esc(disp(S.sym))} is quoted in ${esc(curOf(S.sym))}, so this US-dollar account can't value it correctly. Trade dollar-quoted pairs instead (Forex Majors / Forex vs USD).`}</div>` : `
      <div class="sides"><button type="button" class="side sell ${S.side === "SELL" ? "on" : ""}" data-side="SELL"><small>SELL${cc ? " US$" : ""}</small><b>${fp ? fu(S.sym, fp.sell) : "—"}</b></button><button type="button" class="side buy ${S.side === "BUY" ? "on" : ""}" data-side="BUY"><small>BUY${cc ? " US$" : ""}</small><b>${fp ? fu(S.sym, fp.buy) : "—"}</b></button></div>
      <div class="row2"><div class="fld"><span>Size in</span><div class="seg" id="mode"><button type="button" data-m="shares" class="${S.mode === "shares" ? "on" : ""}">${inst(S.sym).assetClass === "future" ? "Contracts" : "Units"}</button><button type="button" data-m="amount" class="${S.mode === "amount" ? "on" : ""}">US$</button>${/BUY|SHORT/.test(act) ? `<button type="button" data-m="risk" class="${S.mode === "risk" ? "on" : ""}" title="Set how much of the account you are willing to lose; the size comes from your stop">Risk %</button>` : ""}${posOf(S.sym) && /SELL|COVER/.test(act) ? `<button type="button" data-m="all" class="${S.mode === "all" ? "on" : ""}">All</button>` : ""}</div></div>
        <label class="fld" ${S.mode === "all" ? "hidden" : ""}><span>${S.mode === "amount" ? "Amount (US$)" : S.mode === "risk" ? "Risk, % of account" : "Quantity"}</span><input id="qty" inputmode="decimal" value="${esc((S.mode === "risk" ? S.risk : S.qty) || "")}"></label></div>
      ${bracketsHtml(/BUY|SHORT/.test(act) ? (act === "BUY" ? "long" : "short") : null)}
      ${/BUY|SHORT/.test(act) ? `<label class="fld"><span>Why this trade? Saved to your Decision Journal</span><input id="why" maxlength="280" autocomplete="off" placeholder="One line, like: broke above $151 on heavy volume" value="${esc(S.why || "")}"></label>` : ""}
      <div class="est" id="est"></div>
      ${S.review && S.checks ? checksHtml(S.checks) : ""}
      <div class="acts"><button type="button" class="act" id="oReset">Reset</button><button type="button" class="act go ${S.review ? (S.side === "BUY" ? "buy" : "sell") : ""}" id="oGo" ${S.busy ? "disabled" : ""}>${S.busy ? "Sending…" : S.review ? `Confirm ${act}` : "Review"}</button></div>`}
      <div class="omsg" id="oMsg">${S.msg || ""}</div></div>`;
    wireNew(); renderEst();
  }
  // stop loss / take profit block; dir = the position this order opens ("long"/"short"), null when it only closes
  function bracketsHtml(dir) {
    if (!dir) return "";
    return `<div class="brk"><label class="hd sl"><span>Stop Loss</span><input type="checkbox" id="slOn" ${S.sl.on ? "checked" : ""}></label><span class="mid">Price</span><label class="hd tp"><span>Take Profit</span><input type="checkbox" id="tpOn" ${S.tp.on ? "checked" : ""}></label>
      <input class="px" id="slPx" inputmode="decimal" placeholder="${dir === "long" ? "below price" : "above price"}${curOf(S.sym) && !isFx(S.sym) ? " (US$)" : ""}" value="${esc(S.sl.px)}" ${S.sl.on ? "" : "disabled"}><span class="mid">P&amp;L</span><input class="px" id="tpPx" inputmode="decimal" placeholder="${dir === "long" ? "above price" : "below price"}${curOf(S.sym) && !isFx(S.sym) ? " (US$)" : ""}" value="${esc(S.tp.px)}" ${S.tp.on ? "" : "disabled"}>
      <div class="val" id="slVal">—</div><span class="mid">at level</span><div class="val" id="tpVal">—</div></div>`;
  }
  function wireBrackets() {
    const sync = () => { S.sl = { on: $("slOn").checked, px: $("slPx").value }; S.tp = { on: $("tpOn").checked, px: $("tpPx").value }; $("slPx").disabled = !S.sl.on; $("tpPx").disabled = !S.tp.on; S.review = false; if (S.edit) renderEditVals(); else renderEst(); drawPosLines(); };
    for (const id of ["slOn", "tpOn", "slPx", "tpPx"]) if ($(id)) $(id).addEventListener(id.endsWith("On") ? "change" : "input", sync);
  }
  function wireNew() {
    document.querySelectorAll("#pOrder [data-side]").forEach((b) => (b.onclick = () => { S.side = b.dataset.side; S.review = false; S.mode = S.mode === "all" || S.mode === "risk" ? "shares" : S.mode; renderNew(); }));
    if ($("mode")) $("mode").onclick = (e) => { const b = e.target.closest("[data-m]"); if (!b) return; S.mode = b.dataset.m; S.review = false; if (S.mode === "risk") { S.risk = S.risk || "1"; S.sl.on = true; } renderNew(); };
    if ($("why")) $("why").addEventListener("input", () => { S.why = $("why").value; });
    if ($("qty")) $("qty").addEventListener("input", () => { if (S.mode === "risk") S.risk = $("qty").value; else S.qty = $("qty").value; S.review = false; renderEst(); const g = $("oGo"); if (g) { g.textContent = "Review"; g.className = "act go"; } });
    if ($("slOn")) wireBrackets();
    if ($("oReset")) $("oReset").onclick = () => { S.qty = ""; S.sl = { on: false, px: "" }; S.tp = { on: false, px: "" }; S.review = false; S.msg = ""; S.why = ""; renderNew(); };
    if ($("oGo")) $("oGo").onclick = placeOrder;
  }
  const checksHtml = (list) => `<ul class="chk">${list.length ? list.map((x) => `<li class="${x.level}">${esc(x.text)}</li>`).join("") : '<li class="ok">Checked size, stop, earnings and overlap: nothing to flag.</li>'}</ul>`;
  // The order's size. Risk mode works it out from the stop; the rest is what you typed.
  function sized(act, usd, p) {
    const mult = (p && p.mult) || (I.multiplierOf ? I.multiplierOf(inst(S.sym)) : 1) || 1;
    if (S.mode !== "risk") return { ...T.estimate({ side: act, mode: S.mode, qty: S.qty, price: usd, cost: cost(), held: p ? p.shares : 0 }), mult };
    const r = T.riskSize({ equity: S.acct && S.acct.value, riskPct: S.risk, entry: usd, stop: S.sl.on ? S.sl.px : null, dir: act === "SHORT" ? "short" : "long", cost: cost(), mult, buyingPower: S.acct ? S.acct.buyingPower ?? S.acct.cash : 0, whole: inst(S.sym).assetClass === "future" });
    return r.ok ? { ok: true, shares: r.shares, value: r.shares * usd, fees: r.shares * usd * cost(), risk: r.risk, capped: r.capped, mult } : { ...r, mult };
  }
  // Facts to see before opening a position: size, stop, earnings date, and how closely it moves with what you hold
  const preCache = new Map();
  async function preFacts(sym) {
    const hit = preCache.get(sym), held = ((S.acct && S.acct.positions) || []).map((x) => x.sym).filter((x) => x !== sym).slice(0, 8), key = held.join();
    if (hit && hit.key === key && Date.now() - hit.t < 30 * 60_000) return hit.v;
    const hist = (s) => api(`/api/history?symbol=${encodeURIComponent(s)}&range=6mo&interval=1d`).then((h) => h.candles || []).catch(() => []);
    const stock = inst(sym).assetClass === "equity" || inst(sym).assetClass === "stock";
    const work = Promise.all([stock ? api(`/api/earnings?symbols=${encodeURIComponent(sym)}`).then((e) => (e.yours || []).find((x) => x.symbol === sym) || null).catch(() => undefined) : null, held.length ? hist(sym) : [], ...held.map(hist)]);
    const res = await Promise.race([work, new Promise((r) => setTimeout(r, 7000, null))]);
    if (!res) return { earnings: stock ? undefined : null, overlap: [] };
    const [earnings, mine, ...others] = res, v = { earnings, overlap: held.map((s, i) => ({ sym: disp(s), corr: T.correlation(mine, others[i]) })).filter((x) => x.corr != null) };
    if (earnings !== undefined) preCache.set(sym, { t: Date.now(), key, v }); return v;
  }
  function renderEst() {
    const el = $("est"); if (!el) return;
    const q = S.quotes[S.sym], act = action(S.side), p = posOf(S.sym);
    const usd = q && q.price > 0 ? usdOf(S.sym, livePx(q)) : null;
    const e = sized(act, usd, p);
    if (q && q.price > 0 && usd == null) { el.innerHTML = `<span>Waiting for the ${esc(curOf(S.sym))} → US$ rate…</span>`; return; }
    const bp = S.acct ? S.acct.buyingPower ?? S.acct.cash : null, mult = e.mult;
    el.innerHTML = e.ok ? `${act} ≈ <b>${T.num(e.shares, e.shares % 1 ? 4 : 0)}</b> × ${curOf(S.sym) && !isFx(S.sym) ? `US${fus(usd)} <span class="dim">(${fpx(S.sym, q.price)} ${esc(curOf(S.sym))})</span>` : fpx(S.sym, livePx(q))}${mult > 1 ? ` × ${mult}` : ""} = <b>${T.usd(e.value * mult)}</b> · costs ${T.usd(e.fees * mult)}<br>${e.risk ? `Stopped out, you lose about <b class="down">${T.usd(e.risk)}</b> (${T.pct(e.risk / S.acct.value * 100).slice(1)} of the account)${e.capped ? ". Your cash, not the risk, limited the size" : ""}<br>` : ""}Buying power ${T.usd(bp, 0)}${p ? ` · you hold ${T.num(p.shares, p.shares % 1 ? 4 : 0)} ${p.dir}` : ""}` : `<span>${esc(e.why)}</span>`;
    // P&L at the stop / target for the size being opened
    if ($("slVal")) { const entry = usd, sh = e.ok ? e.shares : 0, dir = act === "SHORT" ? "short" : "long";
      const put = (id, on, px) => { const x = on && +px > 0 && sh ? T.levelPnl({ dir, entry, shares: sh, mult, level: +px }) : null; $(id).innerHTML = x ? `<span class="${cls(x.usd)}">${T.usd(x.usd)}</span><span class="${cls(x.usd)}">${T.pct(x.pct)}</span>` : "—"; };
      put("slVal", S.sl.on, S.sl.px); put("tpVal", S.tp.on, S.tp.px); }
  }
  async function placeOrder() {
    const q = S.quotes[S.sym], act = action(S.side), p = posOf(S.sym);
    const usd = q && q.price > 0 ? usdOf(S.sym, livePx(q)) : null, e = sized(act, usd, p), opens = /BUY|SHORT/.test(act);
    if (!S.review) {
      if (!e.ok && (S.mode === "risk" || (q && q.price))) { S.msg = `<span class="down">${esc(e.why)}</span>`; renderNew(); return; }
      S.checks = null;
      if (opens) {
        const sym = S.sym, sig = JSON.stringify([S.side, S.mode, S.qty, S.risk, S.sl]); S.busy = true; S.msg = '<span class="dim">Checking size, earnings and overlap…</span>'; renderNew();
        const facts = await preFacts(sym); S.busy = false;
        if (sym !== S.sym || sig !== JSON.stringify([S.side, S.mode, S.qty, S.risk, S.sl])) { S.msg = ""; renderNew(); return; }
        S.checks = T.preTrade({ sym: disp(sym), dir: act === "SHORT" ? "short" : "long", orderValue: e.ok ? e.value * e.mult : 0, held: p ? Math.abs(p.value || 0) : 0, equity: S.acct && S.acct.value, stop: S.sl.on ? +S.sl.px : null, ...facts, today: T.nyDay(Date.now() / 1000) });
      }
      S.review = true; S.msg = `<span class="amb">${act} ${S.mode === "risk" ? T.num(e.shares, 4) : S.mode === "all" ? "the whole position" : S.mode === "amount" ? T.usd(+S.qty) : S.qty} of ${esc(disp(S.sym))} at the next fresh quote${S.sl.on || S.tp.on ? ", then attach your stop / target" : ""}. Press Confirm.</span>`; renderNew(); { const o = $("oGo"); let box = o && o.parentElement; while (box && box.scrollHeight <= box.clientHeight + 2 && box.id !== "pOrder") box = box.parentElement; if (box) box.scrollTop = box.scrollHeight; } return; }
    const why = opens ? String(S.why || "").trim() : "";
    const body = { side: act, sym: S.sym, note: why || "Trade Desk" }; if (S.mode === "risk") { if (!e.ok) { S.review = false; S.msg = `<span class="down">${esc(e.why)}</span>`; renderNew(); return; } body.shares = e.shares; } else if (S.mode === "all") body.all = true; else body[S.mode] = +S.qty;
    S.busy = true; renderNew();
    try {
      const r = await post("/api/mytrader/order", body);
      if (r.filled) { S.msg = `<span class="up">FILLED</span> ${esc(r.trade.side)} ${T.num(r.trade.shares, r.trade.shares % 1 ? 4 : 0)} ${esc(disp(r.trade.sym))} @ ${fq(r.trade.sym, r.trade.price)}${r.trade.pnl != null ? ` · <span class="${cls(r.trade.pnl)}">${T.usd(r.trade.pnl)}</span>` : ""}`;
        if (why && J && window.MDDesk) { // the reason goes to the Decision Journal with the real fill
          const made = J.make({ symbol: r.trade.sym, dir: act === "SHORT" ? "short" : "long", entry: r.trade.price, stop: S.sl.on ? S.sl.px : null, target: S.tp.on ? S.tp.px : null, why, wrong: S.sl.on ? "" : "No stop was set when this was opened.", tradeId: r.trade.id, at: r.trade.t });
          if (made.error) S.msg += ` · <span class="dim">reason not saved to the journal: ${esc(made.error)}</span>`; else { window.MDDesk.set("journal", J.add(window.MDDesk.get("journal", []), made.entry)); S.msg += " · reason saved to your journal"; }
        }
        if (/BUY|SHORT/.test(act) && (S.sl.on || S.tp.on)) { try { await post("/api/mytrader/brackets", { sym: S.sym, stop: S.sl.on ? S.sl.px : null, target: S.tp.on ? S.tp.px : null }); S.msg += " · stop/target set"; } catch (e) { S.msg += ` · <span class="down">stop/target not set: ${esc(e.message)}</span>`; } } }
      else S.msg = `<span class="amb">QUEUED</span> ${esc(r.why || r.message || "Waits for the first fresh quote after your order.")}${S.sl.on || S.tp.on ? ' <b class="down">Your stop is not set yet:</b> add it from Positions once this fills.' : ""}`;
      S.qty = ""; S.why = ""; S.checks = null; if (S.mode === "risk") S.mode = "shares"; S.sl = { on: false, px: "" }; S.tp = { on: false, px: "" };
    } catch (err) { S.msg = `<span class="down">${esc(err.message || "Order failed")}</span>`; }
    S.busy = false; S.review = false; await loadAcct(); renderOrder();
  }
  // edit an open position: stop loss / take profit, or close it
  function renderEdit() {
    const p = posOf(S.edit);
    $("pOrder").innerHTML = `<div class="ohead">✎ Edit open position <span class="tag ${p.dir === "short" ? "sell" : "buy"}">${p.dir === "short" ? "SHORT" : "LONG"}</span></div><div class="obody">
      <div class="oinst"><span>${badge(p.sym)} <b>${esc(disp(p.sym))}</b></span><span>${T.num(p.shares, p.shares % 1 ? 4 : 0)} @ ${fq(p.sym, p.cost)} → <span class="${cls(p.pnl)}">${fq(p.sym, p.price)}</span></span></div>
      ${bracketsHtml(p.dir)}
      <div class="est" id="est">Open P&amp;L <b class="${cls(p.pnl)}">${T.usd(p.pnl)}</b> · value ${T.usd(p.value)} · checked every few seconds against a fresh quote; a hit closes the whole position at that quote plus modeled costs.</div>
      <div class="acts"><button type="button" class="act" id="eDiscard">Discard</button><button type="button" class="act go" id="eSave">Confirm</button></div>
      <button type="button" class="act" id="eClose" style="width:100%">Close position now</button>
      <div class="omsg" id="oMsg">${S.msg || ""}</div></div>`;
    wireBrackets(); renderEditVals();
    $("eDiscard").onclick = () => { S.edit = null; S.msg = ""; renderOrder(); };
    $("eSave").onclick = async () => { $("eSave").disabled = true;
      try { await post("/api/mytrader/brackets", { sym: p.sym, stop: S.sl.on ? S.sl.px : null, target: S.tp.on ? S.tp.px : null }); S.msg = '<span class="up">Saved.</span>'; await loadAcct(); }
      catch (e) { S.msg = `<span class="down">${esc(e.message)}</span>`; } renderOrder(); };
    $("eClose").onclick = () => closePositions([p]);
  }
  function renderEditVals() {
    const p = posOf(S.edit); if (!p || !$("slVal")) return;
    const put = (id, on, px) => { const x = on && +px > 0 ? T.levelPnl({ dir: p.dir, entry: p.cost, shares: p.shares, mult: p.mult || 1, level: +px }) : null; $(id).innerHTML = x ? `<span class="${cls(x.usd)}">${T.usd(x.usd)}</span><span class="${cls(x.usd)}">${T.pct(x.pct)}</span>` : "—"; };
    put("slVal", S.sl.on, S.sl.px); put("tpVal", S.tp.on, S.tp.px);
  }
  function editPos(sym) { const p = posOf(sym); if (!p) return; S.edit = sym; S.msg = ""; S.sl = { on: p.stop != null, px: p.stop != null ? String(p.stop) : "" }; S.tp = { on: p.target != null, px: p.target != null ? String(p.target) : "" }; if (sym !== S.sym) setSym(sym); else renderOrder(); if (!S.panels.order) { S.panels.order = true; applyPanels(); } }
  async function closePositions(list) {
    if (!list.length) return;
    if (!confirm(`Close ${list.length === 1 ? disp(list[0].sym) : list.length + " positions"} at the next fresh quote (paper money)?`)) return;
    const out = []; for (const p of list) { try { const r = await post("/api/mytrader/order", { side: p.dir === "short" ? "COVER" : "SELL", sym: p.sym, all: true, note: "Trade Desk close" }); out.push(`${disp(p.sym)} ${r.filled ? "closed" : "queued"}`); } catch (e) { out.push(`${disp(p.sym)}: ${e.message}`); } }
    S.msg = esc(out.join(" · ")); S.edit = null; await loadAcct(); renderOrder();
  }
  $("closeSel").onchange = () => { const v = $("closeSel").value; $("closeSel").value = ""; const ps = (S.acct && S.acct.positions) || [];
    closePositions(v === "all" ? ps : v === "win" ? ps.filter((p) => p.pnl > 0) : v === "lose" ? ps.filter((p) => p.pnl < 0) : []); };

  // ---- account panel
  const when = (t) => (t ? new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
  const shn = (n) => T.num(n, n % 1 ? 4 : 0);
  async function loadAcct() { try { S.acct = await api("/api/mytrader"); } catch (e) { $("sums").innerHTML = `<div><span>ACCOUNT</span><b class="down">${esc(e.message)}</b></div>`; return; } renderAcct(); renderStatus(); drawPosLines(); }
  function renderAcct() {
    const d = S.acct; if (!d) return; const pnl = d.positions.reduce((a, p) => a + (p.pnl || 0), 0), bp = d.buyingPower ?? d.cash;
    const closed = d.trades.filter((t) => t.pnl != null);
    $("tabs").innerHTML = [["pos", "Positions", d.positions.length], ["pend", "Pending", d.pending.length], ["closed", "Closed Positions", null], ["bal", "Balance", null], ["trades", "Trades", null]]
      .map(([k, n, c]) => `<button data-t="${k}" class="${S.tab === k ? "on" : ""}">${n}${c != null ? `<em>${c}</em>` : ""}</button>`).join("");
    $("sums").innerHTML = [["CASH", T.usd(d.cash), ""], ["OPEN P&L", T.usd(pnl), cls(pnl)], ["EQUITY", T.usd(d.value), ""], ["IN POSITIONS", T.usd(d.value - bp), ""], ["BUYING POWER", T.usd(bp), ""]].map(([l, v, c]) => `<div><span>${l}</span><b class="${c}">${v}</b></div>`).join("");
    let h = "";
    const bare = T.unprotected(d.positions, d.value);
    if (S.tab === "pos") h = d.positions.length ? `${bare.count ? `<div class="bare" role="status"><b>${bare.count === d.positions.length ? (bare.count === 1 ? "Your position has" : `None of your ${bare.count} positions have`) : `${bare.count} of ${d.positions.length} positions have`} ${bare.count === d.positions.length && bare.count > 1 ? "a" : "no"} stop loss.</b> That is ${T.usd(bare.value, 0)}${bare.weight != null ? `, ${Math.round(bare.weight * 100)}% of the account` : ""}.</div>` : ""}<table><thead><tr><th class="l">Instrument</th><th class="l">Side</th><th>Size</th><th>Entry → Market</th><th>Stop Loss</th><th>Take Profit</th><th>Exposure</th><th>Opened (ET)</th><th>Today</th><th>Profit &amp; Loss</th><th>Actions</th></tr></thead><tbody>${d.positions.map((p) => `<tr class="${p.sym === S.edit ? "on" : ""}">
        <td class="l"><span class="sym ins" data-go="${esc(p.sym)}">${badge(p.sym)}${esc(disp(p.sym))}</span></td><td class="l ${p.dir === "short" ? "down" : "up"}">${p.dir === "short" ? "SELL" : "BUY"}</td><td>${shn(p.shares)}</td>
        <td>${fq(p.sym, p.cost)} → <span class="${cls(p.pnl)}">${p.priced ? fq(p.sym, p.price) : "unavailable"}</span></td><td>${p.stop != null ? fq(p.sym, p.stop) : `<button type="button" class="nostop" data-edit="${esc(p.sym)}" data-stop="1">No stop · set</button>`}</td><td>${p.target != null ? fq(p.sym, p.target) : "—"}</td>
        <td>${T.usd(p.value)}</td><td>${when(p.at)}</td><td class="${cls(p.dayPct)}">${T.pct(p.dayPct)}</td><td class="${cls(p.pnl)}">${T.usd(p.pnl)}</td>
        <td><button class="ibtn" data-edit="${esc(p.sym)}" title="Stop loss / take profit">✎</button><button class="ibtn" data-close="${esc(p.sym)}" title="Close">✕</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty">No open positions. Pick a market, choose Buy or Sell, and review your order.</div>`;
    if (S.tab === "pend") h = d.pending.length ? `<table><thead><tr><th class="l">Placed (ET)</th><th class="l">Side</th><th class="l">Instrument</th><th>Size</th><th class="l">Note</th><th></th></tr></thead><tbody>${d.pending.map((o) => `<tr><td class="l">${when(o.at)}</td><td class="l ${/BUY|COVER/.test(o.side) ? "up" : "down"}">${esc(o.side)}</td><td class="l"><span class="sym" data-go="${esc(o.sym)}">${esc(disp(o.sym))}</span></td><td>${o.all ? "All" : o.shares != null ? shn(o.shares) : T.usd(o.amount, 0)}</td><td class="l why">${esc(o.note || "")}</td><td><button class="ibtn" data-cancel="${esc(o.id)}">Cancel</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty">No pending orders. Orders placed while a market is closed wait here for the first fresh quote.</div>`;
    if (S.tab === "closed") h = closed.length ? `<table><thead><tr><th class="l">Closed (ET)</th><th class="l">Instrument</th><th class="l">Action</th><th>Size</th><th>Exit</th><th>Profit &amp; Loss</th><th class="l">Why</th></tr></thead><tbody>${closed.slice(0, 200).map((t) => `<tr><td class="l">${when(t.t)}</td><td class="l"><span class="sym" data-go="${esc(t.sym)}">${esc(disp(t.sym))}</span></td><td class="l">${esc(t.side)}</td><td>${t.shares != null ? shn(t.shares) : "—"}</td><td>${fpx(t.sym, t.price)}</td><td class="${cls(t.pnl)}">${T.usd(t.pnl)}</td><td class="l why">${esc(t.auto || t.note || "")}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">No closed positions yet.</div>`;
    if (S.tab === "trades") h = d.trades.length ? `<table><thead><tr><th class="l">Time (ET)</th><th class="l">Action</th><th class="l">Instrument</th><th>Size</th><th>Price</th><th>Amount</th><th class="l">Note</th></tr></thead><tbody>${d.trades.slice(0, 300).map((t) => `<tr><td class="l">${when(t.t)}</td><td class="l ${/BUY|COVER/.test(t.side) ? "up" : /SELL|SHORT/.test(t.side) ? "down" : "dim"}">${esc(t.side)}</td><td class="l"><span class="sym" data-go="${esc(t.sym)}">${esc(disp(t.sym))}</span></td><td>${t.shares != null ? shn(t.shares) : "—"}</td><td>${fpx(t.sym, t.price)}</td><td>${T.usd(t.amount)}</td><td class="l why">${esc(t.auto || t.note || "")}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">No trades yet.</div>`;
    if (S.tab === "bal") { const s = d.stats || {}, ret = d.value / d.startValue - 1, spx = d.spx0 && d.spxNow ? d.spxNow / d.spx0 - 1 : null;
      h = `<div class="bal">${[["EQUITY", T.usd(d.value)], ["START", T.usd(d.startValue, 0)], ["RETURN", T.pct(ret * 100)], ["S&P 500 SAME DATES", spx != null ? T.pct(spx * 100) : "—"], ["CASH", T.usd(d.cash)], ["BUYING POWER", T.usd(bp)], ["CLOSED TRADES", String(s.closed || 0)], ["WIN RATE", s.winRate != null ? Math.round(s.winRate * 100) + "%" : "—"], ["REALIZED P&L", T.usd(s.realized)], ["COSTS PAID", T.usd((s.costs || 0) + (s.borrow || 0))]].map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join("")}</div>
        <div class="rules">Paper money with the bots' rules: fills at a live quote at most ${Math.round(d.rules.maxQuoteAge / 60000)} min old (otherwise the first fresh quote after your order), ${(d.rules.cost * 1e4).toFixed(1)} bps modeled costs per side, no leverage (futures fully cash-backed), shorts reserve 2× their value with a ${(d.rules.borrowYr * 100).toFixed(0)}%/yr borrow fee and an automatic buy-back ${Math.round(d.rules.shortStop * 100)}% above entry. Stops and targets are checked against fresh quotes and fill at that quote.${d.durable ? "" : ' <span class="down">Not saved between server restarts.</span>'}</div>`; }
    $("abody").innerHTML = h;
  }
  $("tabs").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) { S.tab = b.dataset.t; renderAcct(); } };
  $("abody").onclick = async (e) => {
    const g = e.target.closest("[data-go]"); if (g) return setSym(g.dataset.go);
    const ed = e.target.closest("[data-edit]"); if (ed) { editPos(ed.dataset.edit); if (ed.dataset.stop) { S.sl.on = true; renderOrder(); $("slPx")?.focus(); } return; }
    const c = e.target.closest("[data-close]"); if (c) return closePositions([posOf(c.dataset.close)].filter(Boolean));
    const x = e.target.closest("[data-cancel]"); if (x) { x.disabled = true; try { await post("/api/mytrader/cancel", { id: x.dataset.cancel }); } catch (err) { alert(err.message); } loadAcct(); }
  };

  // ---- live paper bot activity
  const BOT_NAMES = { swing: "Swing Trader", day: "Day Trader", quant: "Quant Trader" };
  const botPanel = $("botPanel"), botButtons = $("paperBots");
  const botSurfaces = [botPanel, $("botWatchlist"), $("botAccount"), $("botPerf")];
  const detailTime = (at) => Number.isFinite(at) ? `<time datetime="${new Date(at).toISOString()}">${when(at)}</time>` : "";
  const setText = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

  // Every round trip on the chart like a trader's screen: entry arrow → exit arrow joined by a line, green when it made
  // money and red when it lost (before costs). An open trade's line runs dashed to the live price and its P&L updates.

  function drawBotMarkers() {
    const sym = chartSymbol(), c = S.candles, last = c[c.length - 1];
    const ready = watchedBot && loadedChart?.sym === sym && loadedChart.frame === S.tf && last;
    const trips = ready ? T.tradeTrips(loadedChart.usd ? (watchedBot.data?.trades || []).map(({ chartPrice, ...f }) => f) : watchedBot.data?.trades, sym) : [];
    const pos = ready ? watchedBot.data?.positions?.find((p) => p.sym === sym) : null;
    const markers = [], segs = [], color = (v) => (v == null || v >= 0 ? "#21c37a" : "#ff5c5c"), at = (t) => (t == null ? null : T.candleAt(c, Math.floor(t / 1000), S.tf));
    for (const tr of trips) {
      const long = tr.dir === "long", eT = at(tr.entryT), xT = at(tr.exitT);
      if (eT != null) markers.push({ time: eT, position: long ? "belowBar" : "aboveBar", color: long ? "#21c37a" : "#ff5c5c", shape: long ? "arrowUp" : "arrowDown",
        text: long ? "BUY" : "SHORT" });
      if (xT != null) markers.push({ time: xT, position: long ? "aboveBar" : "belowBar", color: color(tr.pnl), shape: long ? "arrowDown" : "arrowUp",
        text: `${long ? "SELL" : "COVER"}${tr.pnl != null ? " " + T.usd(tr.pnl) : ""}` });
      const pnl = tr.open ? (Number.isFinite(pos?.pnl) ? pos.pnl : T.tripPnl(tr, pos?.price)) : tr.pnl;
      const endT = tr.open ? last.time : xT, endPx = tr.open ? last.close : tr.exitChart;
      if (eT != null && endT != null && endT > eT && tr.entryChart > 0 && endPx > 0) segs.push({ open: tr.open, color: color(pnl), data: [{ time: eT, value: tr.entryChart }, { time: endT, value: endPx }] });
    }
    markers.sort((a, b) => a.time - b.time);
    const signature = JSON.stringify([markers, segs]);
    if (signature === lastTrips) return;
    lastTrips = signature; lastMarkers = JSON.stringify(markers);
    price.setMarkers(markers);
    for (const sr of tripSeries) try { main.removeSeries(sr); } catch {}
    tripSeries = segs.map((g) => { const sr = main.addLineSeries({ color: g.color, lineWidth: 2, lineStyle: g.open ? 2 : 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }); sr.setData(g.data); return sr; });
  }

  function updateBotChart() {
    $("botChartHint").hidden = !watchedBot;
    if (watchedBot) {
      const sym = chartSymbol(), pos = watchedBot.data?.positions?.find((p) => p.sym === sym), play = inPlay(watchedBot.data), i = play.indexOf(sym);
      const left = watchedBot.follow && play.length > 1 ? Math.max(0, Math.ceil((CYCLE_MS - (Date.now() - (watchedBot.switchedAt || 0))) / 1000)) : null;
      setText("botChartHint", `● LIVE · ${BOT_NAMES[watchedBot.id]} · ${disp(sym)}${pos ? ` · ${pos.dir === "short" ? "SHORT" : "LONG"} ${Number.isFinite(pos.pnl) ? T.usd(pos.pnl) : ""}` : ""}${i >= 0 && play.length > 1 ? ` · ${i + 1} of ${play.length} in play` : ""}${left != null ? ` · next chart ${left}s` : ""}`);
    }
    setText("fav", S.fav.includes(chartSymbol()) ? "★" : "☆");
    for (const row of $("botWatchRows").querySelectorAll("tr[data-watch-symbol]")) {
      if (row.dataset.watchSymbol === chartSymbol()) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    }
    drawBotMarkers();
    if (watchedBot) drawPosLines();
  }

  function watchSymbol(symbol) {
    const sym = T.cleanSym(symbol || "");
    if (!sym) return false;
    const changed = sym !== chartSymbol();
    if (sym !== watchedBot.symbol) watchedBot.switchedAt = Date.now();
    watchedBot.symbol = sym;
    updateBotChart();
    if (changed) { S.pend = null; loadChart(true); loadQuotes([sym]); }
    return changed;
  }

  // Symbols the trader is in or acting on right now: open positions, queued orders, then today's fills.
  const CYCLE_MS = 20_000;
  function inPlay(d) {
    if (!d) return [];
    const today = Date.now() - 18 * 3600_000;
    return [...new Set([...(d.positions || []).map((p) => p.sym), ...(d.pending || []).map((o) => o.sym), ...(d.trades || []).filter((t) => t.t > today).map((t) => t.sym)])].filter(Boolean);
  }
  function botFocus(d) {
    return inPlay(d)[0] || d.focusSymbol || d.pending?.[0]?.sym || d.positions?.[0]?.sym ||
      d.watchlist?.find((item) => item.active)?.sym || d.watchlist?.[0]?.sym || d.trades?.[0]?.sym;
  }

  function setBotFollowing(on) {
    watchedBot.follow = on;
    $("botFollow").setAttribute("aria-pressed", String(on));
    const data = watchedBot.data;
    if (on && data) watchSymbol(data.trades?.[0]?.sym || botFocus(data));
  }

  const tickerButton = (sym) => sym ? `<button class="bot-symbol" type="button" data-bot-symbol="${esc(sym)}" aria-label="Chart ${esc(disp(sym))}">${esc(disp(sym))}</button>` : "—";
  const moneyPnl = (n) => `<span class="mono ${cls(n)}">${T.usd(n)}</span>`;

  function botTable(title, headings, rows, empty) {
    if (!rows.length) return `<p class="empty">${empty}</p>`;
    const header = headings.map((label) => `<th scope="col">${label}</th>`).join("");
    const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("");
    return `<div class="bot-table"><table aria-label="${title}"><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function renderBotActivity(bot) {
    if (!bot.data) return;
    const { positions = [], pending = [], trades = [] } = bot.data;
    let html;
    if (bot.tab === "positions") {
      const rows = positions.map((p) => [tickerButton(p.sym), p.dir === "short" ? "Short" : "Long", shn(p.shares),
        p.market ? T.usd(p.entry, 4) : fpx(p.sym, p.entry), p.market ? T.usd(p.price, 4) : fpx(p.sym, p.price), moneyPnl(p.pnl)]);
      html = botTable("Open positions", ["Symbol", "Side", "Shares", "Entry", "Last mark", "P&L"], rows, "No open positions.");
    } else if (bot.tab === "pending") {
      const rows = pending.map((o) => [tickerButton(o.sym), esc(o.side || "—"), esc(o.why || (o.executeDay ? `Scheduled for ${o.executeDay}` : "Queued"))]);
      html = botTable("Pending orders", ["Symbol", "Side", "Reason"], rows, "No pending orders.");
    } else {
      const rows = trades.map((t) => `<li>${detailTime(t.t)}<b class="${/^(BUY|COVER)$/.test(t.side) ? "up" : "down"}">${esc(t.side || "—")}</b> ${tickerButton(t.sym)} · ${shn(t.shares)} @ ${t.market ? T.usd(t.price, 4) : fpx(t.sym, t.price)}${t.market ? ` · ${esc(t.market)}` : ""}${t.why ? `<p>${esc(t.why)}</p>` : ""}</li>`).join("");
      html = rows ? `<ol class="bot-event-list" aria-label="Recent paper fills, Eastern time">${rows}</ol>` : '<p class="empty">No paper fills recorded.</p>';
    }
    if (html !== bot.activity) { $("botActivity").innerHTML = html; bot.activity = html; }
  }

  function setBotTab(bot, tab) {
    bot.tab = tab;
    for (const button of $("botTabs").querySelectorAll("[data-bot-view]")) {
      const on = button.dataset.botView === tab;
      button.classList.toggle("on", on);
      button.setAttribute("aria-pressed", String(on));
    }
    $("botActivity").scrollTop = 0;
    renderBotActivity(bot);
  }

  function renderBotWatchlist(bot, d) {
    const fromAccount = [...(d.pending || []), ...(d.positions || []), ...(d.trades || [])];
    const watch = d.watchlist || [...new Map(fromAccount.map((row) => [row.sym, row])).values()];
    const rows = watch.map((item) => `<tr data-watch-symbol="${esc(item.sym)}"><td>${tickerButton(item.sym)}</td><td>${esc(item.market || "—")}${item.active ? ' <span class="bot-watch-open">Open</span>' : ""}</td><td${item.at ? ` title="${esc(when(item.at))} ET"` : ""}>${item.market && item.market !== "U.S." && !isFx(item.sym) ? fus(item.price) : fpx(item.sym, item.price)}</td></tr>`).join("");
    const html = rows ? `<table aria-label="Bot watchlist"><thead><tr><th scope="col">Symbol</th><th scope="col">Market</th><th scope="col">Last price</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="empty">No instruments reported yet.</p>';
    if (bot.watchlist !== html) { $("botWatchRows").innerHTML = html; bot.watchlist = html; }
  }

  function renderBot(bot, d) {
    const prior = bot.data;
    bot.data = d;
    const { title, why, phase } = d.activity || {};
    setText("botStatus", title || "Waiting for bot status");
    setText("botWhy", why || "");
    const worker = d.workerOnline === false ? "Worker offline" : d.workerOnline === true ? "Worker online" : "Live";
    setText("botLiveState", d.asOf ? `${worker} · ${nyFmt.format(new Date(d.asOf))} ET` : worker);
    $("botStatus").classList.toggle("down", phase === "error");

    const positions = d.positions || [];
    const metrics = d.global ? [["U.S. book equity", T.usd(d.value)], ["Global equity", T.usd(d.global.value)], ["Global cash", T.usd(d.global.cash)]] :
      [["Est. equity", T.usd(d.value)], ["Cash", T.usd(d.cash)], ["Open positions", positions.length]];
    $("botSummary").innerHTML = metrics.map(([label, value]) => `<div><span>${label}</span><b>${value}</b></div>`).join("");
    const strategy = d.strategy;
    if (!prior || prior.strategy?.id !== strategy?.id || prior.strategy?.version !== strategy?.version || !!prior.global !== !!d.global) {
      $("botStrategy").hidden = !strategy?.hypothesis;
      setText("botRules", strategy?.hypothesis || "");
      const rules = (strategy?.changes || []).filter((rule) => !/^v\d+:|^Removed:/.test(rule));
      $("botRuleList").innerHTML = [...rules, ...(d.global?.rules || [])].map((rule) => `<li>${esc(rule)}</li>`).join("");
    }

    renderStratMenu(bot, d);
    renderBotActivity(bot);
    renderBotWatchlist(bot, d);
    const events = (d.events || []).slice(0, 8).map((e) => `<li>${detailTime(e.t)}<b>${esc(e.title)}</b>${e.sym ? ` · ${tickerButton(e.sym)}` : ""}${e.why ? `<p>${esc(e.why)}</p>` : ""}</li>`).join("");
    if (bot.events !== events) {
      $("botEvents").innerHTML = events ? `<h3>Recent decisions (ET)</h3><ol class="bot-event-list">${events}</ol>` : "";
      bot.events = events;
    }
    $("botData").hidden = false;

    logLive(bot, d, prior);
    if (!prior && bot.perfData) renderPerf(bot, bot.perfData); // add the global book once its numbers arrive
    const latest = d.trades?.[0];
    const previous = prior?.trades?.[0];
    const newFill = prior && latest && latest.id !== previous?.id && (!previous || latest.t >= previous.t);
    const next = newFill ? latest.sym : !prior || d.focusSymbol !== prior.focusSymbol ? botFocus(d) : null;
    const changedChart = bot.follow && next && watchSymbol(next);
    if (!changedChart && !prior) loadChart(true); // first data: refit so the entries show
    else if (!changedChart && newFill && latest.sym === chartSymbol()) loadChart(false);
    updateBotChart();
  }

  // Robinhood overnight-price login (owner-only /api/robinhood; the server keeps the login and never returns it)
  async function rhRefreshState() {
    try { const r = await api("/api/robinhood"); $("rhState").innerHTML = r.connected ? `${r.expired ? '<b class="down">Login expired</b> · it tries to renew itself at 8 PM ET; if no overnight read shows after that, paste a fresh one' : "<b>Connected</b>"}${r.lastOk ? ` · last overnight read ${detailTime(r.lastOk)}` : ""}${r.lastError ? ` · <span class="down">${esc(r.lastError)}</span>` : ""}${r.overnightNow ? " · overnight session now" : " · outside 8 PM–4 AM ET"}` : "Not connected.";
      $("rhOff").hidden = !r.connected; showRh(!r.connected || r.expired || !!r.lastError); }
    catch (e) { $("rhState").textContent = e.message; }
  }
  $("rhBtn").onclick = () => { $("rhMsg").textContent = ""; $("rhLogin").value = ""; $("rhDlg").showModal(); rhRefreshState(); };
  $("rhClose").onclick = () => $("rhDlg").close();
  $("rhGo").onclick = async () => {
    const login = $("rhLogin").value.trim(); if (!login) { $("rhMsg").innerHTML = '<span class="down">Paste the web:auth_state value first.</span>'; return; }
    $("rhGo").disabled = true; $("rhMsg").textContent = "Checking with Robinhood…";
    try { await post("/api/robinhood", { login }); $("rhLogin").value = ""; $("rhMsg").innerHTML = '<span class="up">Connected. Robinhood prices are now live on your screens.</span>'; loadQuotes(); }
    catch (e) { $("rhMsg").innerHTML = `<span class="down">${esc(e.message)}</span>`; }
    $("rhGo").disabled = false; rhRefreshState();
  };
  $("rhOff").onclick = async () => { try { await post("/api/robinhood", { disconnect: true }); $("rhMsg").textContent = "Disconnected; the login was deleted from the server."; } catch (e) { $("rhMsg").innerHTML = `<span class="down">${esc(e.message)}</span>`; } rhRefreshState(); };
  // the RH button shows only when Robinhood needs you: not connected, login expired, or the last read failed
  function showRh(on) { $("rhLab").hidden = !on; $("rhGrp").hidden = !on; }
  api("/api/robinhood").then((r) => showRh(!r.connected || r.expired || !!r.lastError)).catch(() => {});

  // Strategy menu: the strategy this trader runs now, and the others it can run (server: strategy-menu-core.js).
  const stratState = { busy: false, msg: "" };
  function renderStratMenu(bot, d) {
    const m = d.menu; $("botMenu").hidden = !m;
    if (!m) return;
    const cur = m.options.find((o) => o.active), when = m.since ? ` · since ${detailTime(m.since)}` : " · original strategy";
    const box = (o, tag) => `<${tag} class="strat-box"${tag === "button" ? ` type="button" data-strat="${esc(o.key)}"${stratState.busy ? " disabled" : ""}` : ""}><b>${tag === "div" ? "▶ " : ""}${esc(o.name)}</b><small>${esc(o.source)}${tag === "div" ? when : ""}</small><span>${esc(o.summary)}</span>${tag === "div" ? `<ul>${o.rules.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}</${tag}>`;
    const html = (cur ? box(cur, "div") : "") + "|" + m.options.filter((o) => !o.active).map((o) => box(o, "button")).join("");
    if (bot.stratHtml !== html) { const [a, b] = html.split("|"); $("stratNow").innerHTML = a; $("stratOpts").innerHTML = b; bot.stratHtml = html; }
    $("stratMsg").innerHTML = stratState.msg;
  }
  $("stratOpts").addEventListener("click", async (event) => {
    const b = event.target.closest("[data-strat]"); if (!b || !watchedBot || stratState.busy) return;
    const bot = watchedBot, name = b.querySelector("b").textContent;
    stratState.busy = true; stratState.msg = '<span class="dim">Switching…</span>'; if (bot.data) renderStratMenu(bot, bot.data);
    try { await post("/api/trade/strategy", { bot: bot.id, key: b.dataset.strat }); stratState.msg = `<span class="up">Now running ${esc(name)}.</span>`; }
    catch (err) { stratState.msg = `<span class="down">${esc(err.message || "Couldn't switch")}</span>`; }
    stratState.busy = false; bot.stratHtml = null; bot.loading = false; await loadBotActivity(bot);
  });

  // Live log: every step the trader reports and every fill, newest first, like watching their screen.
  function logLive(bot, d, prior) {
    bot.log = bot.log || []; bot.seen = bot.seen || new Set();
    const add = (key, t, text, cls = "") => { if (bot.seen.has(key)) return false; bot.seen.add(key); bot.log.push({ t, text, cls }); return true; };
    if (!prior) for (const e of (d.events || []).slice(0, 8)) add("e" + e.t + e.title, e.t, `${e.title}${e.sym ? " · " + disp(e.sym) : ""}`);
    const a = d.activity, g = d.global?.activity;
    for (const x of [a, g]) if (x?.title) add("a" + x.title + "|" + (x.why || ""), x.at || d.asOf || Date.now(), x.why ? `${x.title}: ${x.why}` : x.title);
    for (const f of (d.trades || []).slice().reverse()) {
      const buy = /^(BUY|COVER)$/.test(f.side);
      add("f" + f.id, f.t, `${f.side} ${shn(f.shares)} ${disp(f.sym)} @ ${f.market ? T.usd(f.price, 4) : fpx(f.sym, f.price)}${Number.isFinite(f.pnl) ? " · " + T.usd(f.pnl) : ""}`, buy ? "up" : "down");
    }
    bot.log.sort((x, y) => y.t - x.t); bot.log.length = Math.min(bot.log.length, 60);
    const html = bot.log.map((r) => `<li>${detailTime(r.t)}<span class="${r.cls}">${esc(r.text)}</span></li>`).join("");
    if (bot.liveHtml !== html) { $("botLive").innerHTML = html || '<li class="empty">Waiting for the first update…</li>'; bot.liveHtml = html; }
  }

  // The same profitability numbers as the Trading Bots tab, from each trader's own account (refreshed every 30 s).
  const PERF_API = { swing: "/api/autopilot", day: "/api/daytrader", quant: "/api/quanttrader" };
  const pctOf = (x) => (Number.isFinite(x) ? `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(2)}%` : "—");
  const tile = (label, value, tone) => `<div><span>${label}</span><b class="${tone == null ? "" : cls(tone)}">${value}</b></div>`;
  function renderPerf(bot, d) {
    const a = d.analytics || {}, start = d.startValue || d.start?.value || 30000, value = d.value;
    const ret = Number.isFinite(value) ? value / start - 1 : null, pnl = Number.isFinite(value) ? value - start : null;
    const spx = d.spx0 > 0 && d.spxNow > 0 ? d.spxNow / d.spx0 - 1 : a.benchmarkReturn ?? null;
    const vs = ret != null && spx != null ? ret - spx : null;
    const invested = Number.isFinite(value) && Number.isFinite(d.cash) ? value - d.cash : null;
    const open = Array.isArray(d.positions) ? d.positions.length : d.positions ? Object.keys(d.positions).length : 0;
    const realized = Number.isFinite(a.grossWins) && Number.isFinite(a.grossLosses) && a.closed ? a.grossWins - Math.abs(a.grossLosses) : null;
    const g = bot.data?.global, gp = g && Number.isFinite(g.value) && g.start ? g.value - g.start : null;
    const since = d.firstTrade || d.start?.t;
    const tiles = [
      tile("Account value", T.usd(value)), tile("Total P&L", `${T.usd(pnl)} · ${pctOf(ret)}`, pnl),
      tile("S&P 500 same dates", pctOf(spx), spx), tile("vs S&P 500", pctOf(vs), vs),
      tile("Realized (closed)", realized == null ? "—" : T.usd(realized), realized), tile("Cash", T.usd(d.cash)),
      tile("Invested", T.usd(invested)), tile("Open positions", String(open)),
      tile("Trades / closed", `${a.trades ?? (d.trades?.length ?? "—")} / ${a.closed ?? "—"}`), tile("Win rate", a.winRate == null ? "—" : `${(a.winRate * 100).toFixed(0)}%`),
      tile("Profit factor", Number.isFinite(a.profitFactor) ? a.profitFactor.toFixed(2) : "—"), tile("Avg win / loss", `${Number.isFinite(a.avgWin) ? T.usd(a.avgWin) : "—"} / ${Number.isFinite(a.avgLoss) ? T.usd(a.avgLoss) : "—"}`),
      tile("Max drawdown", pctOf(a.maxDrawdown), a.maxDrawdown), tile("Sharpe", Number.isFinite(a.sharpe) ? a.sharpe.toFixed(2) : "—"),
      tile("Costs paid", Number.isFinite(a.costs) ? T.usd(a.costs) : "—"), tile("Trading days", a.tradingDays ?? "—"),
      ...(g ? [tile("Global book", T.usd(g.value)), tile("Global P&L", gp == null ? "—" : T.usd(gp), gp)] : []),
    ].join("");
    if (bot.perfHtml !== tiles) { $("botPerfBody").innerHTML = tiles; bot.perfHtml = tiles; }
    setText("botPerfNote", `Paper money · started ${T.usd(start)}${since ? " · " + when(since) + " ET" : ""}`);
    setText("botPerfTitle", `${BOT_NAMES[bot.id]} performance`);
  }
  async function loadBotPerf(bot) {
    if (bot.perfAt && Date.now() - bot.perfAt < 30_000) return;
    bot.perfAt = Date.now();
    try { const d = await api(PERF_API[bot.id], { signal: AbortSignal.timeout(9000) }); if (watchedBot === bot) { bot.perfData = d; renderPerf(bot, d); } }
    catch { if (watchedBot === bot && !bot.perfHtml) $("botPerfBody").innerHTML = '<p class="empty">Performance is unavailable right now.</p>'; }
  }

  async function loadBotActivity(bot) {
    loadBotPerf(bot);
    if (bot.loading) return;
    bot.loading = true;
    try {
      const data = await api(`/api/trade/bot/live?id=${bot.id}`, { signal: AbortSignal.timeout(8500) });
      if (watchedBot === bot) renderBot(bot, data);
    } catch (err) {
      if (watchedBot === bot) {
        setText("botLiveState", "Reconnecting…");
        if (!bot.data) {
          setText("botStatus", "Live activity is unavailable"); setText("botWhy", err.message);
          if (loadedChart?.sym !== chartSymbol()) loadChart(true);
        }
      }
    } finally { bot.loading = false; }
  }

  async function selectBot(button, checkStrategy = true) {
    if (!button || !Object.hasOwn(BOT_NAMES, button.dataset.bot)) return;
    if (watchedBot?.button === button) { closeBotPanel(); return; }
    watchedBot?.button.setAttribute("aria-expanded", "false");
    const bot = { id: button.dataset.bot, button, manualY: watchedBot?.manualY ?? window.scrollY, switchedAt: Date.now() };
    $("botLive").innerHTML = '<li class="empty">Connecting to the live feed…</li>';
    $("botPerfBody").innerHTML = '<p class="empty">Loading performance…</p>'; setText("botPerfTitle", "Performance");
    watchedBot = bot;
    button.setAttribute("aria-expanded", "true");
    setBotFollowing(true);
    setText("botTitle", BOT_NAMES[bot.id]);
    setText("botLiveState", "Connecting…");
    setText("botRun", checkStrategy ? "Requesting a paper strategy check…" : "");
    setText("botStatus", "Waiting for bot status");
    setText("botWhy", "");
    $("botRun").classList.remove("down");
    $("botStatus").classList.remove("down");
    $("botData").hidden = true;
    $("botStrategy").open = false;
    $("botBody").scrollTop = 0;
    $("botWatchRows").innerHTML = '<p class="empty">Loading watchlist…</p>';
    $("botActivity").innerHTML = '<p class="empty">Loading paper activity…</p>';
    setBotTab(bot, "fills");
    setBotWorkspace(true);
    setBotLocation(bot.id);
    window.scrollTo({ top: 0 });
    $("botClose").focus({ preventScroll: true });
    drawPosLines();
    updateBotChart();
    loadBotActivity(bot);
    if (!checkStrategy) return;
    try {
      await api(`/api/trade/bot/run?id=${bot.id}`, { method: "POST", signal: AbortSignal.timeout(8500) });
      if (watchedBot === bot) setText("botRun", "");
    } catch (err) {
      if (watchedBot === bot) {
        setText("botRun", `Strategy check request failed. ${err.message}`);
        $("botRun").classList.add("down");
      }
    }
    if (watchedBot === bot) loadBotActivity(bot);
  }
  botButtons.onclick = (event) => selectBot(event.target.closest("[data-bot]"));

  function setBotLocation(id) {
    const url = new URL(location.href);
    if (id) url.searchParams.set("bot", id);
    else url.searchParams.delete("bot");
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  }

  function setBotWorkspace(on) {
    $("td").classList.toggle("bot-workspace", on);
    for (const section of botSurfaces) section.hidden = !on;
  }

  function closeBotPanel() {
    if (!watchedBot) return;
    const { button, manualY } = watchedBot;
    const changedChart = chartSymbol() !== S.sym;
    watchedBot = null;
    setBotWorkspace(false);
    setBotLocation(null);
    button.setAttribute("aria-expanded", "false");
    button.focus({ preventScroll: true });
    updateBotChart();
    if (changedChart) { S.pend = null; loadChart(true); }
    else drawPosLines();
    loadAcct().then(() => { if (!watchedBot) { renderOrder(); loadQuotes(); } });
    window.scrollTo({ top: manualY });
  }
  $("botClose").onclick = closeBotPanel;
  $("botFollow").onclick = () => setBotFollowing(!watchedBot.follow);
  $("botTabs").onclick = (event) => { const button = event.target.closest("[data-bot-view]"); if (button && watchedBot) setBotTab(watchedBot, button.dataset.botView); };
  for (const section of botSurfaces) {
    section.addEventListener("click", (event) => {
      const target = event.target.closest("[data-bot-symbol], tr[data-watch-symbol]");
      if (target && watchedBot) { setBotFollowing(false); watchSymbol(target.dataset.botSymbol || target.dataset.watchSymbol); }
    });
    section.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.stopPropagation(); closeBotPanel(); }
    });
  }

  function refreshWatchedBot() {
    if (document.hidden || !watchedBot) return;
    loadBotActivity(watchedBot);
    const b = watchedBot, play = inPlay(b.data);
    if (b.follow && play.length > 1 && Date.now() - (b.switchedAt || 0) >= CYCLE_MS) watchSymbol(play[(play.indexOf(chartSymbol()) + 1) % play.length]);
    else updateBotChart();
  }
  document.addEventListener("visibilitychange", refreshWatchedBot);
  setInterval(refreshWatchedBot, 2500);

  // ---- start + live refresh
  renderCats(); markBars(); applyScale(); applyPanels(); applyScrollLayout(); renderOrder(); renderMarkets(); $("fav").textContent = S.fav.includes(S.sym) ? "★" : "☆";
  const linkedBot = new URLSearchParams(location.search).get("bot");
  if (Object.hasOwn(BOT_NAMES, linkedBot)) selectBot(botButtons.querySelector(`[data-bot="${linkedBot}"]`), false);
  else {
    const first = Promise.race([loadAcct(), new Promise((r) => setTimeout(r, 4000))]); // open on something you hold
    first.then(() => { if (watchedBot) return; const s = T.startSymbol(S.sym, S.acct?.positions); if (s !== S.sym) { S.sym = s; $("fav").textContent = S.fav.includes(s) ? "★" : "☆"; renderMarkets(); } loadChart(true); loadQuotes(); renderOrder(); });
  }
  setInterval(() => { if (!document.hidden) loadQuotes(); }, 15_000);
  setInterval(() => { if (!document.hidden && watchedBot?.data) loadChart(false); }, 5_000); // live price on the trader's open trades
  setInterval(() => { if (!document.hidden && !watchedBot) loadAcct().then(() => { if (S.edit) renderEditVals(); }); }, 15_000);
  setInterval(() => { if (!document.hidden && !watchedBot && intraday() && Date.now() - lastAuto >= (nightNow() ? 30_000 : 45_000)) { lastAuto = Date.now(); loadChart(false); } }, 15_000); // overnight: new Robinhood minute bars twice a minute
})();
