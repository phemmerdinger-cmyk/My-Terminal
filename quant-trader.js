// Quant Trader — the third paper-trading bot. ONE strategy: time-series momentum (trend following), long-only, on a
// diversified set of asset-class ETFs. Published sources:
//   Moskowitz, Ooi & Pedersen, "Time Series Momentum", Journal of Financial Economics 104 (2012)
//   Hurst, Ooi & Pedersen, "A Century of Evidence on Trend-Following Investing", AQR (2017)
//   Faber, "A Quantitative Approach to Tactical Asset Allocation", Journal of Wealth Management (2007)
// Once per trading day, after the close, it:
//   1. for each of 8 asset-class ETFs, compares its 12-month return with T-bills (BIL) over the same 12 months
//   2. gives every asset a risk budget by inverse 60-day volatility (each capped at 25%)
//   3. holds an asset only while its 12-month excess return is positive; a failing asset's slot goes to T-bills (BIL)
//   4. scales the whole book down if its ex-ante volatility is above a 10% annual target (no leverage)
//   5. queues weight changes of at least 1.5% for the next regular-session open, paying 5 bps per side
// The market regime is still computed, for display only; it does not change any weight.
// Paper money only. Pure functions here; server.js supplies prices and keeps the account.
const QM = require("./public/qmath.js");

const QT_EQUITY = ["SPY", "EFA", "EEM", "VNQ"]; // US, developed ex-US, emerging-market stocks; real estate
const QT_DEFENSIVE = ["IEF", "TLT", "GLD", "DBC"]; // 7–10y and 20y+ Treasuries, gold, broad commodities
const QT_ASSETS = [...QT_EQUITY, ...QT_DEFENSIVE];
const QT_CASH = "BIL";
const QT_SIGNALS = ["HYG"]; // credit gauge for the displayed regime (with IEF)
const QT_START = 30000, QT_COST = 0.0005, QT_MIN_TRADE = 0.015, QT_MAX_W = 0.25, QT_LOOKBACK = 252, QT_VOL_WINDOW = 60, QT_VOL_TARGET = 0.10;
const QT_TOP = QT_ASSETS.length; // kept for callers that print it; every asset is eligible, the trend decides

// Inverse-volatility weights summing to 1, each ≤ cap (excess is shared out among the uncapped ones).
function capped(inv, cap) {
  const keys = Object.keys(inv), w = {}; let free = new Set(keys), left = 1;
  for (let guard = 0; guard < keys.length + 1 && free.size; guard++) {
    const tot = [...free].reduce((a, k) => a + inv[k], 0), over = [];
    for (const k of free) { w[k] = left * inv[k] / tot; if (w[k] > cap) over.push(k); }
    if (!over.length) break;
    for (const k of over) { w[k] = cap; free.delete(k); left -= cap; }
  }
  return w;
}

// px: { SYM: aligned adjusted closes }, all the same length (oldest → newest). Returns target weights + the reasoning.
// opts.volTarget / opts.lookback: overrides used only by the toughness test.
function decide(px, opts = {}) {
  const n = px.SPY.length, last = n - 1, VT = opts.volTarget ?? QT_VOL_TARGET, LB = opts.lookback ?? QT_LOOKBACK;
  if (n < Math.max(280, LB + QT_VOL_WINDOW + 2)) throw new Error("need at least ~13 months of aligned history");
  const credit = px.HYG && px.IEF ? px.HYG.map((v, i) => v / px.IEF[i]) : null;
  const reg = QM.regimeAt(px.SPY, last, credit);
  // opts.regimeLabel(raw) lets the caller confirm a regime change; shown only, it never changes a weight here
  const rawRegime = reg.label, label = typeof opts.regimeLabel === "function" ? opts.regimeLabel(rawRegime) || rawRegime : rawRegime;
  const ret = (s, a, b = 0) => px[s][last - b] / px[s][last - a] - 1;
  const rf = px[QT_CASH] ? ret(QT_CASH, LB) : 0;
  // ---- signal: 12-month return in excess of T-bills; size: inverse 60-day volatility
  const raw = QT_ASSETS.filter((s) => px[s]).map((s) => {
    const m12 = ret(s, LB), vol = QM.annVol(QM.returns(px[s].slice(-(QT_VOL_WINDOW + 1))));
    return { s, m12, excess: m12 - rf, m3: ret(s, 63), vol, trend: m12 - rf > 0 };
  }).filter((x) => isFinite(x.excess) && x.vol > 0);
  if (!raw.length) throw new Error("no asset has enough history for the trend signal");
  const budget = capped(Object.fromEntries(raw.map((x) => [x.s, 1 / x.vol])), Math.max(QT_MAX_W, 1 / raw.length));
  // opts.mode (Trade Desk strategy menu, strategy-menu-core.js): "tsmom" (default), "dual" (top 3 by 12-month return
  // that beat T-bills, equal weight) or "parity" (every asset at its inverse-volatility budget, no trend filter)
  const mode = opts.mode || "tsmom";
  let w = {};
  if (mode === "parity") for (const x of raw) w[x.s] = budget[x.s];
  else if (mode === "dual") { const top = [...raw].sort((a, b) => b.m12 - a.m12).slice(0, 3).filter((x) => x.trend); for (const x of top) w[x.s] = 1 / 3; }
  else for (const x of raw) if (x.trend) w[x.s] = budget[x.s];
  // ---- volatility target on the held book (ex-ante, 60-day covariance), never levered above 100%
  const syms = Object.keys(w);
  let exVol = 0, scale = 1, enb = 0, C = null;
  if (syms.length) {
    C = QM.covMatrix(syms.map((s) => QM.returns(px[s].slice(-(QT_VOL_WINDOW + 1))))).map((r) => r.map((x) => x * QM.DAYS));
    exVol = Math.sqrt(QM.pVar(syms.map((s) => w[s]), C)); scale = exVol > VT ? VT / exVol : 1;
    for (const s of syms) w[s] *= scale;
    const ws = syms.map((s) => w[s]), tot = ws.reduce((a, b) => a + b, 0) || 1;
    try { enb = QM.enb(ws.map((x) => x / tot), C.map((r) => r.map((x) => x / QM.DAYS))).enb; } catch { enb = syms.length; }
  }
  for (const k of Object.keys(w)) if (!(w[k] > 1e-9)) delete w[k];
  const invested = Object.values(w).reduce((a, b) => a + b, 0), cash = Math.max(0, 1 - invested);
  if (cash > 0.001) w[QT_CASH] = (w[QT_CASH] || 0) + cash;
  const ranked = [...raw].sort((a, b) => b.excess - a.excess);
  return { w, regime: label, rawRegime, pcTilt: 0, score: reg.score, ind: reg.ind, split: invested, exVol, vol: exVol * scale, scale, enb,
    uptrends: raw.filter((x) => x.trend).length, assets: raw.length, rf,
    ranked: ranked.map((x) => ({ s: x.s, score: +x.excess.toFixed(4), fund: null, m12: +x.m12.toFixed(4), m3: +x.m3.toFixed(4), vol: +x.vol.toFixed(4), trend: x.trend, picked: !!w[x.s], budget: +budget[x.s].toFixed(4) })) };
}

