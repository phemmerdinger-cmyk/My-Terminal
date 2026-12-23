/* Practice a past day: one real trading day, minute by minute. Rules in replay-core.js, costs in cost-core.js, prices from
 * /api/replay-day (owner only). Results stay in MDDesk "learning" and never touch the live practice account. */
(function () {
  "use strict";
  if (typeof S === "undefined" || typeof VIEW === "undefined" || VIEW) return;
  const R = window.MDReplay, C = window.MDCost, LV = window.MDLevels, T = window.MDTrade, ok = Number.isFinite, $id = (i) => document.getElementById(i);
  const usd = (n, d = 2) => (ok(n) ? (n < 0 ? "−$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—"), pc = (x, d = 2) => (ok(x) ? (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x * 100).toFixed(d) + "%" : "—"), tone = (x) => (x > 0 ? "up" : x < 0 ? "down" : "");
  const clock = (t) => new Date(t * 1000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }), dayN = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  let G = null, D = null, hide = false, timer = 0, chart = null, candle, volume, lines = [], side = "BUY", auto = true, days = [], saved = false, seq = 0;
  const past = () => { const v = window.MDDesk ? window.MDDesk.get("learning", {}) : {}; return Array.isArray(v.replays) ? v.replays : []; };
  const bars = () => [...D.before, ...G.bars.slice(0, G.i + 1)], rate = (dollars = 0) => C.rate({ ...D.liq, price: R.last(G).close, dollars });

  function open() {
    const el = $id("tab-pastday"); if (el.firstChild) return;
    el.innerHTML = `<div class="fx-head"><div><h1>Practice a past day</h1><p class="fx-sub">Trade a real day from the last seven weeks with the rest of it hidden. Orders fill at the next bar's opening price plus costs, so you can't trade a price you have already seen.</p></div></div>
      <form class="dp-f" id="rpF"><label>Stock or fund<input class="field" id="rpS" value="SPY" autocomplete="off" spellcheck="false"></label><label>Day<select class="field" id="rpD"><option value="">Surprise me (date hidden)</option></select></label><button class="btn" id="rpGo">Start</button></form>
      <div id="rpMsg" role="status"></div><div id="rpBody" hidden><div class="rp"><div class="rp-c"><div class="rp-h"><b id="rpT"></b><span id="rpP"></span></div><div id="rpChart"></div>
        <div class="rp-b"><button type="button" class="btn" data-rp="play" id="rpPlay">Play</button><button type="button" class="btn ghost" data-rp="1">Next bar</button><button type="button" class="btn ghost" data-rp="5">+5 bars</button><label>Speed <select class="field" id="rpV"><option value="1000">1 bar a second</option><option value="350" selected>3 a second</option><option value="100">10 a second</option></select></label><button type="button" class="btn ghost" data-rp="end">Finish the day</button></div></div>
        <div class="rp-o fx-card" id="rpO"></div></div><div id="rpR"></div></div><div id="rpL"></div>`;
    $id("rpF").onsubmit = (e) => { e.preventDefault(); start(); };
    el.addEventListener("click", (e) => { const b = e.target.closest("[data-rp]"); if (b) act(b.dataset.rp); });
    $id("rpV").onchange = () => { if (timer) { pause(); play(); } };
    $id("rpO").addEventListener("input", (e) => { if (e.target.id === "rpStop" || e.target.id === "rpTgt") auto = false; est(); });
    if (typeof attachSuggest === "function") attachSuggest("rpS", () => $id("rpF").requestSubmit()); history();
  }
  async function start() {
    const s = typeof normSym === "function" ? normSym($id("rpS").value) : $id("rpS").value.trim().toUpperCase(), day = $id("rpD").value, my = ++seq; if (!s) return; pause();
    $id("rpMsg").innerHTML = '<div class="fx-empty"><span class="spin"></span> Loading real prices…</div>'; $id("rpBody").hidden = true; $id("rpGo").disabled = true;
    try {
      const d = await api(`/api/replay-day?symbol=${encodeURIComponent(s)}&day=${day}`); if (my !== seq) return; if (d.error) throw new Error(d.error); D = d; hide = !day; saved = false; auto = true; side = "BUY";
      if (!days.length) { days = d.days; $id("rpD").insertAdjacentHTML("beforeend", days.map((x) => `<option value="${x}">${dayN(x)}</option>`).join("")); }
      G = R.create({ bars: d.bars, start: d.interval === "1m" ? 5 : 1 }); $id("rpMsg").textContent = ""; $id("rpBody").hidden = false; $id("rpR").innerHTML = ""; draw(); panel(); tick();
    } catch (e) { if (my === seq) $id("rpMsg").innerHTML = `<div class="fx-empty">${esc(`That day couldn't load: ${e.message}`)}</div>`; }
    if (my === seq) $id("rpGo").disabled = false;
  }
  function draw() {
    if (chart) { chart.remove(); chart = null; } if (!window.LightweightCharts) return void ($id("rpChart").textContent = "The chart library didn't load. Reload the page."); lines = [];
    chart = LightweightCharts.createChart($id("rpChart"), { autoSize: true, layout: { background: { color: "transparent" }, textColor: "#a8a8a8" }, grid: { vertLines: { color: "#1c1c1c" }, horzLines: { color: "#1c1c1c" } }, rightPriceScale: { borderColor: "#333" }, timeScale: { borderColor: "#333", timeVisible: true, secondsVisible: false, rightOffset: 8, tickMarkFormatter: clock }, localization: { timeFormatter: clock }, crosshair: { mode: 0 } });
    candle = chart.addCandlestickSeries({ upColor: "#2fbf71", downColor: "#ef5350", borderVisible: false, wickUpColor: "#2fbf71", wickDownColor: "#ef5350" }); volume = chart.addHistogramSeries({ priceScaleId: "", color: "#4a4a4a", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false }); volume.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const b = bars(); candle.setData(b); volume.setData(b.map((x) => ({ time: x.time, value: x.volume }))); chart.timeScale().setVisibleLogicalRange({ from: b.length - 90, to: b.length + 8 });
  }
  const zones = () => { const b = bars(), px = R.last(G).close; return LV.zones({ sets: [{ bars: b.slice(-400), weight: 1, name: "1m" }], price: px, unit: LV.atr(b, 14) * 4 }); };
  function levels() {
    if (!chart) return; for (const l of lines) candle.removePriceLine(l); lines = []; const add = (price, color, title, w = 1, st = 0) => { if (price > 0) lines.push(candle.createPriceLine({ price, color, title, lineWidth: w, lineStyle: st, axisLabelVisible: true })); }, p = G.pos, z = zones();
    if (z.above[0]) add(z.above[0].price, "#8a8a8a", "resistance", 1, 2); if (z.below[0]) add(z.below[0].price, "#8a8a8a", "support", 1, 2);
    if (p) { add(p.entry, "#ff991f", p.shares > 0 ? "bought" : "shorted", 2); add(p.stop, "#ef5350", "stop"); add(p.target, "#2fbf71", "target"); } else if (G.order && G.order.limit) add(G.order.limit, "#ff991f", "waiting", 1, 2);
  }
  // everything that changes when a bar is added
  function tick() {
    const b = R.last(G), day0 = G.bars[0].open, v = R.value(G); $id("rpT").textContent = `${D.symbol} · ${hide && !R.done(G) ? "a day from the last few weeks" : dayN(D.day)} · ${clock(b.time)} ET`; $id("rpP").innerHTML = `${usd(b.close)} <span class="${tone(b.close - day0)}">${pc(b.close / day0 - 1)} since the open</span>`;
    const a = $id("rpA"); if (a) a.innerHTML = `Account <b>${usd(v)}</b> <span class="${tone(v - G.equity0)}">${v >= G.equity0 ? "+" : ""}${usd(v - G.equity0)}</span>`; const o = $id("rpOpen"); if (o && G.pos) { const n = Math.abs(G.pos.shares), pnl = G.pos.shares * (b.close - G.pos.entry); o.innerHTML = `${n.toLocaleString("en-US")} ${G.pos.shares > 0 ? "bought" : "shorted"} at ${usd(G.pos.entry)}. Now <b class="${tone(pnl)}">${pnl >= 0 ? "+" : ""}${usd(pnl)}</b>`; } levels(); if (!G.pos) { if (auto) suggest(); est(); }
  }
  function suggest() { const g = LV.plan({ dir: side === "BUY" ? "long" : "short", price: R.last(G).close, zones: zones(), unit: LV.atr(bars(), 14) * 4 }); if (g && $id("rpStop")) { $id("rpStop").value = g.stop.toFixed(2); $id("rpTgt").value = g.target.toFixed(2); } }
  function sized() { const px = R.last(G).close, stop = +$id("rpStop").value, risk = Math.min(10, +$id("rpRisk").value || 1), lim = +$id("rpLim").value || px; return { px: lim, risk, stop, target: +$id("rpTgt").value, limit: +$id("rpLim").value || null, ...T.riskSize({ equity: R.value(G), riskPct: risk, entry: lim, stop, dir: side === "BUY" ? "long" : "short", cost: rate(), mult: 1, buyingPower: G.cash * 0.995, whole: true }) }; }
  function est() { const e = $id("rpE"); if (!e) return; if (R.done(G)) return void (e.textContent = "The day is over."); if (G.order) return void (e.textContent = "Order sent. It fills on a coming bar."); const s = sized(); e.innerHTML = s.ok ? `<b>${s.shares.toLocaleString("en-US")} shares</b>, ${usd(s.shares * s.px, 0)}. Stopped out, you lose about <b class="down">${usd(s.risk)}</b>.` : `<span class="down">${esc(s.why || "Set a stop first.")}</span>`; }
  function panel(msg = "") {
    const p = G.pos, end = R.done(G), o = $id("rpO");
    o.innerHTML = `<p id="rpA"></p>${p ? `<p id="rpOpen"></p><div class="dp-f"><label>Stop<input class="field" id="rpStop" inputmode="decimal" value="${p.stop ? p.stop.toFixed(2) : ""}"></label><label>Target<input class="field" id="rpTgt" inputmode="decimal" value="${p.target ? p.target.toFixed(2) : ""}"></label></div><div class="rp-b"><button type="button" class="btn ghost" data-rp="move">Move them</button><button type="button" class="btn" data-rp="close">${G.order ? "Closing…" : "Close trade"}</button></div>`
      : `<div class="dp-tabs"><button type="button" data-rp="BUY" class="${side === "BUY" ? "on" : ""}">Buy</button><button type="button" data-rp="SHORT" class="${side === "SHORT" ? "on" : ""}">Short</button></div><div class="dp-f"><label>Stop<input class="field" id="rpStop" inputmode="decimal"></label><label>Target<input class="field" id="rpTgt" inputmode="decimal"></label><label>Risk, % of account<input class="field" id="rpRisk" inputmode="decimal" value="1"></label><label>Only at this price or better<input class="field" id="rpLim" inputmode="decimal" placeholder="Next price"></label></div><p id="rpE"></p><div class="rp-b"><button type="button" class="btn" data-rp="go"${end ? " disabled" : ""}>${side === "BUY" ? "Buy" : "Short"}</button>${G.order ? '<button type="button" class="btn ghost" data-rp="cancel">Cancel order</button>' : ""}</div>`}
      <p id="rpM" class="down" role="status">${esc(msg)}</p>${G.trades.length ? `<ul class="rp-t">${G.trades.slice().reverse().map((t) => `<li><span>${clock(t.out)} ${t.dir === "long" ? "Bought" : "Shorted"} ${t.shares.toLocaleString("en-US")}</span><b class="${tone(t.pnl)}">${t.pnl >= 0 ? "+" : ""}${usd(t.pnl)}</b><small>${esc(t.why)}${ok(t.R) ? `, ${t.R >= 0 ? "+" : "−"}${Math.abs(t.R).toFixed(2)}R` : ""}</small></li>`).join("")}</ul>` : ""}`;
    if (!p) suggest();
  }
  function forward(n) { let changed = false; for (let i = 0; i < n; i++) { const had = !!G.pos, ord = !!G.order, k = G.trades.length; if (!R.step(G)) break; const b = R.last(G); if (chart) { candle.update(b); volume.update({ time: b.time, value: b.volume }); } if (had !== !!G.pos || ord !== !!G.order || k !== G.trades.length) { changed = true; break; } } if (changed || R.done(G)) { if (G.trades.length && !G.pos) pause(); auto = true; panel(); } tick(); if (R.done(G)) finish(); }
  function play() { if (R.done(G)) return; $id("rpPlay").textContent = "Pause"; timer = setInterval(() => { if (S.tab !== "pastday" || document.hidden) return pause(); forward(1); }, +$id("rpV").value); }
  function pause() { clearInterval(timer); timer = 0; const b = $id("rpPlay"); if (b) b.textContent = "Play"; }
  function act(k) {
    if (k === "clear") { if (confirm("Delete your saved past-day results?")) { const v = window.MDDesk.get("learning", {}); window.MDDesk.set("learning", { ...v, replays: [] }); history(); } return; } if (!G) return;
    if (k === "play") return timer ? pause() : play(); if (k === "1" || k === "5") { pause(); return forward(+k); } if (k === "end") { pause(); if (G.order && !G.pos) G.order = null; while (!R.done(G)) R.step(G); draw(); panel(); tick(); return finish(); }
    if (k === "BUY" || k === "SHORT") { side = k; auto = true; panel(); return tick(); } if (k === "cancel") { G.order = null; panel(); return tick(); } if (k === "close") { const e = R.order(G, { side: "CLOSE" }); panel(e || ""); return tick(); }
    if (k === "move") { const e = R.setLevels(G, { stop: +$id("rpStop").value || null, target: +$id("rpTgt").value || null }); panel(e || ""); return tick(); }
    if (k === "go") { const s = sized(); if (!s.ok) return void ($id("rpM").textContent = s.why || "Set a stop first."); if (C.tooBig(s.shares * s.px, D.liq.adv)) return void ($id("rpM").textContent = "That is more than 2% of a normal day's trading, too large to fill near this price."); G.cost = rate(s.shares * s.px); const e = R.order(G, { side, shares: s.shares, stop: s.stop, target: s.target, limit: s.limit }); panel(e || ""); tick(); }
  }
  function finish() {
    pause(); const r = R.report(G); if (!saved) { saved = true; if (r.trades && window.MDDesk) { const v = window.MDDesk.get("learning", {}); window.MDDesk.set("learning", { ...v, replays: [{ at: Date.now(), sym: D.symbol, day: D.day, ...r }, ...past()].slice(0, 200) }); } }
    $id("rpR").innerHTML = `<div class="fx-card"><h3>${esc(D.symbol)} on ${dayN(D.day)}</h3><div class="dp-k"><div><small>You</small><b class="${tone(r.pnl)}">${r.pnl >= 0 ? "+" : ""}${usd(r.pnl)}</b><small>${pc(r.ret)} of the account</small></div><div><small>Holding it from where you started</small><b class="${tone(r.hold)}">${pc(r.hold)}</b><small>before costs</small></div><div><small>Trades won</small><b>${r.trades ? `${r.wins} of ${r.trades}` : "None"}</b><small>${ok(r.avgR) ? `average ${r.avgR >= 0 ? "+" : "−"}${Math.abs(r.avgR).toFixed(2)}R` : "no trades placed"}</small></div></div><p>${r.trades ? `${r.stops} hit the stop, ${r.targets} hit the target. The account's worst drop was ${pc(r.dd)}.` : "You placed no trades. That isn't saved."}</p><p class="fx-note">1R is what the trade risked at its stop.</p></div>`; history();
  }
  function history() {
    const l = past(), el = $id("rpL"); if (!l.length) return void (el.innerHTML = ""); const n = l.reduce((a, x) => a + x.trades, 0), w = l.reduce((a, x) => a + x.wins, 0), rs = l.filter((x) => ok(x.avgR)), rn = rs.reduce((a, x) => a + x.trades, 0);
    el.innerHTML = `<div class="fx-card"><h3>Your past-day results <em>${l.length} day${l.length === 1 ? "" : "s"}</em></h3><p>${n} trades, ${Math.round(w / n * 100)}% won${rn ? `, average ${(rs.reduce((a, x) => a + x.avgR * x.trades, 0) / rn).toFixed(2)}R a trade` : ""}. You ended ahead on ${l.filter((x) => x.pnl > 0).length} of ${l.length} days.${n < 30 ? " Under 30 trades, luck decides most of this." : ""}</p><div class="ap-wrap"><table class="ap-tbl dp-t"><thead><tr><th>Stock</th><th>Day</th><th>Trades</th><th>Won</th><th>Result</th><th>Holding it</th></tr></thead><tbody>${l.slice(0, 30).map((x) => `<tr><td>${esc(x.sym)}</td><td>${dayN(x.day)}</td><td>${x.trades}</td><td>${x.wins}</td><td class="${tone(x.pnl)}">${x.pnl >= 0 ? "+" : ""}${usd(x.pnl)}</td><td class="${tone(x.hold)}">${pc(x.hold)}</td></tr>`).join("")}</tbody></table></div><button type="button" class="btn ghost" data-rp="clear">Delete results</button></div>`;
  }
  const was = window.MDPages && window.MDPages.open; if (was) window.MDPages.open = (t) => { was(t); if (t === "pastday") open(); else if (timer) pause(); }; if (S.tab === "pastday") open();
})();
