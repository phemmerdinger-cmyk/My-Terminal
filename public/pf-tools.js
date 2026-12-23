/* My Portfolio: what drives the risk, target weights, and where the return came from. Maths in pf-tools-core.js.
 * Runs on the year of prices pfRiskLoad() already fetched (event "md:pfrisk"). Owner only. */
(function () {
  "use strict";
  if (typeof S === "undefined" || typeof VIEW === "undefined" || VIEW) return;
  const PF = window.MDPfTools, box = $("pfTools"), ok = Number.isFinite; if (!box || !PF) return;
  const ETF = { "Information Technology": "XLK", Financials: "XLF", "Health Care": "XLV", "Consumer Discretionary": "XLY", "Consumer Staples": "XLP", Industrials: "XLI", Energy: "XLE", Utilities: "XLU", Materials: "XLB", "Real Estate": "XLRE", "Communication Services": "XLC" };
  const PERIODS = [["1 month", 21], ["3 months", 63], ["6 months", 126], ["1 year", 9999]];
  const p1 = (x, d = 1) => (ok(x) ? (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x * 100).toFixed(d) + "%" : "—"), usd = (n) => (n < 0 ? "−$" : "$") + Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 }), tone = (x) => (x > 0.00005 ? "up" : x < -0.00005 ? "down" : "");
  let D = null, period = 63, plan = null, shown = null;
  document.addEventListener("md:pfrisk", (e) => { D = e.detail; draw(); });
  function draw() {
    if (!D || !D.syms.length) { box.innerHTML = ""; return; } if (shown !== S.pfActive) { shown = S.pfActive; plan = null; }
    box.innerHTML = `<div class="fx-card" id="ptRisk"></div><div class="fx-card" id="ptWhy"><h3>Where the return came from</h3><div class="dp-tabs">${PERIODS.map(([n, d]) => `<button type="button" data-per="${d}" class="${d === period ? "on" : ""}">${n}</button>`).join("")}</div><div id="ptWhyO"></div></div><div class="fx-card" id="ptBal"></div>`;
    risk(); why(); balance();
  }
  // ---- what drives the risk
  function risk() {
    const el = $("ptRisk"), d = D.drv; if (!d) { el.innerHTML = "<h3>What drives your risk</h3><p>Needs at least 40 days of shared price history.</p>"; return; } const top = d.rows[0], max = Math.max(...d.rows.map((r) => Math.max(r.risk, r.w)), 0.01);
    el.innerHTML = `<h3>What drives your risk <em>${d.days} trading days</em></h3><p>${d.rows.length > 1 ? `<b>${esc(top.s)}</b> is ${(top.w * 100).toFixed(0)}% of your money and <b>${(top.risk * 100).toFixed(0)}%</b> of your risk. ` : ""}A normal day moves this portfolio about <b>${usd(d.day)}</b>, up or down.${d.rows.length > 1 && d.saved > 0.01 ? ` Holding several things that don't move together cuts the swings by ${(d.saved * 100).toFixed(0)}%.` : ""}</p>
      <div class="pt-bars">${d.rows.map((r) => `<div><b>${esc(r.s)}</b><span class="pt-b"><i style="width:${Math.max(0, r.w) / max * 100}%"></i><i class="r" style="width:${Math.max(0, r.risk) / max * 100}%"></i></span><span>${(r.w * 100).toFixed(0)}% of money<br><b>${(r.risk * 100).toFixed(0)}% of risk</b></span></div>`).join("")}</div>
      <p class="fx-note">Grey is share of money, orange is share of risk. A holding with a minus share has been steadying the rest. Based on the past year; it can change quickly.${d.left.length ? ` Left out for too little history: ${d.left.map(esc).join(", ")}.` : ""}</p>`;
  }
  // ---- where the return came from
  async function why() {
    const out = $("ptWhyO"), n = Math.min(period, D.dates.length - 1), from = D.dates.length - 1 - n, sig = D; out.innerHTML = '<span class="spin"></span>';
    try {
      const [scr, divs] = await Promise.all([MD.cached("dp:scr", 5 * 60e3, () => api("/api/screener")).catch(() => ({ rows: [] })), MD.cached("pt:div:" + D.syms.join(), 60 * 60e3, () => api("/api/dividends?symbols=" + encodeURIComponent(D.syms.join(",")))).catch(() => null)]);
      const sec = Object.fromEntries(D.syms.map((s) => [s, (scr.rows.find((r) => r.s === s) || {}).sector])), etfs = [...new Set(Object.values(sec).map((x) => ETF[x]).filter(Boolean))], eret = {};
      await Promise.all(etfs.map(async (e) => { const c = (await MD.cached("pt:h:" + e, 60 * 60e3, () => api(`/api/history?symbol=${e}&range=1y`)).catch(() => ({ candles: [] }))).candles, a = c.filter((k) => etDate(k.time) <= D.dates[from]).pop(), z = c[c.length - 1]; if (a && z) eret[e] = z.close / a.close - 1; }));
      if (sig !== D || !$("ptWhyO")) return; const t0 = Date.parse(D.dates[from] + "T21:00:00Z"), noDiv = divs ? D.syms.filter((s) => !divs[s] && !/-USD$/.test(s)) : D.syms;
      const e = PF.explain(D.syms.map((s, i) => { const a = D.aligned[i], p0 = D.starts[i] <= D.dates[from] ? a[from] : null, z = a[a.length - 1], ds = ((divs && divs[s]) || []).filter((x) => x.t > t0).reduce((q, x) => q + x.amount, 0); return { s, value: p0 ? p0 * D.hold[s] : 0, ret: p0 ? z / p0 - 1 : null, sectorRet: eret[ETF[sec[s]]] ?? null, div: p0 ? ds / p0 : 0 }; }), D.mkt[D.mkt.length - 1] / D.mkt[from] - 1);
      if (!e) { out.innerHTML = "<p>None of these holdings has prices going back that far.</p>"; return; }
      const row = (n, x, say) => `<tr><td class="n">${n}<small>${say}</small></td><td class="${tone(x)}">${p1(x, 2)}</td></tr>`;
      out.innerHTML = `<table class="ap-tbl"><tbody>${row("The market", e.market, "what the S&P 500 did")}${row("Sectors", e.sector, "your sectors against the S&P 500")}${row("Your picks", e.pick, "your holdings against their own sectors")}${row("Dividends", e.div, "cash paid out, before tax")}<tr class="me"><td class="n"><b>Total</b></td><td class="${tone(e.total)}"><b>${p1(e.total, 2)}</b></td></tr></tbody></table>
        ${e.rows.length > 1 ? `<p>Helped most against the market: <b>${esc(e.rows[0].s)}</b> (${p1(e.rows[0].pick + e.rows[0].sector)}). Hurt most: <b>${esc(e.rows[e.rows.length - 1].s)}</b> (${p1(e.rows[e.rows.length - 1].pick + e.rows[e.rows.length - 1].sector)}).</p>` : ""}
        <p class="fx-note">Hypothetical: today's holdings, as if held for the whole period. It isn't your actual gain. Funds, crypto and companies outside the S&P 500 have no sector here, so they count as picks.${e.left.length ? ` Left out for too little history: ${e.left.map(esc).join(", ")}.` : ""}${noDiv.length ? ` No dividend data for ${noDiv.map(esc).join(", ")}.` : ""}</p>`;
    } catch (x) { if (sig === D && $("ptWhyO")) out.innerHTML = `<p>Couldn't work this out right now (${esc(x.message)}).</p>`; }
  }
  // ---- target weights
  const key = () => "targets:" + S.pfActive, targets = () => store.get(key(), {});
  const noPx = () => D.syms.filter((s) => !(S.quotes[s] && S.quotes[s].price > 0)); let asked = "";
  function balance() {
    const el = $("ptBal"), pf = activePortfolio(), miss = noPx(); if (!pf) return;
    if (miss.length) { // never show weights worked out from some of the prices
      el.innerHTML = `<h3>Get back to your targets</h3><p>Waiting for a price for ${miss.map(esc).join(", ")}.</p>`; if (asked !== miss.join()) { asked = miss.join(); api("/api/quotes?symbols=" + encodeURIComponent(asked)).then((j) => { mergeQuotes(j.quotes); if (!noPx().length) balance(); }).catch(() => {}); } return;
    }
    const T = targets(), cash = +pf.cash || 0, val = (s) => D.hold[s] * ((S.quotes[s] && S.quotes[s].price) || 0), total = cash + D.syms.reduce((a, s) => a + val(s), 0), names = [...D.syms, ...Object.keys(T).filter((s) => !D.syms.includes(s))].sort((a, b) => (D.hold[b] ? val(b) : 0) - (D.hold[a] ? val(a) : 0));
    el.innerHTML = `<h3>Get back to your targets <em>preview only, nothing is changed</em></h3><p>Set the share of the portfolio you want in each holding. The preview shows what to buy and sell to get there.</p><div class="dp-tabs"><button type="button" data-fill="now">Use today's weights</button><button type="button" data-fill="equal">Equal weights</button><button type="button" data-fill="risk">More in the calmer ones</button><button type="button" data-fill="clear">Clear</button></div>
      <form id="ptF"><div class="pt-t">${names.map((s) => { const now = D.hold[s] && total ? val(s) / total * 100 : 0, w = T[s]; return `<label><b>${esc(s)}</b><small>now ${now.toFixed(1)}%${ok(w) ? `, ${Math.abs(now - w) < 0.05 ? "on target" : `${Math.abs(now - w).toFixed(1)} ${now > w ? "over" : "under"}`}` : ""}</small><input class="field" inputmode="decimal" data-t="${esc(s)}" value="${ok(w) ? +w.toFixed(1) : ""}" placeholder="—" aria-label="Target percent for ${esc(s)}"></label>`; }).join("")}</div><p><button class="btn">Preview the trades</button> <span id="ptSum"></span></p></form><div id="ptO">${plan || ""}</div>`; sum();
  }
  const read = () => Object.fromEntries([...document.querySelectorAll("#ptF [data-t]")].filter((i) => i.value.trim() !== "" && +i.value >= 0).map((i) => [i.dataset.t, +i.value]));
  const sum = () => { const t = Object.values(read()).reduce((a, b) => a + b, 0); $("ptSum").innerHTML = `Targets add up to <b class="${t > 100.05 ? "down" : ""}">${t.toFixed(1)}%</b>${t < 99.95 && t > 0 ? `, leaving ${(100 - t).toFixed(1)}% for cash and holdings without a target` : ""}`; };
  function preview() {
    const pf = activePortfolio(), now = Date.now(), Y = MDSellTax.taxYear(now), sales = pf.sales || [], taxOf = (g) => { const x = [["short", g.short + g.unknown], ["long", g.long]].filter(([, v]) => v).map(([term, gain]) => ({ gain, term, soldAt: now })); return MDSellTax.maTax([...sales, ...x], Y).total - MDSellTax.maTax(sales, Y).total; };
    const r = PF.rebalance({ holdings: pf.holdings.map((h) => ({ ...h, price: S.quotes[h.symbol] && S.quotes[h.symbol].price })), cash: +pf.cash || 0, targets: read(), band: 1, taxOf, termOf: (t) => MDSellTax.holdingTerm(t, now) }); if (r.error) return (plan = `<p class="down">${esc(r.error)}</p>`);
    const t = r.rows.filter((x) => x.trade), unk = t.some((x) => x.unknown), short = r.cashAfter < -1;
    return (plan = !t.length ? "<p>Everything is within 1 point of its target. Nothing to do.</p>" : `<div class="ap-wrap"><table class="ap-tbl"><thead><tr><th>Trade</th><th>Shares</th><th>Amount</th><th>From → to</th><th>Gain sold</th></tr></thead><tbody>${t.map((x) => `<tr><td><span class="sd ${x.trade > 0 ? "BUY" : "SELL"}">${x.trade > 0 ? "BUY" : "SELL"}</span> ${esc(x.s)}</td><td>${Math.abs(x.trade).toLocaleString("en-US", { maximumFractionDigits: 4 })}</td><td>${usd(Math.abs(x.dollars))}</td><td>${x.now.toFixed(1)}% → ${x.want.toFixed(1)}%</td><td class="${tone(x.gain || 0)}">${x.trade < 0 ? usd(x.gain) + (x.unknown ? " *" : "") : "—"}</td></tr>`).join("")}</tbody></table></div>
      <p>Sells ${usd(r.sold)}, buys ${usd(r.bought)}, cash after: <b class="${short ? "down" : ""}">${usd(r.cashAfter)}</b>. Estimated Massachusetts tax on the sales: <b>${usd(Math.max(0, r.tax))}</b>.</p>${short ? `<p class="down">This spends ${usd(-r.cashAfter)} more than you have. Lower a target or add one for a holding you'd trim.</p>` : ""}<p class="fx-note">Federal tax is extra and isn't included. Highest-cost shares are sold first, which keeps the gain small. Holdings within 1 point of target, or without a target, are left alone.${unk ? " * Some shares have no cost on record, so their gain isn't counted." : ""}${r.gain.unknown ? " Shares without a purchase date are treated as held under a year." : ""} Selling at a loss and buying back within 30 days can cancel the federal tax benefit (wash sale). This is arithmetic, not advice.</p>`);
  }
  box.addEventListener("click", (e) => {
    const per = e.target.closest("[data-per]"), f = e.target.closest("[data-fill]"); if (per) { period = +per.dataset.per; box.querySelectorAll("[data-per]").forEach((b) => b.classList.toggle("on", b === per)); why(); } if (!f) return;
    const pf = activePortfolio(), cash = +pf.cash || 0, val = Object.fromEntries(D.syms.map((s) => [s, D.hold[s] * ((S.quotes[s] && S.quotes[s].price) || 0)])), inv = Object.values(val).reduce((a, b) => a + b, 0), tot = inv + cash, share = tot ? inv / tot * 100 : 100; let T = {};
    if (f.dataset.fill === "now") T = Object.fromEntries(D.syms.map((s) => [s, val[s] / tot * 100])); if (f.dataset.fill === "equal") T = Object.fromEntries(D.syms.map((s) => [s, share / D.syms.length]));
    if (f.dataset.fill === "risk") { const v = D.drv ? D.drv.rows.filter((r) => r.vol > 0) : []; if (v.length < 2 || D.drv.left.length) return toast("Every holding needs price history for this"); const q = v.reduce((a, r) => a + 1 / r.vol, 0); T = Object.fromEntries(v.map((r) => [r.s, share / r.vol / q])); } // calmer holdings get more money
    T = Object.fromEntries(Object.entries(T).map(([s, w]) => [s, Math.floor(w * 10) / 10])); store.set(key(), T); plan = null; balance();
  });
  box.addEventListener("input", (e) => { if (e.target.dataset.t) { sum(); store.set(key(), read()); } });
  box.addEventListener("submit", (e) => { e.preventDefault(); store.set(key(), read()); preview(); $("ptO").innerHTML = plan; });
})();