// Turn target weights into orders against current holdings ({ SYM: shares }) at prices ({ SYM: price }).
function orders(target, holdings, prices, value) {
  const syms = [...new Set([...Object.keys(target), ...Object.keys(holdings)])], out = [];
  for (const s of syms) { const p = prices[s]; if (!(p > 0)) continue; const cur = ((holdings[s] || 0) * p) / value, want = target[s] || 0, d = want - cur;
    if (Math.abs(d) < QT_MIN_TRADE && !(want === 0 && cur > 0)) continue; // skip small changes, but always exit dropped names
    out.push({ sym: s, side: d > 0 ? "BUY" : "SELL", shares: +(Math.abs(d) * value / p).toFixed(4), price: p, from: cur, to: want }); }
  return out.sort((a, b) => (a.side === b.side ? 0 : a.side === "SELL" ? -1 : 1)); // sells first
}

// Exchange holidays come from the same calendar used by the swing and day traders.
function nextTradingDay(day, holidays) {
  const date = new Date(day + "T12:00:00Z");
  do {
    date.setUTCDate(date.getUTCDate() + 1);
    day = date.toISOString().slice(0, 10);
  } while (date.getUTCDay() === 0 || date.getUTCDay() === 6 || holidays.has(day));
  return day;
}

function openingPrice(bars, openTime) {
  const bar = bars.find((row) => row.t === openTime);
  return bar && Number.isFinite(bar.o) && bar.o > 0 ? bar.o : null;
}

const entryFee = (position) => position.entryFee ?? position.shares * position.cost * QT_COST;

// The legacy ledger charged the entry fee against cash but excluded it from closed P&L.
function closedPnl(trade) {
  if (trade.pnl == null || trade.entryFee != null) return trade.pnl;
  const basis = trade.value * (1 - QT_COST) - trade.pnl;
  return +(trade.pnl - Math.max(0, basis) * QT_COST).toFixed(2);
}

// extra: added cost per side outside the regular session, where spreads are wider
function fillOrders(book, queued, prices, time, reason, extra = 0) {
  const rateOf = (o) => QT_COST + (typeof extra === "function" ? extra(o.sym, o.shares * prices[o.sym]) : extra); // a function: this symbol's own cost
  if (queued.some((o) => !Number.isFinite(prices[o.sym]) || prices[o.sym] <= 0)) throw new Error("Opening prices unavailable for the complete rebalance");
  const positions = { ...book.positions }, trades = [];
  let cash = book.cash;
  for (const order of queued) {
    const sym = order.sym, price = prices[sym], rate = rateOf(order);
    const original = positions[sym] || { shares: 0, cost: price, entryFee: 0 };
    const position = { ...original, entryFee: entryFee(original) };
    const sale = order.side === "SELL";
    const available = sale ? position.shares : cash / ((1 + rate) * price);
    const shares = Math.min(order.shares, available);
    const value = shares * price, fee = value * rate;
    if (shares <= 0 || (!sale && value < 1)) continue;
    const trade = { t: time, side: order.side, sym, shares: +shares.toFixed(4), price, value: +value.toFixed(2), cost: fee, why: reason, w: +order.to.toFixed(4) };
    if (sale) {
      const buyFee = position.entryFee * shares / position.shares;
      trade.entryFee = buyFee;
      trade.pnl = +((price - position.cost) * shares - fee - buyFee).toFixed(2);
      position.shares -= shares;
      position.entryFee -= buyFee;
      cash += value - fee;
    } else {
      position.cost = (position.cost * position.shares + value) / (position.shares + shares);
      position.shares += shares;
      position.entryFee += fee;
      cash -= value + fee;
    }
    if (position.shares < 1e-6) delete positions[sym];
    else positions[sym] = position;
    trades.push(trade);
  }
  return { cash: Math.max(0, cash), positions, trades };
}

module.exports = { decide, orders, nextTradingDay, openingPrice, fillOrders, entryFee, closedPnl, capped, QT_EQUITY, QT_DEFENSIVE, QT_ASSETS, QT_CASH, QT_SIGNALS, QT_START, QT_COST, QT_MIN_TRADE, QT_MAX_W, QT_TOP, QT_LOOKBACK, QT_VOL_WINDOW, QT_VOL_TARGET };
