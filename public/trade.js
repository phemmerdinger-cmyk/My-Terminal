/* Trade Desk (/trade): the full-screen My Trader page. Same $30,000 paper account and house rules as the AI Lab tab:
 * orders → /api/mytrader/order, stop loss / take profit → /api/mytrader/brackets, cancel → /api/mytrader/cancel.
 * Fills happen on the server at a fresh quote plus modeled costs; this page never simulates a fill.
 * Chart: Lightweight Charts (TradingView's open-source library). Markets panel: categories from MDTrade.CATALOG plus a
 * worldwide search; Sell / Buy show the account's own fill prices (last ∓ modeled cost), since the feed has no bid/ask.
 * Layout, favorites and drawings are saved in the personal store (MDDesk "prefs".trade). */
(function () {
  "use strict";
  const T = window.MDTrade, TB = window.MDTickBars, LV = window.MDLevels, Q = window.MDQuoteStream, J = window.MDJournalCore, I = window.MDInstruments, LC = window.LightweightCharts, $ = (id) => document.getElementById(id);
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
    ["vp", "Volume by price", "#9a9a9a", "How much traded at each price over five days, drawn on the left. Price often slows down where the bars are longest."],
    ["book", "Waiting orders (crypto)", "#21c37a", "Real buy and sell orders waiting on Coinbase right now, drawn on the right. Long red bars above the price are live resistance. No free source has this for stocks."],
    ["sr", "Resistance & support", "#ffb340", "Dashed lines where the price turned back before. Resistance is above the price, support below. ×3 means it turned there three times. They describe the past; price can go straight through."],
    ["ext", "Pre-market & after-hours", "#7a7a7a", "Also show trading outside 9:30 AM–4 PM ET: pre-market, after-hours and, with Robinhood connected, overnight."],
  ];
  const INDN = Object.fromEntries(IND.map(([k, n]) => [k, n]));
  const TYPES = [["candle", "Candles", "🕯"], ["bar", "Bars", "┃"], ["line", "Line", "〰"], ["area", "Area", "◢"]];
  const RANGES = [["1d", "1m"], ["5d", "5m"], ["1M", "15m"], ["3M", "1H"], ["1y", "1D"], ["5y", "1W"], ["All", "1Mo"]];
  const DEF = { sym: "SPY", tf: "5m", ctype: "candle", scale: "auto", cat: "US ETFs", fav: ["SPY", "EURUSD=X", "BTC-USD", "GC=F"], panels: { markets: true, order: true, account: true }, scroll: false,
    ind: { vol: true, sma9: false, sma20: false, sma50: false, ema9: false, vwap: false, rsi: false, sr: true, vp: false, book: true, ext: true }, draw: {} };

  // ---- saved layout (personal store when available, else this browser)
  const store = {
    get() { try { const p = window.MDDesk ? (window.MDDesk.get("prefs", {}) || {}).trade : JSON.parse(localStorage.getItem("md_trade") || "null"); return { ...DEF, ...(p || {}) }; } catch { return { ...DEF }; } },
    set(v) { try { if (window.MDDesk) { const p = window.MDDesk.get("prefs", {}) || {}; window.MDDesk.set("prefs", { ...p, trade: v }); } else localStorage.setItem("md_trade", JSON.stringify(v)); } catch {} },
  };
  const S = { ...store.get(), tool: "cross", pend: null, candles: [], quotes: {}, acct: null, rows: [], search: null, side: "BUY", mode: "shares", review: false, busy: false, edit: null, sl: { on: false, px: "" }, tp: { on: false, px: "" }, tab: "pos", undo: [], redo: [], lines: { price: [], trend: [], pos: [] } };
  S.ind = { ...DEF.ind, ...S.ind }; if (!S.all24) { S.ind.ext = true; S.all24 = true; } // owner's choice 2026-12-22: charts run around the clock (still switchable under Indicators)
  if (!S.plainV1) { S.ind = { ...S.ind, sma9: false, sma20: false, rsi: false }; S.plainV1 = true; } // owner 2026-12-22: too confusing. Averages and momentum start off (Indicators turns them on)
  S.mode = "amount"; S.qty = "1000"; S.type = "market"; S.auto = true; S.tape = [];
  S.panels = { ...DEF.panels, ...S.panels }; S.draw = S.draw || {}; S.fav = S.fav || [];
  let watchedBot = null;
  const chartSymbol = () => watchedBot?.symbol || S.sym;
  if (!T.TIMEFRAMES[S.tf]) S.tf = "5m";
  S.scroll = true; // the page always scrolls (owner's choice: the SCROLL toggle was removed 2026-12-03)
  const save = () => store.set({ sym: S.sym, tf: S.tf, ctype: S.ctype, scale: S.scale, cat: S.cat, fav: S.fav, panels: S.panels, scroll: S.scroll, roomyV2: S.roomyV2, all24: S.all24, plainV1: S.plainV1, oneClick: S.oneClick, noStops: S.noStops, guideOff: S.guideOff, ind: S.ind, draw: S.draw, watch: S.watch });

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
  // What a fill costs per side for this stock right now, from how much it normally trades (cost-core.js; the server uses the same rule)
  const LQ = new Map(); LQ.busy = 0;
  function cost(sym = S.sym, dollars = 0) {
    const hit = LQ.get(sym); if (sym && LQ.busy < 3 && (!hit || Date.now() - hit.at > (hit.v && hit.v.cls === "stock" ? 60_000 : 10 * 60_000))) { LQ.busy++; LQ.set(sym, { at: Date.now(), v: hit && hit.v }); api("/api/liquidity?symbol=" + encodeURIComponent(sym)).then((v) => { if (v && v.cls) { LQ.set(sym, { at: Date.now(), v }); if (S.sym === sym) renderEst(); } }).catch(() => {}).finally(() => { LQ.busy--; }); }
    const q = S.quotes[sym]; return hit && hit.v ? window.MDCost.rate({ ...hit.v, price: q && q.price, dollars }) : S.acct && S.acct.rules ? S.acct.rules.cost : 0.00075;
  }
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
  // The newest real price: the chart's last trade when it is newer than anything on the quote, so the ticket and the chart agree
  const livePx = (q) => {
    const c = q && q === S.quotes[S.sym] && !watchedBot && loadedChart?.sym === S.sym && !loadedChart.usd && !curOf(S.sym) && S.candles.length ? S.candles[S.candles.length - 1] : null;
    return c && c.close > 0 && c.time * 1000 > Math.max(...[q, q.preMarket, q.postMarket, q.overnight].map((x) => (x && x.marketTime) || 0)) ? c.close : T.newestPrice(q);
  };
  const nightTxt = (q) => { const o = q && q.overnight; if (!o) return ""; const t = new Date(o.marketTime).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
    return `<span class="amb" title="Robinhood 24 Hour Market, last trade ${t} ET${o.fresh ? "" : " (no trade in the last 15 minutes)"}">OVERNIGHT ${fpx(chartSymbol(), o.price)}${o.changePct != null ? ` (${T.pct(o.changePct)})` : ""} · ${t} ET</span>`; };
  // ---- clock + market status
  const nyFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  setInterval(() => { $("clock").textContent = nyFmt.format(new Date()) + " ET"; }, 1000);
  function renderStatus() {
    const q = S.quotes[chartSymbol()], el = $("mstat"); let code = null, label = "—";
    try { const st = I.marketStatus(inst(chartSymbol()), Date.now(), q && q.periods); code = st.code; label = st.label; } catch {}
    if (!code || code === "UNKNOWN") { const open = S.acct && S.acct.marketOpen; code = open ? "OPEN" : "CLOSED"; label = open ? "Open" : "Closed"; }
    const night = code === "NIGHT", o = night && q && q.overnight, open = ["OPEN", "LIVE", "PRE", "AFTER", "NIGHT"].includes(code);
    el.textContent = "● " + (code === "OPEN" || code === "LIVE" ? "Open" : night && q && !o ? "Overnight · needs Robinhood for prices" : String(label || code).toLowerCase().replace(/^./, (c) => c.toUpperCase()).replace(/\b(am|pm)\b/g, (x) => x.toUpperCase()) + (o && !o.fresh ? " · quiet" : ""));
    el.title = open && code !== "OPEN" && code !== "LIVE" ? "U.S. stocks trade 23 hours a day, 9 PM to 8 PM ET. Outside 9:30 AM–4 PM fewer people trade, so prices jump more and spreads are wider." : "";
    el.className = "mstat " + (night && q && !o ? "night" : open ? "open" : "closed");
  }

  // ---- chart (New York time on the axis)
  const nyT = (t, d) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", ...(d ? { month: "short", day: "numeric" } : {}), hour: "numeric", minute: "2-digit" });
  const nyS = (t) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", second: "2-digit" });
  const isLive = () => !!T.TIMEFRAMES[S.tf].live, spanOf = () => T.TIMEFRAMES[S.tf].span || 10;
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
  let ov = null, price = null, loadedChart = null, lastMarkers = "[]", lastBotEntry = null, tripSeries = [], lastTrips = "";
  function makePrice() {
    if (price) main.removeSeries(price);
    const o = { priceLineVisible: true, lastValueVisible: true };
    // the price axis makes room for your entry, stop and target, unless that would squash the candles flat
    o.autoscaleInfoProvider = (orig) => { const r = orig(); if (!r || !r.priceRange || !ov) return r; const { minValue: a, maxValue: b } = r.priceRange, span = Math.max(b - a, b * 0.0008); let lo = a, hi = b; for (const p of ov.prices()) if (p > b - span * 2.5 && p < a + span * 2.5) { lo = Math.min(lo, p); hi = Math.max(hi, p); } return { ...r, priceRange: { minValue: lo, maxValue: hi } }; };
    price = S.ctype === "bar" ? main.addBarSeries({ ...o, upColor: "#21c37a", downColor: "#ff5c5c" })
      : S.ctype === "line" ? main.addLineSeries({ ...o, color: "#ff991f", lineWidth: 2 })
      : S.ctype === "area" ? main.addAreaSeries({ ...o, lineColor: "#ff991f", topColor: "rgba(255,153,31,.28)", bottomColor: "rgba(255,153,31,0)", lineWidth: 2 })
      : main.addCandlestickSeries({ ...o, upColor: "#21c37a", downColor: "#ff5c5c", borderVisible: false, wickUpColor: "#21c37a", wickDownColor: "#ff5c5c" });
    S.lines = { price: [], trend: S.lines.trend, pos: [] };
    lastMarkers = "[]"; lastTrips = "";
    lastBotEntry = null;
  }
  makePrice();
  ov = window.MDTradeOverlay({ chart: main, host: $("chartMain"), fmt: (p) => (loadedChart?.usd ? fus(p) : fpx(chartSymbol(), p)), onDrag }); ov.setSeries(price);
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
    $("legend").innerHTML = `<div class="l1"><span class="sym">${esc(disp(chartSymbol()))}</span><span class="meta">${esc(nm)} · ${esc(S.tf)} · ${esc(inst(chartSymbol()).assetClass || "")}${lt && loadedChart.fallback ? ` · <b class="amb">few trades right now, so these are 1-minute candles</b>: ${lt.why ? esc(lt.why) : lt.bars.length ? "live candles are building" : `no trades arriving right now; the last was ${nyD(S.candles.at(-1).time)}, ${nyT(S.candles.at(-1).time)}`}` : lt ? ` · real trades from ${esc(lt.source)}${lt.delayMin ? `, <b class="amb">delayed ${lt.delayMin} min by the exchange</b>` : ""}${lt.since ? `, recording since ${nyT(lt.since / 1000)}` : ""}${lt.lastTrade && Date.now() - lt.lastTrade > 60_000 + (lt.delayMin || 0) * 60_000 ? ` · last trade ${nyS(lt.lastTrade / 1000)}` : ""}` : ""}${lt && curOf(chartSymbol()) ? ` · prices in ${esc(curOf(chartSymbol()))}` : ""}${!lt && !loadedChart?.usd ? liveTag() : ""}${loadedChart?.usd ? ` · US$ (from ${esc(loadedChart.usd)})` : loadedChart?.local ? ` · ${esc(loadedChart.local)}: US$ rate unavailable` : ""}</span>`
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
  $("indPop").onchange = (e) => { const k = e.target.dataset.ind; if (!k) return; S.ind[k] = e.target.checked; save(); if (k === "ext") loadChart(true); else { drawIndicators(); LVL.key = ""; drawLevels(true); legend(null); if (k === "book") loadDepth(); } };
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
  // Real support and resistance (levels-core.js): turning points on today's minutes, five days and six months, plus the
  // named prices traders watch. Reloaded each minute, re-measured against the live price every repaint.
  const LVL = { sym: null, sets: [], marks: [], unit: null, z: { above: [], below: [] }, at: 0, key: "", event: null, last: null, depth: null, prof: null };
  async function loadLevels() {
    const sym = chartSymbol(); if (LVL.sym !== sym) Object.assign(LVL, { sym, sets: [], marks: [], unit: null, z: { above: [], below: [] }, key: "", event: null, last: null, depth: null, prof: null });
    LVL.at = Date.now(); loadDepth();
    const h = (range, interval) => api(`/api/history?symbol=${encodeURIComponent(sym)}&range=${range}&interval=${interval}${interval === "1d" ? "" : "&ext=1"}`).then((x) => (x.candles || []).filter((b) => [b.open, b.high, b.low, b.close].every(Number.isFinite))).catch(() => []);
    const [m1, m5, d1] = await Promise.all([h("1d", "1m"), h("5d", "5m"), h("6mo", "1d")]); if (sym !== chartSymbol()) return;
    const marks = [], day = (b) => T.nyDay(b.time), today = T.nyDay(Date.now() / 1000), reg = m5.filter((b) => !b.ext), days = [...new Set(reg.map(day))], done = days.filter((x) => x < today), y = done[done.length - 1], put = (list, hi, lo) => { if (!list.length) return; marks.push({ price: Math.max(...list.map((b) => b.high)), name: hi }, { price: Math.min(...list.map((b) => b.low)), name: lo }); };
    if (y) { const l = reg.filter((b) => day(b) === y); put(l, "yesterday's high", "yesterday's low"); marks.push({ price: l[l.length - 1].close, name: "yesterday's close" }); }
    put(reg.filter((b) => day(b) === today), "today's high", "today's low");
    const a = LV.atr(m5, 40); Object.assign(LVL, { sets: [{ bars: m1, weight: 0.6, name: "1m", wing: 4 }, { bars: m5, weight: 1, name: "5m" }, { bars: d1, weight: 2, name: "1D", wing: 2 }], marks, unit: a ? a * 2 : null, prof: LV.profile(m5) }); LVL.key = ""; drawLevels(true); if (S.auto && !S.edit) { autoLevels(); renderNew(); }
  }
  async function loadDepth() { const sym = chartSymbol(); if (!S.ind.book || inst(sym).assetClass !== "crypto") { LVL.depth = null; return; } try { const d = await api(`/api/depth?symbol=${encodeURIComponent(sym)}`); if (sym === chartSymbol()) { LVL.depth = d.available ? d : null; drawLevels(true); } } catch {} }
  setInterval(() => { if (document.hidden) return; if (Date.now() - LVL.at > 60_000) loadLevels(); }, 5000); setInterval(() => { if (!document.hidden) loadDepth(); }, 6000);
  const chartNow = () => (loadedChart?.sym === chartSymbol() && S.candles.length ? S.candles[S.candles.length - 1].close : null);
  function drawLevels(force) {
    const px = chartNow(), usd = loadedChart?.usd || watchedBot; if (!px) { ov.set({ zones: null, profile: null, depth: null }); return; }
    const ok = LVL.sym === chartSymbol() && !loadedChart?.usd, key = `${px}|${LVL.at}|${LVL.sets.length}`;
    if (ok && LVL.last && !usd) { const x = LV.crossed(LVL.last, px, LVL.z); if (x) LVL.event = { ...x, at: Date.now() }; }
    LVL.last = px; if (!force && key === LVL.key) return; LVL.key = key;
    LVL.z = ok ? LV.zones({ sets: LVL.sets, marks: LVL.marks, price: px, unit: LVL.unit }) : { above: [], below: [] };
    ov.set({ ref: px, zones: LVL.z, profile: LVL.prof, depth: LVL.depth, show: { zones: S.ind.sr && ok, profile: S.ind.vp && ok, depth: S.ind.book && !!LVL.depth && ok } }); paintStrip();
  }
  // the strip above the chart: price, who is pushing, and the nearest levels in words
  let stripPx = null;
  function paintStrip() {
    const sym = chartSymbol(), q = S.quotes[sym], px = chartNow() ?? livePx(q), el = $("strip"); if (!el) return; if (!px) { el.innerHTML = '<span class="dim">Loading prices…</span>'; return; }
    const f = (v) => (loadedChart?.usd ? fus(v) : fpx(sym, v)), up = LVL.z.above[0], dn = LVL.z.below[0], pr = LV.pressure(S.tape, Date.now() - 60_000), last = S.tape[S.tape.length - 1], ref = q && q.extSession === "pre" ? q.lastClose : q && q.prevClose, ch = ref > 0 && !loadedChart?.usd ? (px / ref - 1) * 100 : null, ev = LVL.event && Date.now() - LVL.event.at < 90_000 ? LVL.event : null;
    const lvl = (z, word, c) => (z ? `<div class="st"><small>${word}</small><b class="${c}">${f(z.price)}</b><em>${Math.abs(z.pct).toFixed(2)}% ${z.pct > 0 ? "above" : "below"}</em></div>` : `<div class="st"><small>${word}</small><b class="dim">none nearby</b></div>`);
    const say = ev ? `<b class="${ev.up ? "up" : "down"}">${ev.up ? "Broke above" : "Fell below"} ${f(ev.level.price)}</b> at ${nyS(ev.at / 1000)}. That level now works as ${ev.up ? "support" : "resistance"}, if the move holds.`
      : up && px >= up.lo ? `Testing resistance at <b class="down">${f(up.price)}</b>${up.touches ? `, where price turned back ${up.touches} time${up.touches === 1 ? "" : "s"}` : ""}.` : dn && px <= dn.hi ? `Testing support at <b class="up">${f(dn.price)}</b>${dn.touches ? `, where price bounced or turned ${dn.touches} time${dn.touches === 1 ? "" : "s"}` : ""}.`
      : up && dn ? `Between support and resistance: ${Math.round(((px - dn.price) / (up.price - dn.price)) * 100)}% of the way up.` : "";
    const quiet = !last && inst(sym).assetClass !== "crypto" && !isLiveNow(q);
    el.innerHTML = `<div class="st big"><b class="${stripPx && px !== stripPx ? (px > stripPx ? "flash-up" : "flash-down") : ""}">${f(px)}</b>${ch != null ? `<em class="${cls(ch)}">${T.pct(ch)}</em>` : ""}</div>${lvl(up, "Next resistance", "down")}${lvl(dn, "Next support", "up")}
      <div class="st push" title="Of the shares or coins traded in the last minute, how many traded on a rising price. For stocks this is worked out from price changes; the free feed doesn't say who started each trade."><small>Last minute</small>${pr ? `<div class="pbar"><i style="width:${Math.round(pr.buy * 100)}%"></i></div><em>${Math.round(pr.buy * 100)}% buying</em>` : '<b class="dim">few trades</b>'}</div>
      <div class="st say">${quiet ? `${esc(disp(sym))} is quiet right now. To practice on something moving, <button type="button" class="lnk" data-go-sym="BTC-USD">open Bitcoin</button>, which trades around the clock.` : say}</div>`; stripPx = px;
  }
  const isLiveNow = (q) => { const at = Math.max(q?.marketTime || 0, q?.postMarket?.marketTime || 0, q?.preMarket?.marketTime || 0, q?.overnight?.marketTime || 0); return Date.now() - at < 60_000; };
  function paintTape() {
    const el = $("tapeRows"); if (!el || document.hidden) return; const sym = chartSymbol(), rows = S.tape.slice(-60); let prev = null;
    const h = rows.map((t) => { const c = t.side === "buy" ? "up" : t.side === "sell" ? "down" : prev == null || t.p === prev ? "" : t.p > prev ? "up" : "down"; prev = t.p; return `<div class="${c}"><b>${fpx(sym, t.p)}</b><span>${t.v > 0 ? T.num(t.v, t.v < 0.001 ? 6 : t.v < 1 ? 4 : t.v % 1 ? 2 : 0) : ""}</span><time>${nyS(t.t / 1000).replace(/ [AP]M$/, "")}</time></div>`; }).reverse();
    el.innerHTML = h.join("") || '<p class="dim">Waiting for the next trade…</p>';
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-go-sym]"); if (b) { S.tf = "1s"; markBars(); setSym(b.dataset.goSym); } });
  // Dragging a line: the ticket follows while you move it, and an open position's stop or target is saved when you let go.
  function onDrag(l, p, done) {
    const loc = l.loc || 1, usd = p / loc, d = Math.max(2, dec(S.sym, usd)), v = String(+usd.toFixed(d)), x = l.ref ? T.levelPnl({ dir: l.dir, entry: l.ref.entry, shares: l.ref.shares, mult: l.ref.mult, level: +v }) : null, txt = `${fq(S.sym, +v)}${x ? `  ${T.usd(x.usd)}` : ""}`;
    if (l.scope === "ticket") { S.auto = false; if (l.kind === "stop") S.sl = { on: true, px: v }; else if (l.kind === "target") S.tp = { on: true, px: v }; else S.trigger = v; for (const [id, val] of [["slPx", S.sl.px], ["tpPx", S.tp.px], ["trig", S.trigger]]) if ($(id)) $(id).value = val; S.review = false; if (done) setTimeout(renderOrder, 0); else renderEst(); return txt; }
    if (done) { const pos = posOf(S.sym); if (!pos) return txt; post("/api/mytrader/brackets", { sym: S.sym, stop: l.kind === "stop" ? v : pos.stop, target: l.kind === "target" ? v : pos.target }).then(() => { S.msg = `<span class="up">${l.kind === "stop" ? "Stop loss" : "Take profit"} moved to ${fq(S.sym, +v)}.</span>`; }, (e) => { S.msg = `<span class="down">${esc(e.message)}</span>`; }).then(loadAcct).then(() => { if (S.edit === S.sym) editPos(S.sym); else renderOrder(); }); }
    return txt;
  }
  // wheel: zoom around the pointer, stronger than the chart library's own step; sideways or Shift moves through time
  $("chartMain").addEventListener("wheel", (e) => {
    const ts = main.timeScale(), r = ts.getVisibleLogicalRange(); if (!r) return; e.preventDefault(); e.stopPropagation();
    const k = e.deltaMode === 1 ? 30 : 1, dx = (e.shiftKey ? e.deltaY : e.deltaX) * k, dy = e.shiftKey ? 0 : e.deltaY * k, w = r.to - r.from, box = $("chartMain").getBoundingClientRect();
    if (Math.abs(dx) > Math.abs(dy)) { const d = (dx / ts.width()) * w; ts.setVisibleLogicalRange({ from: r.from + d, to: r.to + d }); return; }
    const f = Math.exp(Math.max(-240, Math.min(240, dy)) * 0.002), at = Math.min(1, Math.max(0, (e.clientX - box.left) / ts.width())), nw = Math.max(12, Math.min(S.candles.length * 1.5 + 40, w * f)), mid = r.from + w * at;
    ts.setVisibleLogicalRange({ from: mid - nw * at, to: mid + nw * (1 - at) });
  }, { capture: true, passive: false });
  function toNow() { const ts = main.timeScale(), n = S.candles.length; main.priceScale("right").applyOptions({ autoScale: true }); if (n) ts.setVisibleLogicalRange({ from: Math.max(0, n - (isLive() ? 120 : 150)), to: n + 8 }); }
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
      ov.setLines([]);
      if (Number.isFinite(botEntry) && botEntry > 0) {
        const short = botPosition.dir === "short";
        S.lines.pos.push(price.createPriceLine({ price: botEntry, color: short ? "#ff5c5c" : "#21c37a", lineWidth: 1, lineStyle: 2,
          axisLabelVisible: true, title: "ENTRY" }));
      }
      return;
    }
    const p = S.acct && S.acct.positions.find((x) => x.sym === S.sym), out = [], ready = loadedChart?.sym === S.sym;
    if (!ready) { ov.setLines([]); return; }
    const q = S.quotes[S.sym], usdPx = q ? usdOf(S.sym, livePx(q)) : null, loc = !loadedChart.usd && foreign(S.sym) && usdPx > 0 ? livePx(q) / usdPx : 1; // chart units per US$
    const lvl = (ref, dir, v) => { const x = T.levelPnl({ dir, entry: ref.entry, shares: ref.shares, mult: ref.mult, level: v }); return x ? `${fq(S.sym, v)}  ${T.usd(x.usd)}` : fq(S.sym, v); };
    const add = (id, kind, v, label, text, more) => { if (v > 0) out.push({ id, kind, price: v * loc, label, text, loc, ...more }); };
    if (p) {
      const ref = { entry: p.cost, shares: p.shares, mult: p.mult || 1 }, editing = S.edit === S.sym, sl = editing ? (S.sl.on ? +S.sl.px : null) : p.stop, tp = editing ? (S.tp.on ? +S.tp.px : null) : p.target;
      add("entry", "entry", p.cost, p.dir === "short" ? "SHORT" : "BOUGHT", `${T.num(p.shares, p.shares % 1 ? 4 : 0)} @ ${fq(S.sym, p.cost)}  ${p.pnl != null ? T.usd(p.pnl) : ""}`);
      const o = { drag: true, ref, dir: p.dir, scope: editing ? "ticket" : "position" };
      add("stop", "stop", sl, "STOP LOSS", sl ? lvl(ref, p.dir, sl) : "", o); add("target", "target", tp, "TAKE PROFIT", tp ? lvl(ref, p.dir, tp) : "", o);
    } else if (S.panels.order && !viewOnly(S.sym)) { // the trade you are planning, before you place it
      const act = action(S.side), dir = act === "SHORT" ? "short" : "long", entry = S.type === "market" ? usdPx : +S.trigger, e = entry > 0 ? sized(act, entry, null) : null, ref = e && e.ok ? { entry, shares: e.shares, mult: e.mult } : null, o = { drag: true, dashed: true, ref, dir, scope: "ticket" };
      if (S.type !== "market") add("plan", "plan", entry, S.type === "limit" ? "LIMIT ORDER" : "STOP ORDER", fq(S.sym, entry), o);
      const say = (v) => `${fq(S.sym, v)}  ${entry > 0 ? T.pct((v / entry - 1) * 100) : ""}`;
      if (S.sl.on) add("stop", "stop", +S.sl.px, "PLANNED STOP", say(+S.sl.px), o); if (S.tp.on) add("target", "target", +S.tp.px, "PLANNED TARGET", say(+S.tp.px), o);
    }
    for (const o of (S.acct && S.acct.pending) || []) if (o.sym === S.sym && o.trigger != null) add("o" + o.id, "order", o.trigger, `WAITING ${o.side}`, `${o.shares != null ? T.num(o.shares, o.shares % 1 ? 4 : 0) : T.usd(o.amount, 0)} at ${fq(o.sym, o.trigger)}`);
    ov.setLines(out);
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
  document.querySelector(".zoom").onclick = (e) => { const b = e.target.closest("[data-z]"); if (b) b.dataset.z === "now" ? toNow() : setTool(b.dataset.z); };
  $("tools").onclick = (e) => { const b = e.target.closest("[data-tool]"); if (b) setTool(b.dataset.tool); };
  const undoRedo = (from, to) => { const s = from.pop(); if (!s) return; to.push({ sym: s.sym, v: JSON.stringify(S.draw[s.sym] || []) }); S.draw[s.sym] = JSON.parse(s.v); if (!S.draw[s.sym].length) delete S.draw[s.sym]; save(); if (s.sym === chartSymbol()) drawLines(); };
  $("undo").onclick = () => undoRedo(S.undo, S.redo); $("redo").onclick = () => undoRedo(S.redo, S.undo);

  // ---- chart data
  let seq = 0, ticking = false;
  // Ten-second candles: bars the server built from real trades. The first load takes all it has, then every second the
  // newest bar and anything after it.
  async function loadTicks(fit) {
    if (!fit && ticking) return; ticking = true;
    const n = fit ? ++seq : seq, sym = chartSymbol(), frame = S.tf, span = spanOf(), msg = $("chartMsg"), same = !fit && loadedChart?.sym === sym && loadedChart.frame === frame, was1m = same && loadedChart.fallback;
    if (fit) { msg.hidden = false; msg.textContent = `Loading ${disp(sym)} ${frame}…`; }
    try {
      const last = same && !was1m && S.candles.length ? S.candles[S.candles.length - 1].time : 0;
      const j = await api(`/api/ticks10?symbol=${encodeURIComponent(sym)}&span=${span}${last ? `&after=${last}` : ""}`);
      if (n !== seq || sym !== chartSymbol() || S.tf !== frame) return;
      let minutes = same ? loadedChart.minutes : null, at = same ? loadedChart.minutesAt : 0;
      if (Date.now() - at > 60_000) { at = Date.now(); try { const h = await api(`/api/history?symbol=${encodeURIComponent(sym)}&range=1d&interval=1m&ext=1`); minutes = (h.candles || []).filter((x) => [x.open, x.high, x.low, x.close].every(Number.isFinite)); } catch {} if (n !== seq || S.tf !== frame) return; }
      const ts = main.timeScale(), edge = !fit && ts.scrollPosition() > -2;
      // Too few ten-second bars yet (a quiet or closed market, or just opened): real one-minute candles, labelled as such,
      // with the newest trades folded into the last one. Never ten-second bars made out of minutes.
      const fallback = (!same || was1m) && j.bars.length < 6 && minutes?.length > 0;
      if (fallback) { const m = [...minutes]; for (const b of j.bars) for (const p of [b.open, b.high, b.low, b.close]) TB.applyTick(m, { p, t: b.time * 1000 }, 60); S.candles = m; }
      else S.candles = same && !was1m ? TB.merge(S.candles, j.bars) : j.bars;
      if (was1m && !fallback) fit = true;
      loadedChart = { sym, frame, usd: null, local: null, live: j, minutes, minutesAt: at, fallback };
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
  $("typeBar").onclick = (e) => { const b = e.target.closest("[data-type]"); if (!b) return; S.ctype = b.dataset.type; save(); markBars(); makePrice(); ov.setSeries(price); price.setData(seriesData(S.candles)); drawLines(); drawBotMarkers(); };
  document.querySelector(".bbar").addEventListener("click", (e) => { const b = e.target.closest("[data-scale]"); if (!b) return; S.scale = b.dataset.scale === S.scale ? "auto" : b.dataset.scale; save(); applyScale(); });
  $("shot").onclick = () => { try { const cv = main.takeScreenshot(); cv.toBlob((bl) => { const a = document.createElement("a"); a.href = URL.createObjectURL(bl); a.download = `${disp(chartSymbol())}-${S.tf}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }); } catch {} };
  $("full").onclick = () => { const on = !$("td").classList.contains("full"); $("td").classList.toggle("full", on); applyScrollLayout(); try { if (on && !document.fullscreenElement) document.documentElement.requestFullscreen(); else if (!on && document.fullscreenElement) document.exitFullscreen(); } catch {} };
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) { $("td").classList.remove("full"); applyScrollLayout(); } });

  function applyScrollLayout() {
    const desk = $("td"), enabled = S.scroll === true;
    desk.classList.toggle("roomy", enabled);
    const chartScroll = true; // the wheel zooms the chart under the pointer; the page still scrolls everywhere else
    const controls = { handleScroll: { mouseWheel: chartScroll, vertTouchDrag: innerWidth > 760 }, handleScale: { mouseWheel: chartScroll } };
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
    S.pend = null; save(); $("cmd").value = ""; S.review = false; S.tape = []; S.trigger = ""; S.type = "market"; S.auto = true; S.msg = ""; paintTape(); loadLevels(); if (S.edit && S.edit !== s) S.edit = null;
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
    if (e.key === "Escape") setTool("cross"); if (e.key === "+" || e.key === "=") setTool("zoomin"); if (e.key === "-") setTool("zoomout"); if (e.key === "0") toNow();
  });

  // ---- markets panel
  const cats = () => ["★ Favorites", ...Object.keys(T.CATALOG), ...(S.search ? ["Search results"] : [])];
  function listSyms() { if (S.cat === "★ Favorites") return S.fav; if (S.cat === "Search results" && S.search) return S.search.map((r) => r.symbol); return T.CATALOG[S.cat] || T.CATALOG["US ETFs"]; }
  function renderCats() { $("mCat").innerHTML = cats().map((c) => `<option ${c === S.cat ? "selected" : ""}>${esc(c)}</option>`).join(""); }
  function renderMarkets() {
    const syms = listSyms();
    $("mRows").innerHTML = syms.length ? syms.map((s) => { const q = S.quotes[s], ok = q && !q.error && q.price > 0, idx = viewOnly(s), fp = ok && !idx ? T.fillPrices(livePx(q), cost(s)) : null;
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
    const want = [...new Set([...symbols, ...((S.acct && S.acct.pending) || []).map((o) => o.sym), ...extra])].slice(0, 80);
    for (let i = 0; i < want.length; i += 40) { try { const j = await api(`/api/quotes?symbols=${encodeURIComponent(want.slice(i, i + 40).join(","))}`); putQuotes(j.quotes); } catch {} }
    const rates = [...new Set(Object.values(S.quotes).filter((q) => q && q.currency && q.currency !== "USD" && q.instrumentType !== "CURRENCY").map((q) => "USD" + T.majorOf(q.currency).ccy + "=X"))];
    if (rates.length) { try { const j = await api(`/api/quotes?symbols=${encodeURIComponent(rates.join(","))}`); Object.assign(S.quotes, j.quotes); } catch {} }
    paintQuotes();
  }
  const putQuotes = (incoming) => { for (const [s, q] of Object.entries(incoming || {})) S.quotes[s] = Q.mergeQuote(S.quotes[s], q); };
  function paintQuotes() {
    if (watchedBot) { renderStatus(); if (!hovering) legend(null); return; }
    renderMarkets(); renderStatus(); paintStrip(); if (!hovering) legend(null); autoLevels(); drawPosLines(); if (!S.edit) renderEst(); else renderEditVals();
    { const q = S.quotes[S.sym], fp = q && q.price > 0 ? T.fillPrices(livePx(q), cost()) : null; // live Sell / Buy on the ticket, without redrawing what you're typing
      const sb = document.querySelector("#pOrder .side.sell b"), bb = document.querySelector("#pOrder .side.buy b"); if (fp && sb && bb) { sb.textContent = fu(S.sym, fp.sell); bb.textContent = fu(S.sym, fp.buy); } }
  }

  // Live charts are drawn trade by trade from the server's push; this fills in anything missed.
  let lastTape = 0, lastSync = 0;
  function onTape(d) {
    if (d.s !== chartSymbol()) return; lastTape = Date.now(); S.tape.push(...d.x); if (S.tape.length > 400) S.tape.splice(0, S.tape.length - 400);
    if (isLive() && loadedChart?.sym === d.s && loadedChart.frame === S.tf && !loadedChart.fallback && S.candles.length) {
      const ts = main.timeScale(), edge = ts.scrollPosition() > -2; let added = false;
      for (const t of d.x) { const n = S.candles.length, i = Math.floor(t.t / 1000 / spanOf()) * spanOf(); if (i < S.candles[n - 1].time) continue; const bar = TB.applyTick(S.candles, t, spanOf()); if (!bar) continue; bar.volume = (bar.volume || 0) + (t.v || 0); S.candles[S.candles.length - 1] = bar; added = added || S.candles.length > n;
        try { price.update(seriesData([bar])[0]); if (S.ind.vol) volume.update({ time: bar.time, value: bar.volume, color: bar.close >= bar.open ? "#21c37a55" : "#ff5c5c55" }); } catch {} }
      if (added && edge) ts.scrollToRealTime();
    }
    paintTape();
  }
  // Ten-second chart: a new look every second
  setInterval(() => { if (!document.hidden && isLive() && loadedChart?.live?.ready !== false && (loadedChart?.fallback || Date.now() - lastTape > 2500 || Date.now() - lastSync > 5000)) { lastSync = Date.now(); loadTicks(false); } }, 1000);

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
    es.addEventListener("tape", (e) => { try { onTape(JSON.parse(e.data)); } catch {} });
    es.onmessage = (e) => { let d; try { d = JSON.parse(e.data); } catch { return; } const now = Date.now();
      for (const [s, t] of Object.entries(d)) { const q = S.quotes[s], next = q ? Q.applyTrade(q, t, now) : q; if (next !== q) { S.quotes[s] = next; dirty = true; } liveCandle(s, t); } };
  }
  setInterval(startLive, 1500);
  setInterval(() => {
    if (!dirty || document.hidden || pressing || ov.dragging || Date.now() - lastPaint < 400) return; dirty = false; lastPaint = Date.now();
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
  function renderOrder() { if (ov.dragging) return; if (S.edit && posOf(S.edit)) renderEdit(); else { S.edit = null; renderNew(); } drawPosLines(); }
  // Suggested stop and target from the nearest support and resistance, until you type or drag your own.
  let autoAt = 0;
  function autoLevels(now) {
    if (watchedBot || S.edit || !S.auto || S.review || S.busy || (!now && Date.now() - autoAt < 8000)) return; autoAt = Date.now();
    const act = action(S.side), q = S.quotes[S.sym]; if (!/BUY|SHORT/.test(act) || S.noStops || foreign(S.sym)) { S.sl = { on: false, px: S.sl.px }; S.tp = { on: false, px: S.tp.px }; return; }
    const px = S.type === "market" ? livePx(q) : +S.trigger, g = LVL.sym === S.sym && LV.plan({ dir: act === "SHORT" ? "short" : "long", price: px, zones: LVL.z, unit: LVL.unit }); if (!g) return;
    S.plan = g; S.sl = { on: true, px: String(g.stop) }; S.tp = { on: true, px: String(g.target) };
    for (const [id, v] of [["slPx", g.stop], ["tpPx", g.target]]) if ($(id) && document.activeElement !== $(id)) { $(id).value = v; $(id).disabled = false; } for (const id of ["slOn", "tpOn"]) if ($(id)) $(id).checked = true;
  }
  const chips = (list, attr) => `<div class="chips">${list.map(([v, t]) => `<button type="button" ${attr}="${v}">${t}</button>`).join("")}</div>`;
  function renderNew() {
    autoLevels(true);
    const q = S.quotes[S.sym], fp = q && q.price > 0 ? T.fillPrices(livePx(q), cost()) : null, idx = viewOnly(S.sym), act = action(S.side), cc = curOf(S.sym) && !isFx(S.sym) ? curOf(S.sym) : "", opens = /BUY|SHORT/.test(act), p = posOf(S.sym), fut = inst(S.sym).assetClass === "future", bp = S.acct ? S.acct.buyingPower ?? S.acct.cash : null;
    if (!opens && S.mode === "risk") S.mode = "all";
    const word = { BUY: p ? "Buy more" : "Buy", SELL: "Sell", SHORT: p ? "Short more" : "Short", COVER: "Buy back" };
    $("pOrder").innerHTML = `<div class="ohead">Practice order <span class="tag ${S.side === "BUY" ? "buy" : "sell"}">${act}</span></div><div class="obody">
      <div class="oinst"><span>${badge(S.sym)} <b>${esc(disp(S.sym))}</b></span><span>${esc((q && q.name) || "")}</span></div>
      ${idx ? `<div class="omsg dim">${inst(S.sym).assetClass === "index" ? `${esc(disp(S.sym))} is an index, which can't be traded directly. Pick its future or an ETF from the markets list.` : `${esc(disp(S.sym))} is quoted in ${esc(curOf(S.sym))}, so this US-dollar account can't value it correctly. Trade dollar-quoted pairs instead (Forex Majors / Forex vs USD).`}</div>` : `
      <div class="sides"><button type="button" class="side buy ${S.side === "BUY" ? "on" : ""}" data-side="BUY"><small>${word[action("BUY")].toUpperCase()}${cc ? " US$" : ""}</small><b>${fp ? fu(S.sym, fp.buy) : "—"}</b><em>${action("BUY") === "COVER" ? "closes your short" : "I think it goes up"}</em></button><button type="button" class="side sell ${S.side === "SELL" ? "on" : ""}" data-side="SELL"><small>${word[action("SELL")].toUpperCase()}${cc ? " US$" : ""}</small><b>${fp ? fu(S.sym, fp.sell) : "—"}</b><em>${action("SELL") === "SELL" ? "closes what you own" : "I think it goes down"}</em></button></div>
      <div class="fld"><span>How much</span><div class="qrow"><input id="qty" inputmode="decimal" aria-label="How much" value="${esc((S.mode === "risk" ? S.risk : S.mode === "all" ? "" : S.qty) || "")}" ${S.mode === "all" ? 'disabled placeholder="Everything"' : ""}><div class="seg" id="mode"><button type="button" data-m="amount" class="${S.mode === "amount" ? "on" : ""}">Dollars</button><button type="button" data-m="shares" class="${S.mode === "shares" ? "on" : ""}">${fut ? "Contracts" : inst(S.sym).assetClass === "crypto" ? "Coins" : "Shares"}</button>${opens ? `<button type="button" data-m="risk" class="${S.mode === "risk" ? "on" : ""}" title="Choose how much of the account you could lose. The size is worked out from your stop.">Risk %</button>` : `<button type="button" data-m="all" class="${S.mode === "all" ? "on" : ""}">All</button>`}</div></div>
        ${S.mode === "amount" && opens ? chips([[500, "$500"], [1000, "$1,000"], [5000, "$5,000"], ...(bp > 0 ? [[Math.floor(bp * 0.25), "25%"], [Math.floor(bp * 0.5), "50%"]] : [])], "data-amt") : S.mode === "risk" ? chips([["0.5", "0.5%"], ["1", "1%"], ["2", "2%"]], "data-amt") : ""}</div>
      <div class="fld"><span>When</span><div class="seg" id="otype"><button type="button" data-ot="market" class="${S.type === "market" ? "on" : ""}">Right now</button><button type="button" data-ot="limit" class="${S.type === "limit" ? "on" : ""}" title="${isNight(S.sym) ? "Trades now if the price is within your limit" : "Waits for a better price than now"}">${isNight(S.sym) ? "At my limit" : "At a better price"}</button><button type="button" data-ot="stop" class="${S.type === "stop" ? "on" : ""}" title="Waits until the price breaks through a level">On a breakout</button></div>
        ${S.type === "market" ? "" : `<div class="qrow trig"><input id="trig" inputmode="decimal" aria-label="Order price" value="${esc(S.trigger || "")}"><small>${S.type === "limit" ? `Waits until you can ${S.side === "BUY" ? "buy at this price or lower" : "sell at this price or higher"}.` : `Waits until the price ${S.side === "BUY" ? "rises" : "falls"} to this level.`} Or drag the line on the chart.</small></div>`}${isNight(S.sym) ? `<p class="nightline">${S.type === "limit" ? "Overnight fills only inside the 20% price band." : "Overnight takes limit orders only, so this waits until 4 AM ET. Choose “At my limit” to trade now."} Stop losses act from 4 AM. <a href="/market-hours.html" target="_blank" rel="noopener">Trading hours</a></p>` : ""}</div>
      ${bracketsHtml(opens ? (act === "BUY" ? "long" : "short") : null)}
      <div id="outcome"></div>
      ${opens ? `<details class="note" ${S.why ? "open" : ""}><summary>Add why you're taking this trade</summary><input id="why" maxlength="280" autocomplete="off" aria-label="Why this trade" placeholder="Like: bounced off support twice" value="${esc(S.why || "")}"><small>Saved to your Decision Journal so you can learn from it later.</small></details>` : ""}
      ${S.review && S.checks ? checksHtml(S.checks) : ""}
      <div class="acts one">${S.review ? '<button type="button" class="act" id="oBack">Back</button>' : ""}<button type="button" class="act go ${S.side === "BUY" ? "buy" : "sell"}" id="oGo" ${S.busy ? "disabled" : ""}>${S.busy ? "Sending…" : S.review ? `Confirm: ${word[act]} ${esc(disp(S.sym))}` : `${word[act]} ${esc(disp(S.sym))}`}</button></div>
      <label class="oneclick"><input type="checkbox" id="oneClick" ${S.oneClick ? "checked" : ""}> Skip the confirm step</label>
      <div class="est" id="est"></div>`}
      <div class="omsg" id="oMsg" role="status">${S.msg || ""}</div></div>`;
    wireNew(); renderEst();
  }
  // stop loss / take profit block; dir = the position this order opens ("long"/"short"), null when it only closes
  function bracketsHtml(dir) {
    if (!dir) return "";
    return `<div class="brk"><label class="hd sl"><span>Stop Loss</span><input type="checkbox" id="slOn" ${S.sl.on ? "checked" : ""}></label><span class="mid">Price</span><label class="hd tp"><span>Take Profit</span><input type="checkbox" id="tpOn" ${S.tp.on ? "checked" : ""}></label>
      <input class="px" id="slPx" inputmode="decimal" placeholder="${dir === "long" ? "below price" : "above price"}${curOf(S.sym) && !isFx(S.sym) ? " (US$)" : ""}" value="${esc(S.sl.px)}" ${S.sl.on ? "" : "disabled"}><span class="mid">from now</span><input class="px" id="tpPx" inputmode="decimal" placeholder="${dir === "long" ? "above price" : "below price"}${curOf(S.sym) && !isFx(S.sym) ? " (US$)" : ""}" value="${esc(S.tp.px)}" ${S.tp.on ? "" : "disabled"}>
      <div class="val" id="slVal">—</div><span class="mid"></span><div class="val" id="tpVal">—</div></div>`;
  }
  function wireBrackets() {
    const sync = () => { S.sl = { on: $("slOn").checked, px: $("slPx").value }; S.tp = { on: $("tpOn").checked, px: $("tpPx").value }; $("slPx").disabled = !S.sl.on; $("tpPx").disabled = !S.tp.on; S.review = false; S.auto = false; if (!S.edit) { const no = !S.sl.on; if (S.noStops !== no) { S.noStops = no; save(); } } if (S.edit) renderEditVals(); else renderEst(); drawPosLines(); };
    for (const id of ["slOn", "tpOn", "slPx", "tpPx"]) if ($(id)) $(id).addEventListener(id.endsWith("On") ? "change" : "input", sync);
  }
  function wireNew() {
    const fresh = () => { S.review = false; S.checks = null; };
    document.querySelectorAll("#pOrder [data-side]").forEach((b) => (b.onclick = () => { S.side = b.dataset.side; fresh(); S.auto = true; S.msg = ""; if (S.type !== "market") S.trigger = suggestTrigger(); if (/SELL|COVER/.test(action(S.side))) S.mode = "all"; else if (S.mode === "all") S.mode = "amount"; renderNew(); drawPosLines(); }));
    if ($("mode")) $("mode").onclick = (e) => { const b = e.target.closest("[data-m]"); if (!b) return; if (b.dataset.m !== S.mode && b.dataset.m !== "risk") S.qty = b.dataset.m === "amount" ? "1000" : ""; S.mode = b.dataset.m; fresh(); if (S.mode === "risk") { S.risk = S.risk || "1"; S.noStops = false; S.sl.on = true; } renderNew(); drawPosLines(); };
    document.querySelectorAll("#pOrder [data-amt]").forEach((b) => (b.onclick = () => { if (S.mode === "risk") S.risk = b.dataset.amt; else S.qty = b.dataset.amt; fresh(); renderNew(); drawPosLines(); }));
    if ($("otype")) $("otype").onclick = (e) => { const b = e.target.closest("[data-ot]"); if (!b) return; S.type = b.dataset.ot; S.trigger = S.type === "market" ? "" : suggestTrigger(); S.auto = true; fresh(); renderNew(); drawPosLines(); };
    if ($("trig")) $("trig").addEventListener("input", () => { S.trigger = $("trig").value; fresh(); autoLevels(true); renderEst(); drawPosLines(); });
    if ($("why")) $("why").addEventListener("input", () => { S.why = $("why").value; });
    if ($("qty")) $("qty").addEventListener("input", () => { if (S.mode === "risk") S.risk = $("qty").value; else S.qty = $("qty").value; const was = S.review; fresh(); if (was) { renderNew(); $("qty").focus(); } else renderEst(); drawPosLines(); });
    if ($("slOn")) wireBrackets();
    if ($("oBack")) $("oBack").onclick = () => { fresh(); S.msg = ""; renderNew(); };
    if ($("oneClick")) $("oneClick").onchange = () => { S.oneClick = $("oneClick").checked; save(); };
    if ($("oGo")) $("oGo").onclick = placeOrder;
  }
  // a waiting order starts at the nearest level on the side it needs
  const isNight = (s) => { try { return I.marketStatus(inst(s)).code === "NIGHT"; } catch { return false; } };
  function suggestTrigger() { const q = S.quotes[S.sym], px = q && livePx(q); if (!(px > 0) || foreign(S.sym)) return ""; const buy = S.side === "BUY"; if (S.type === "limit" && isNight(S.sym)) return String(+(px * (buy ? 1.003 : 0.997)).toFixed(Math.max(2, dec(S.sym, px)))); const below = (S.type === "limit") === buy, z = LVL.sym === S.sym ? (below ? LVL.z.below[0] : LVL.z.above[0]) : null, v = z ? (S.type === "limit" ? z.price : below ? z.lo * 0.9998 : z.hi * 1.0002) : px * (below ? 0.997 : 1.003); return String(+v.toFixed(Math.max(2, dec(S.sym, px)))); }
  const checksHtml = (list) => `<ul class="chk">${list.length ? list.map((x) => `<li class="${x.level}">${esc(x.text)}</li>`).join("") : '<li class="ok">Checked size, stop, earnings and overlap: nothing to flag.</li>'}</ul>`;
  // The order's size. Risk mode works it out from the stop; the rest is what you typed.
  function sized(act, usd, p) {
    const mult = (p && p.mult) || (I.multiplierOf ? I.multiplierOf(inst(S.sym)) : 1) || 1;
    if (S.mode !== "risk") return { ...T.estimate({ side: act, mode: S.mode, qty: S.qty, price: usd, cost: cost(S.sym, S.mode === "amount" ? +S.qty || 0 : (S.mode === "all" ? (p ? p.shares : 0) : +S.qty || 0) * (usd || 0) * mult), held: p ? p.shares : 0 }), mult };
    const r = T.riskSize({ equity: S.acct && S.acct.value, riskPct: S.risk, entry: usd, stop: S.sl.on ? S.sl.px : null, dir: act === "SHORT" ? "short" : "long", cost: cost(), mult, buyingPower: S.acct ? S.acct.buyingPower ?? S.acct.cash : 0, whole: inst(S.sym).assetClass === "future" });
    return r.ok ? { ok: true, shares: r.shares, value: r.shares * usd, fees: r.shares * usd * cost(S.sym, r.shares * usd * mult), risk: r.risk, capped: r.capped, mult } : { ...r, mult };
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
  // what is real behind the cost shown: the bid and ask, the fee to borrow, and whether the order is too large to fill at once
  function termsNote(act, e, usd, mult) {
    const v = (LQ.get(S.sym) || {}).v; if (!v || v.cls !== "stock") return ""; const out = [v.half != null ? `real spread, ${fpx(S.sym, v.bid)} to ${fpx(S.sym, v.ask)}` : "estimated spread"], b = v.borrow;
    if (act === "SHORT" && b) out.push(b.shares ? `borrow fee ${(b.fee * 100).toFixed(2)}% a year, ${b.shares >= 1e7 ? "over 10 million" : b.shares.toLocaleString("en-US")} shares available` : '<span class="down">no shares to borrow</span>');
    const room = v.flow > 0 ? v.flow * 0.1 : v.adv > 0 ? v.adv / 3900 * ({ pre: 0.05, post: 0.05, night: 0.02 }[v.session] || 1) : Infinity, n = Math.ceil(e.shares * usd * mult / Math.max(room, usd)); if (n > 1) out.push(`fills over about ${n} minutes`);
    return ` <span class="dim">(${out.join("; ")})</span>`;
  }
  function renderEst() {
    const el = $("est"); if (!el) return;
    const q = S.quotes[S.sym], act = action(S.side), p = posOf(S.sym);
    const usd = S.type !== "market" ? (+S.trigger > 0 ? +S.trigger : null) : q && q.price > 0 ? usdOf(S.sym, livePx(q)) : null;
    const e = usd > 0 || S.type === "market" ? sized(act, usd, p) : { ok: false, why: "Enter the price to wait for.", mult: 1 };
    if (S.type === "market" && q && q.price > 0 && usd == null) { el.innerHTML = `<span>Waiting for the ${esc(curOf(S.sym))} → US$ rate…</span>`; return; }
    const bp = S.acct ? S.acct.buyingPower ?? S.acct.cash : null, mult = e.mult;
    el.innerHTML = e.ok ? `${act} ≈ <b>${T.num(e.shares, e.shares % 1 ? 4 : 0)}</b> × ${curOf(S.sym) && !isFx(S.sym) ? `US${fus(usd)} <span class="dim">(${fpx(S.sym, q.price)} ${esc(curOf(S.sym))})</span>` : fpx(S.sym, livePx(q))}${mult > 1 ? ` × ${mult}` : ""} = <b>${T.usd(e.value * mult)}</b> · costs ${T.usd(e.fees * mult)}${termsNote(act, e, usd, mult)}<br>${e.risk ? `Stopped out, you lose about <b class="down">${T.usd(e.risk)}</b> (${T.pct(e.risk / S.acct.value * 100).slice(1)} of the account)${e.capped ? ". Your cash, not the risk, limited the size" : ""}<br>` : ""}Buying power ${T.usd(bp, 0)}${p ? ` · you hold ${T.num(p.shares, p.shares % 1 ? 4 : 0)} ${p.dir}` : ""}` : `<span>${esc(e.why)}</span>`;
    // P&L at the stop / target for the size being opened
    if ($("slVal")) { const entry = usd, sh = e.ok ? e.shares : 0, dir = act === "SHORT" ? "short" : "long";
      const put = (id, on, px) => { const x = on && +px > 0 && sh ? T.levelPnl({ dir, entry, shares: sh, mult, level: +px }) : null; $(id).innerHTML = x ? `<span class="${cls(x.usd)}">${T.pct(x.pct)}</span>` : "—"; };
      put("slVal", S.sl.on, S.sl.px); put("tpVal", S.tp.on, S.tp.px);
      // the trade in one picture: what it costs you if wrong, what it makes if right
      const at = (on, px) => (on && +px > 0 && sh ? T.levelPnl({ dir, entry, shares: sh, mult, level: +px }) : null), lose = at(S.sl.on, S.sl.px), win = at(S.tp.on, S.tp.px), out = $("outcome");
      if (out) { const fee = (e.fees || 0) * mult * 2, L = lose && lose.usd < 0 ? fee - lose.usd : null, W = win && win.usd > 0 ? win.usd - fee : null, rr = L && W > 0 ? W / L : null, wrong = (lose && lose.usd >= 0) || (win && win.usd <= 0);
        out.innerHTML = !sh || !/BUY|SHORT/.test(act) ? "" : wrong ? `<p class="warnline">Your ${lose && lose.usd >= 0 ? "stop" : "target"} is on the wrong side of the price.</p>` : `<div class="oc">${L ? `<div class="l" style="flex:${rr ? Math.max(0.35, 1 / rr) : 1}"><small>If it hits your stop</small><b>−${T.usd(L).replace(/^\+/, "")}</b></div>` : '<div class="l none" style="flex:1"><small>No stop loss</small><b>No limit on the loss</b></div>'}${W != null ? `<div class="w" style="flex:1"><small>If it hits your target</small><b>${W > 0 ? "+" : ""}${T.usd(W)}</b></div>` : ""}</div>${W != null && W <= 0 ? '<p class="warnline">The target is so close that trading costs would eat the whole gain.</p>' : ""}${rr ? `<p class="rr">You risk $1 to make <b class="${rr >= 1.5 ? "up" : "down"}">$${rr.toFixed(2)}</b>. ${rr < 1 ? "The loss would be bigger than the win." : `It has to work more than ${Math.ceil(100 / (1 + rr))}% of the time to pay off.`} Both figures include costs.${S.auto && S.plan ? ` Stop set ${S.plan.stopFrom ? `just past ${dir === "long" ? "support" : "resistance"} at ${fpx(S.sym, S.plan.stopFrom.price)}` : "from how much it normally moves"}.` : ""}</p>` : ""}`; } }
  }
  async function placeOrder() {
    const q = S.quotes[S.sym], act = action(S.side), p = posOf(S.sym);
    const usd = S.type !== "market" ? (+S.trigger > 0 ? +S.trigger : null) : q && q.price > 0 ? usdOf(S.sym, livePx(q)) : null, opens = /BUY|SHORT/.test(act), e = usd > 0 || S.type === "market" ? sized(act, usd, p) : { ok: false, why: "Enter the price to wait for.", mult: 1 };
    if (!S.review && !(S.oneClick && e.ok)) {
      if (!e.ok && (S.mode === "risk" || S.type !== "market" || (q && q.price))) { S.msg = `<span class="down">${esc(e.why)}</span>`; renderNew(); return; }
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
    if (S.type !== "market") { body.type = S.type; body.trigger = +S.trigger; }
    if (opens) { if (S.sl.on) body.stop = S.sl.px; if (S.tp.on) body.target = S.tp.px; } // attached on the server in the same step as the fill, also for orders that wait
    S.busy = true; renderNew();
    try {
      const r = await post("/api/mytrader/order", body);
      if (r.filled) { S.msg = `<span class="up">FILLED</span> ${esc(r.trade.side)} ${T.num(r.trade.shares, r.trade.shares % 1 ? 4 : 0)} ${esc(disp(r.trade.sym))} @ ${fq(r.trade.sym, r.trade.price)}${r.trade.pnl != null ? ` · <span class="${cls(r.trade.pnl)}">${T.usd(r.trade.pnl)}</span>` : ""}`;
        if (why && J && window.MDDesk) { // the reason goes to the Decision Journal with the real fill
          const made = J.make({ symbol: r.trade.sym, dir: act === "SHORT" ? "short" : "long", entry: r.trade.price, stop: S.sl.on ? S.sl.px : null, target: S.tp.on ? S.tp.px : null, why, wrong: S.sl.on ? "" : "No stop was set when this was opened.", tradeId: r.trade.id, at: r.trade.t });
          if (made.error) S.msg += ` · <span class="dim">reason not saved to the journal: ${esc(made.error)}</span>`; else { window.MDDesk.set("journal", J.add(window.MDDesk.get("journal", []), made.entry)); S.msg += " · reason saved to your journal"; }
        }
        if (opens && (S.sl.on || S.tp.on)) S.msg += ` · ${S.sl.on ? `stop ${esc(S.sl.px)}` : ""}${S.sl.on && S.tp.on ? ", " : ""}${S.tp.on ? `target ${esc(S.tp.px)}` : ""} set. Drag them on the chart to move them.`; }
      else S.msg = `<span class="amb">WAITING</span> ${esc(r.why || "Fills at the first fresh price after your order.")}${opens && (S.sl.on || S.tp.on) ? " Your stop and target are saved with it." : ""}`;
      S.why = ""; S.checks = null; S.type = "market"; S.trigger = ""; S.auto = true; S.side = "BUY"; if (S.mode === "all") S.mode = "amount"; if (S.mode !== "risk") S.qty = S.mode === "amount" ? "1000" : "";
    } catch (err) { S.msg = `<span class="down">${esc(err.message || "Order failed")}</span>`; }
    S.busy = false; S.review = false; await loadAcct(); renderOrder();
  }
  // edit an open position: stop loss / take profit, or close it
  function renderEdit() {
    const p = posOf(S.edit);
    $("pOrder").innerHTML = `<div class="ohead">✎ Edit open position <span class="tag ${p.dir === "short" ? "sell" : "buy"}">${p.dir === "short" ? "SHORT" : "LONG"}</span></div><div class="obody">
      <div class="oinst"><span>${badge(p.sym)} <b>${esc(disp(p.sym))}</b></span><span>${T.num(p.shares, p.shares % 1 ? 4 : 0)} @ ${fq(p.sym, p.cost)} → <span class="${cls(p.pnl)}">${fq(p.sym, p.price)}</span></span></div>
      ${bracketsHtml(p.dir)}
      <div class="est" id="est">Open P&amp;L <b class="${cls(p.pnl)}">${T.usd(p.pnl)}</b> · value ${T.usd(p.value)} · checked on every live trade, even with this page closed. A hit closes the whole position at that price plus modeled costs. You can also drag the lines on the chart.</div>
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
  let heldSig = null;
  async function loadAcct() { try { S.acct = await api("/api/mytrader"); } catch (e) { $("sums").innerHTML = `<div><span>ACCOUNT</span><b class="down">${esc(e.message)}</b></div>`; return; } renderAcct(); renderStatus(); drawPosLines(); drawBotMarkers(); renderGuide();
    // a stop, target or waiting order filled on its own: the ticket must stop saying "Buy more" (never while someone is typing in it)
    const sig = S.acct.positions.map((p) => `${p.sym}${p.dir}${p.shares}`).join(), changed = heldSig != null && sig !== heldSig; if (!changed) heldSig = sig; else if (!S.edit && !S.review && !S.busy && !$("pOrder").contains(document.activeElement)) { heldSig = sig; renderOrder(); } }
  function renderAcct() {
    const d = S.acct; if (!d) return; const pnl = d.positions.reduce((a, p) => a + (p.pnl || 0), 0), bp = d.buyingPower ?? d.cash;
    const closed = d.trades.filter((t) => t.pnl != null);
    $("tabs").innerHTML = [["pos", "Positions", d.positions.length], ["pend", "Pending", d.pending.length], ["closed", "Closed Positions", null], ["prog", "My progress", null], ["bal", "Balance", null], ["trades", "Trades", null]]
      .map(([k, n, c]) => `<button data-t="${k}" class="${S.tab === k ? "on" : ""}">${n}${c != null ? `<em>${c}</em>` : ""}</button>`).join("");
    $("sums").innerHTML = [["CASH", T.usd(d.cash), ""], ["OPEN P&L", T.usd(pnl), cls(pnl)], ["EQUITY", T.usd(d.value), ""], ["IN POSITIONS", T.usd(d.value - bp), ""], ["BUYING POWER", T.usd(bp), ""]].map(([l, v, c]) => `<div><span>${l}</span><b class="${c}">${v}</b></div>`).join("");
    let h = "";
    const bare = T.unprotected(d.positions, d.value);
    if (S.tab === "pos") h = d.positions.length ? `${bare.count ? `<div class="bare" role="status"><b>${bare.count === d.positions.length ? (bare.count === 1 ? "Your position has" : `None of your ${bare.count} positions have`) : `${bare.count} of ${d.positions.length} positions have`} ${bare.count === d.positions.length && bare.count > 1 ? "a" : "no"} stop loss.</b> That is ${T.usd(bare.value, 0)}${bare.weight != null ? `, ${Math.round(bare.weight * 100)}% of the account` : ""}.</div>` : ""}<table><thead><tr><th class="l">Instrument</th><th class="l">Side</th><th>Size</th><th>Entry → Market</th><th>Stop Loss</th><th>Take Profit</th><th>Exposure</th><th>Opened (ET)</th><th>Today</th><th>Profit &amp; Loss</th><th>Actions</th></tr></thead><tbody>${d.positions.map((p) => `<tr class="${p.sym === S.edit ? "on" : ""}">
        <td class="l"><span class="sym ins" data-go="${esc(p.sym)}">${badge(p.sym)}${esc(disp(p.sym))}</span></td><td class="l ${p.dir === "short" ? "down" : "up"}">${p.dir === "short" ? "SELL" : "BUY"}</td><td>${shn(p.shares)}</td>
        <td>${fq(p.sym, p.cost)} → <span class="${cls(p.pnl)}">${p.priced ? fq(p.sym, p.price) : "unavailable"}</span></td><td>${p.stop != null ? fq(p.sym, p.stop) : `<button type="button" class="nostop" data-edit="${esc(p.sym)}" data-stop="1">No stop · set</button>`}</td><td>${p.target != null ? fq(p.sym, p.target) : "—"}</td>
        <td>${T.usd(p.value)}</td><td>${when(p.at)}</td><td class="${cls(p.dayPct)}">${T.pct(p.dayPct)}</td><td class="${cls(p.pnl)}">${T.usd(p.pnl)}</td>
        <td><button class="ibtn" data-edit="${esc(p.sym)}" title="Stop loss / take profit">✎</button><button class="ibtn" data-close="${esc(p.sym)}" title="Close">✕</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty">No open positions. Pick a symbol, choose Buy or Short, and place your first practice trade.</div>`;
    if (S.tab === "pend") h = d.pending.length ? `<table><thead><tr><th class="l">Placed (ET)</th><th class="l">Side</th><th class="l">Instrument</th><th>Size</th><th>Waits for</th><th>Stop / target</th><th class="l">Note</th><th></th></tr></thead><tbody>${d.pending.map((o) => `<tr><td class="l">${when(o.at)}</td><td class="l ${/BUY|COVER/.test(o.side) ? "up" : "down"}">${esc(o.side)}</td><td class="l"><span class="sym" data-go="${esc(o.sym)}">${esc(disp(o.sym))}</span></td><td>${o.all ? "All" : o.shares != null ? shn(o.shares) : T.usd(o.amount, 0)}${o.filled ? ` <span class="dim">(${shn(o.filled)} filled)</span>` : ""}</td><td>${o.trigger != null ? `${o.type === "limit" ? "Limit" : "Stop"} ${fq(o.sym, o.trigger)}` : o.filled ? "The next piece" : "First fresh price"}</td><td>${o.stop != null ? fq(o.sym, o.stop) : "—"} / ${o.target != null ? fq(o.sym, o.target) : "—"}</td><td class="l why">${esc(o.note || "")}</td><td><button class="ibtn" data-cancel="${esc(o.id)}">Cancel</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty">No waiting orders. Limit and stop orders wait here until the price reaches them, and so do orders placed while a market is closed.</div>`;
    if (S.tab === "closed") h = closed.length ? `<table><thead><tr><th class="l">Closed (ET)</th><th class="l">Instrument</th><th class="l">Action</th><th>Size</th><th>Exit</th><th>Profit &amp; Loss</th><th class="l">Why</th></tr></thead><tbody>${closed.slice(0, 200).map((t) => `<tr><td class="l">${when(t.t)}</td><td class="l"><span class="sym" data-go="${esc(t.sym)}">${esc(disp(t.sym))}</span></td><td class="l">${esc(t.side)}</td><td>${t.shares != null ? shn(t.shares) : "—"}</td><td>${fpx(t.sym, t.price)}</td><td class="${cls(t.pnl)}">${T.usd(t.pnl)}</td><td class="l why">${esc(t.auto || t.note || "")}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">No closed positions yet.</div>`;
    if (S.tab === "trades") h = d.trades.length ? `<table><thead><tr><th class="l">Time (ET)</th><th class="l">Action</th><th class="l">Instrument</th><th>Size</th><th>Price</th><th>Amount</th><th class="l">Note</th></tr></thead><tbody>${d.trades.slice(0, 300).map((t) => `<tr><td class="l">${when(t.t)}</td><td class="l ${/BUY|COVER/.test(t.side) ? "up" : /SELL|SHORT/.test(t.side) ? "down" : "dim"}">${esc(t.side)}</td><td class="l"><span class="sym" data-go="${esc(t.sym)}">${esc(disp(t.sym))}</span></td><td>${t.shares != null ? shn(t.shares) : "—"}</td><td>${fpx(t.sym, t.price)}</td><td>${T.usd(t.amount)}</td><td class="l why">${esc(t.auto || t.note || "")}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">No trades yet.</div>`;
    if (S.tab === "prog") h = progressHtml(d);
    if (S.tab === "bal") { const s = d.stats || {}, ret = d.value / d.startValue - 1, spx = d.spx0 && d.spxNow ? d.spxNow / d.spx0 - 1 : null;
      h = `<div class="bal">${[["EQUITY", T.usd(d.value)], ["START", T.usd(d.startValue, 0)], ["RETURN", T.pct(ret * 100)], ["S&P 500 SAME DATES", spx != null ? T.pct(spx * 100) : "—"], ["CASH", T.usd(d.cash)], ["BUYING POWER", T.usd(bp)], ["CLOSED TRADES", String(s.closed || 0)], ["WIN RATE", s.winRate != null ? Math.round(s.winRate * 100) + "%" : "—"], ["REALIZED P&L", T.usd(s.realized)], ["COSTS PAID", T.usd((s.costs || 0) + (s.borrow || 0))], ["DIVIDENDS", T.usd(s.dividends || 0)], ["CASH INTEREST", T.usd(s.interest || 0)]].map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join("")}</div>
        <div class="rules">Paper money with the bots' rules: fills at a live quote at most ${Math.round(d.rules.maxQuoteAge / 60000)} min old (otherwise the first fresh quote after your order), costs from the real bid and ask when available, otherwise estimated from how much each stock trades, large orders filled a piece at a time, no leverage (futures fully cash-backed), shorts reserve 2× their value, pay the real borrow fee from Interactive Brokers' list (estimated if it is unavailable) and dividends, and an automatic buy-back ${Math.round(d.rules.shortStop * 100)}% above entry. Stops and targets are compared with every live trade and fill at the price after the level is reached, which can be worse than the level.${d.durable ? "" : ' <span class="down">Not saved between server restarts.</span>'}</div>`; }
    $("abody").innerHTML = h;
  }
  function progressHtml(d) {
    const x = d.practice || {}, s = d.stats || {}; if (!x.closed) return '<div class="empty">Close your first trade and this page shows what is working: how often you win, how big your wins and losses are, and what to fix.</div>';
    const tips = [], ratio = x.avgWin > 0 && x.avgLoss < 0 ? x.avgWin / -x.avgLoss : null, bare = T.unprotected(d.positions, d.value);
    if (x.closed < 20) tips.push(`${x.closed} closed trade${x.closed === 1 ? "" : "s"} is too few to judge a method. Aim for 20 or more with the same rules.`);
    if (ratio != null && ratio < 1) tips.push(`Your average loss (${T.usd(x.avgLoss)}) is bigger than your average win (${T.usd(x.avgWin)}). Cut losses sooner, or let winners run to the target.`);
    if (ratio != null && s.winRate != null && s.winRate * x.avgWin + (1 - s.winRate) * x.avgLoss < 0) tips.push(`At your win rate of ${Math.round(s.winRate * 100)}%, wins need to average at least ${T.usd(-x.avgLoss * (1 - s.winRate) / Math.max(0.01, s.winRate))} to break even.`);
    if (x.byHand > x.stops + x.targets && x.closed >= 5) tips.push(`You closed ${x.byHand} of ${x.closed} trades by hand before a stop or target was reached. Letting the plan finish makes results easier to learn from.`);
    if (bare.count) tips.push(`${bare.count} open position${bare.count === 1 ? " has" : "s have"} no stop loss.`);
    return `<div class="bal">${[["CLOSED TRADES", x.closed], ["WIN RATE", s.winRate != null ? Math.round(s.winRate * 100) + "%" : "—"], ["AVERAGE WIN", x.avgWin != null ? T.usd(x.avgWin) : "—"], ["AVERAGE LOSS", x.avgLoss != null ? T.usd(x.avgLoss) : "—"], ["PER TRADE", T.usd(x.perTrade)], ["BEST / WORST", `${T.usd(x.best, 0)} / ${T.usd(x.worst, 0)}`], ["ENDED BY", `${x.targets} target, ${x.stops} stop, ${x.byHand} by hand`]].map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join("")}</div><ul class="tips">${tips.map((t) => `<li>${esc(t)}</li>`).join("") || "<li>Nothing to flag: your wins are bigger than your losses and your open positions have stops.</li>"}</ul>`;
  }
  function renderGuide() {
    const el = $("guide"); if (!el) return; const show = !S.guideOff && !watchedBot && S.acct && !S.acct.trades.length; el.hidden = !show; if (!show || el.innerHTML) return;
    el.innerHTML = `<div class="gh"><b>Your first practice trade</b><button type="button" id="guideX" aria-label="Hide this guide">✕</button></div><ol><li><b>Read the chart.</b> Red zones are resistance: price turned down there before. Green zones are support: it turned up there.</li><li><b>Pick a side.</b> Buy if you think it rises, Short if you think it falls.</li><li><b>Check the stop and target.</b> They are filled in from those zones. Drag their lines on the chart to change them.</li><li><b>Press the button.</b> The position closes by itself at the stop or the target, even with this page closed.</li></ol>`;
    $("guideX").onclick = () => { S.guideOff = true; save(); el.hidden = true; };
  }
  $("tabs").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) { S.tab = b.dataset.t; renderAcct(); } };
  $("abody").onclick = async (e) => {
    const g = e.target.closest("[data-go]"); if (g) return setSym(g.dataset.go);
    const ed = e.target.closest("[data-edit]"); if (ed) { editPos(ed.dataset.edit); if (ed.dataset.stop) { const p = posOf(ed.dataset.edit), g = p && LVL.sym === p.sym && LV.plan({ dir: p.dir, price: p.price || p.cost, zones: LVL.z, unit: LVL.unit }); if (g && !foreign(p.sym)) S.sl.px = String(g.stop); S.sl.on = true; renderOrder(); $("slPx")?.focus(); } return; }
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
    if (!watchedBot) { // your own fills
      const own = last && loadedChart?.sym === sym && !loadedChart.usd ? (S.acct?.trades || []).filter((t) => t.sym === sym && /^(BUY|SELL|SHORT|COVER)$/.test(t.side) && !curOf(sym)) : [], ms = [];
      for (const t of own) { const sec = t.t / 1000; if (sec < c[0].time) continue; let i = c.findLastIndex((b) => b.time <= sec); if (i < 0) continue; const buy = t.side === "BUY" || t.side === "COVER"; ms.push({ time: c[i].time, position: buy ? "belowBar" : "aboveBar", color: t.pnl != null ? (t.pnl >= 0 ? "#21c37a" : "#ff5c5c") : buy ? "#21c37a" : "#ff5c5c", shape: buy ? "arrowUp" : "arrowDown", text: `${t.side}${t.pnl != null ? " " + T.usd(t.pnl) : ""}` }); }
      ms.sort((a, b) => a.time - b.time); const sg = JSON.stringify(ms); if (sg !== lastTrips) { lastTrips = sg; lastMarkers = sg; price.setMarkers(ms); for (const sr of tripSeries) try { main.removeSeries(sr); } catch {} tripSeries = []; } return;
    }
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
    if (changed) { S.pend = null; S.tape = []; loadLevels(); loadChart(true); loadQuotes([sym]); }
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
  const link = new URLSearchParams(location.search), linkedBot = link.get("bot"), linkedSym = T.cleanSym(link.get("sym") || "");
  // A link from the trade plan or a typed command: /trade?sym=NVDA&side=BUY&stop=…&target=…&risk=1. It only fills in the ticket.
  function openLinked() {
    setSym(linkedSym); if (/^(BUY|SELL)$/.test(link.get("side") || "")) S.side = link.get("side"); const sl = +link.get("stop"), tp = +link.get("target"), rk = +link.get("risk");
    if (sl > 0) { S.auto = false; S.sl = { on: true, px: String(sl) }; if (tp > 0) S.tp = { on: true, px: String(tp) }; if (rk > 0 && rk <= 10) { S.mode = "risk"; S.risk = String(rk); } }
    save(); renderOrder(); history.replaceState(null, "", "/trade");
  }
  if (Object.hasOwn(BOT_NAMES, linkedBot)) selectBot(botButtons.querySelector(`[data-bot="${linkedBot}"]`), false);
  else {
    const first = Promise.race([loadAcct(), new Promise((r) => setTimeout(r, 4000))]); // open on something you hold
    first.then(() => { if (watchedBot) return; if (linkedSym) return openLinked(); const s = T.startSymbol(S.sym, S.acct?.positions); if (s !== S.sym) { S.sym = s; $("fav").textContent = S.fav.includes(s) ? "★" : "☆"; renderMarkets(); } loadChart(true); loadQuotes(); renderOrder(); loadLevels(); });
  }
  setInterval(() => { if (!document.hidden) loadQuotes(); }, 15_000);
  setInterval(() => { if (!document.hidden && watchedBot?.data) loadChart(false); }, 5_000); // live price on the trader's open trades
  setInterval(() => { if (!document.hidden && !watchedBot) loadAcct().then(() => { if (S.edit) renderEditVals(); }); }, 15_000);
  setInterval(() => { if (!document.hidden && !watchedBot && S.acct && (S.acct.positions.length || S.acct.pending.length) && !ov.dragging) loadAcct(); }, 3_000); // a stop, target or waiting order can fill at any moment
  setInterval(() => { if (!document.hidden && !watchedBot && intraday() && Date.now() - lastAuto >= (nightNow() ? 30_000 : 45_000)) { lastAuto = Date.now(); loadChart(false); } }, 15_000); // overnight: new Robinhood minute bars twice a minute
})();
