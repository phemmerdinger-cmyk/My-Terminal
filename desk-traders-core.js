// Desk traders (2026-12-21): nine more paper traders, three beside each existing one, so every desk (day, swing, quant)
// has four trading styles racing the S&P 500 at once. Each has its own $30,000 book (desk-traders-runner.js). The three
// main traders keep their accounts, history and strategy menu; nothing here reads or writes them.
// Pure rules only: no clock, no network. Daily rules see finalized bars; day rules see sealed one-minute bars.
//   bars (daily):  [{ day, open, high, low, close }]  oldest → newest, split-adjusted prices
//   bars (minute): [{ d, m, t, o, h, l, c, v }]       m = minutes after midnight ET
"use strict";

const START = 30_000;
const OPEN = 570;
const DESKS = ["day", "swing", "quant"];
const SECTORS = ["XLK", "XLF", "XLV", "XLE", "XLI", "XLY", "XLP", "XLU", "XLB", "XLC", "XLRE"];
const LARGE_CAPS = ("AAPL MSFT AMD NVDA META GOOGL AMZN TSLA JPM V XOM CVX PG WMT COST LLY UNH CAT GE NEE PLD LIN AVGO BRK-B UNP MA JNJ HD ORCL ABBV BAC NFLX CRM KO PEP MRK ADBE TMO CSCO ACN MCD ABT WFC DIS INTC QCOM TXN IBM AMGN PFE NOW INTU UBER PLTR GS MS BA NKE SBUX MU T VZ PM ISRG HON RTX LMT DE LOW TJX BKNG SPGI AXP BLK C SCHW PGR CB MRSH ETN PH GEV LRCX AMAT KLAC PANW CRWD ANET APH ADI SYK BSX MDT VRTX REGN GILD ELV CI DHR SO").split(" "); // the 100 largest and most traded; was 22 until 2026-12-22
const HAA = ["SPY", "IWM", "VWO", "VEA", "VNQ", "DBC", "IEF", "TLT"];
const BAA = { canary: ["SPY", "VWO", "VEA", "BND"], offense: ["QQQ", "VWO", "VEA", "BND"], defense: ["TIP", "DBC", "BIL", "IEF", "TLT", "LQD", "BND"] };

// published: what the source reported for ITS version and dates. A hypothetical backtest, never this trader's record.
const TRADERS = Object.freeze([
  { id: "day-vwap", desk: "day", name: "VWAP Trend", style: "Trend following", symbols: ["QQQ"], cost: 0.0001,
    summary: "Long QQQ while it trades above the session's volume-weighted average price, short while below, flat by the close.",
    rules: ["Checks every five minutes from 9:35 ET: above the VWAP → long, below → short", "Full account, no leverage", "Always flat before the close", "Overnight, pre-market and after-hours: every half hour, long above that session's average price, short below, flat when it is within 0.1%"],
    published: "+671% on QQQ, Jan 2018–Sep 2023, Sharpe 2.1, worst drop 9.4%", source: "Zarattini & Aziz (2023)", url: "https://concretumgroup.com/volume-weighted-average-price-vwap-the-holy-grail-for-day-trading-systems/",
    caveat: "The paper charged commissions only and checked every minute. This version checks every five minutes to cut turnover, which the paper did not test. Nothing outside 9:30 AM–4 PM was part of the study; those hours are an untested extension." },
  { id: "day-noise", desk: "day", name: "Noise-Band Breakout", style: "Intraday momentum", symbols: ["SPY"], cost: 0.0001,
    summary: "Trades SPY only when it moves further from the open than it normally does by that time of day.",
    rules: ["Normal move = the average move from the open at that time over the last 14 sessions, widened by the overnight gap", "Checks at every :00 and :30: beyond the band and on the right side of the VWAP → trade that way; otherwise flat", "Size targets 2% daily volatility, up to 4× the account", "Always flat before the close", "Pre-market and after-hours: same idea against those sessions' own normal moves, no leverage. Sits out overnight"],
    published: "+19.6% a year on SPY, May 2007–Apr 2024, Sharpe 1.33, worst drop 25%", source: "Zarattini, Aziz & Barbon (2024)", url: "https://www.cxoadvisory.com/momentum-investing/complex-intraday-time-series-momentum-strategy-applied-to-spy/",
    caveat: "In-sample result using up to 4× leverage, which magnifies losses too. Margin interest isn't modeled. Nothing outside 9:30 AM–4 PM was part of the study; those hours are an untested extension." },
  { id: "day-lasthalf", desk: "day", name: "Last Half-Hour", style: "Time-of-day momentum", symbols: ["SPY", "IWM", "IYR"], cost: 0.0002,
    summary: "The first half-hour's direction tends to repeat in the last half-hour, so it trades only the final 30 minutes.",
    rules: ["At 10:00 ET note each ETF's return since yesterday's close", "30 minutes before the close go long if that return was up, short if down", "One third of the account each in SPY, IWM and IYR; flat before the close", "Repeats inside the overnight, pre-market and after-hours sessions: their first half-hour's direction if it moved 0.1% or more, traded from 3:00 AM, 8:30 AM and 7:00 PM, flat 15 minutes before each ends"],
    published: "+14.2% a year average across SPY, IWM and IYR", source: "Gao, Han, Li & Zhou; QuantConnect write-up", url: "https://www.quantconnect.com/research/15348/intraday-etf-momentum/p1",
    caveat: "Those three ETFs were picked because they looked best in the study, which flatters the figure. Nothing outside 9:30 AM–4 PM was part of the study; those hours are an untested extension." },

  { id: "swing-double7", desk: "swing", name: "Double 7s", style: "Buy the dip", symbols: ["SPY", "QQQ"], cost: 0.0005,
    summary: "Buys an index ETF at a 7-day low inside a long-term uptrend and sells at a 7-day high.",
    rules: ["Buy: close above the 200-day average and at the lowest close of 7 days", "Sell: close at the highest close of 7 days", "Half the account each in SPY and QQQ; no stop-loss, as published"],
    published: "333 trades on SPY, Jan 1993–Sep 2026, profit factor 2.35, Sharpe 0.85", source: "Connors & Alvarez; StrategyQuant test", url: "https://strategyquant.com/blog/larry-connors-double-7-strategy-tested-on-spy-and-8-other-markets/",
    caveat: "Tested with zero trading costs and fills at the close. This trader pays costs and fills at the next open." },
  { id: "swing-ibs", desk: "swing", name: "Weak-Close Reversal", style: "Mean reversion", symbols: ["QQQ"], cost: 0.0005,
    summary: "Buys QQQ after a stretched drop that closes near the day's low, sells on the first strong close.",
    rules: ["Buy: close under the 10-day high minus 2.5× the 25-day average range, closing in the bottom 30% of the day, above the 300-day average", "Sell: close above the prior day's high, or below the 300-day average", "Full account in QQQ"],
    published: "+13.0% a year over 25 years, Sharpe 2.11 (author's figures)", source: "Quantitativo (2024)", url: "https://www.quantconnect.com/forum/discussion/17868/strategy-mean-reversion/",
    caveat: "Treat the headline with doubt: one independent rebuild on QQQ got 9.3% a year, Sharpe 0.36 and a 35.6% drop." },
  { id: "swing-ath", desk: "swing", name: "All-Time-High Breakout", style: "Trend following", symbols: LARGE_CAPS, cost: 0.00075,
    summary: "Buys large caps closing at an all-time high and lets winners run behind a wide trailing stop.",
    rules: ["Buy: closing at an all-time high (strongest 6-month return first)", "Sell: close under a trailing stop 10 average true ranges (42-day) below the high; the stop never moves down", "10 equal slots across 100 large caps"],
    published: "+15.2% a year before costs on U.S. stocks, 1991–2024", source: "Zarattini, Pagani & Wilcox (2025)", url: "https://concretumgroup.com/does-trend-following-still-work-on-stocks/",
    caveat: "After commissions the study's $100,000 account made only about 2.5% a year. This version holds far fewer names, picked from today's large caps." },

  { id: "quant-baa", desk: "quant", name: "Bold Allocation", style: "Aggressive rotation", symbols: [...new Set([...BAA.canary, ...BAA.offense, ...BAA.defense])], cost: 0.0005,
    summary: "One strongest fund when four warning-signal funds are all rising; three defensive funds when any one turns down.",
    rules: ["Warning signals: SPY, VWO, VEA, BND fast momentum; any negative → defense", "Offense: all in the strongest of QQQ, VWO, VEA, BND", "Defense: the top 3 of TIP, DBC, BIL, IEF, TLT, LQD, BND, with T-bills replacing any weaker than T-bills", "Rebalances at month-end"],
    published: "+21.0% a year, Dec 1970–Jun 2022, Sharpe 1.21, worst month-end drop 14.6%", source: "Keller (2022), BAA-G4", url: "https://thechartist.com.au/wp-content/uploads/2024/12/5369/SSRN-id4166845.pdf",
    caveat: "Uses modeled prices from before these funds existed, and month-end drops hide worse daily ones." },
  { id: "quant-haa", desk: "quant", name: "Hybrid Allocation", style: "Balanced rotation", symbols: [...HAA, "TIP", "BIL"], cost: 0.0005,
    summary: "Holds the four strongest of eight asset classes while inflation-linked bonds are rising, otherwise bonds or T-bills.",
    rules: ["Momentum: average of 1, 3, 6 and 12-month returns", "TIP momentum positive → top 4 of 8 funds, 25% each; any with negative momentum is swapped for the better of IEF and BIL", "TIP momentum negative → all in the better of IEF and BIL", "Rebalances at month-end"],
    published: "+15.9% a year, Dec 1970–Dec 2022, Sharpe 1.21, worst drop 9.7%", source: "Keller & Keuning (2023), HAA", url: "https://www.cxoadvisory.com/momentum-investing/simplified-offensive-defensive-and-risk-mode-identification-momentum-strategy/",
    caveat: "Only +8.5% a year over the last 10 years of the test." },
  { id: "quant-sectors", desk: "quant", name: "Sector Trend", style: "Channel breakout", symbols: [...SECTORS, "BIL"], cost: 0.0005,
    summary: "Holds each S&P sector fund only while it is breaking out, sized so each adds similar risk; the rest sits in T-bills.",
    rules: ["Enter: close above the 20-day Donchian or Keltner upper band, whichever is lower", "Exit: close under the 40-day lower band, whichever is higher; the stop never moves down", "Size by 14-day volatility, no leverage; resized only when a weight drifts 3 points", "Checked daily"],
    published: "+18.5% a year before costs on 48 industries, 1926–2024, Sharpe 1.46", source: "Zarattini & Antonacci (2024)", url: "https://www.cxoadvisory.com/technical-trading/industry-trend-following-over-the-long-run/",
    caveat: "The study allowed 2× leverage and used 48 industries. This version uses 11 sector funds and no leverage." },
]);
const byId = (id) => TRADERS.find((t) => t.id === id) || null;

// The daily traders still decide on the 4 PM close; since the 23-hour market their orders can fill before the next open.
const FILL_RULE = "Orders fill at the first real price after the decision, day or night, within 1% of the close; otherwise at 9:30";
const rulesOf = (t) => (t.desk === "day" ? t.rules : [...t.rules, FILL_RULE]);

// ---- small maths
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sma = (a, n) => (a.length >= n ? mean(a.slice(-n)) : null);
const sd = (a) => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
const returns = (c) => c.slice(1).map((v, i) => v / c[i] - 1);
const trueRanges = (b) => b.slice(1).map((x, i) => Math.max(x.high - x.low, Math.abs(x.high - b[i].close), Math.abs(x.low - b[i].close)));
const okBar = (b) => !!b && [b.open, b.high, b.low, b.close].every((p) => Number.isFinite(p) && p > 0) && b.high >= b.low;
const upTo = (bars, day) => (bars || []).filter((b) => b.day <= day && okBar(b));
const current = (bars, day) => bars.length > 0 && bars[bars.length - 1].day === day;
const p2 = (x) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`;

// ================================================================ daily rules
// Each returns { orders: [{ sym, weight, why, stop? }], note } — weight is the target share of the account; symbols not
// listed are left alone. Returns { wait } when required data is missing: no data, no trade.
function double7(ctx) {
  const orders = [], notes = [];
  for (const sym of ["SPY", "QQQ"]) {
    const c = upTo(ctx.bars[sym], ctx.day); if (!current(c, ctx.day) || c.length < 200) return { wait: `${sym} daily history` };
    const cl = c.map((b) => b.close), last = cl.at(-1), m = sma(cl, 200), w = cl.slice(-7), lo = Math.min(...w), hi = Math.max(...w);
    if (ctx.positions[sym]) { if (last >= hi) orders.push({ sym, weight: 0, why: `Closed at a 7-day high (${last.toFixed(2)})` }); }
    else if (last > m && last <= lo) orders.push({ sym, weight: 0.5, why: `7-day low (${last.toFixed(2)}) above its 200-day average (${m.toFixed(2)})` });
    notes.push(`${sym} ${last > m ? "above" : "below"} its 200-day average`);
  }
  return { orders, note: notes.join(" · ") };
}

function weakClose(ctx) {
  const sym = "QQQ", b = upTo(ctx.bars[sym], ctx.day); if (!current(b, ctx.day) || b.length < 300) return { wait: "QQQ daily history" };
  const x = b.at(-1), prev = b.at(-2), m = sma(b.map((y) => y.close), 300), band = Math.max(...b.slice(-10).map((y) => y.high)) - 2.5 * mean(b.slice(-25).map((y) => y.high - y.low));
  const ibs = x.high > x.low ? (x.close - x.low) / (x.high - x.low) : 0.5;
  if (ctx.positions[sym]) {
    const why = x.close > prev.high ? `Closed above the prior day's high (${prev.high.toFixed(2)})` : x.close < m ? "Fell below its 300-day average" : null;
    return { orders: why ? [{ sym, weight: 0, why }] : [], note: "Holding for a close above the prior day's high" };
  }
  const buy = x.close < band && ibs < 0.3 && x.close > m;
  return { orders: buy ? [{ sym, weight: 1, why: `Closed at ${x.close.toFixed(2)}, under its ${band.toFixed(2)} band and ${Math.round(ibs * 100)}% up from the day's low` }] : [], note: `Buys below ${band.toFixed(2)} on a weak close; QQQ closed at ${x.close.toFixed(2)}` };
}

// highs: { SYM: highest close before the daily window } from the longest free history.
function allTimeHigh(ctx, { slots = 10, mult = 10, atrN = 42 } = {}) {
  const orders = [], stops = {}, ideas = []; let seen = 0;
  for (const sym of LARGE_CAPS) {
    const b = upTo(ctx.bars[sym], ctx.day), pos = ctx.positions[sym];
    if (!current(b, ctx.day) || b.length < 130) continue;
    seen++;
    const cl = b.map((x) => x.close), last = cl.at(-1), atr = mean(trueRanges(b).slice(-atrN)), first = b[0].day;
    if (pos) {
      const top = Math.max(...b.filter((x) => x.day >= pos.day).map((x) => x.close), pos.top || 0), stop = Math.max(pos.stop || 0, top - mult * atr);
      stops[sym] = { stop, top };
      if (last < stop) orders.push({ sym, weight: 0, why: `Closed under its trailing stop (${stop.toFixed(2)})` });
    } else if (ctx.highs && ctx.highs[sym] && ctx.highs[sym].through >= first && last >= Math.max(ctx.highs[sym].high, ...cl)) {
      ideas.push({ sym, r6: last / cl.at(-127) - 1, stop: last - mult * atr, top: last });
    }
  }
  if (seen < LARGE_CAPS.length * 0.8) return { wait: `large-cap history (${seen} of ${LARGE_CAPS.length})` };
  let open = Object.keys(ctx.positions).length - orders.length;
  for (const i of ideas.sort((a, b) => b.r6 - a.r6)) {
    if (open >= slots) break;
    orders.push({ sym: i.sym, weight: 1 / slots, stop: i.stop, top: i.top, why: `Closed at an all-time high, ${p2(i.r6)} over 6 months` }); open++;
  }
  return { orders, stops, note: `${ideas.length} new all-time high${ideas.length === 1 ? "" : "s"} · ${open} of ${slots} slots used` };
}

// Month-end closes ending with today's: index 0 = now, 1 = the previous month's last close, …
function monthEnds(series, day) {
  const by = new Map(); for (const p of series || []) if (p.day <= day && p.close > 0) by.set(p.day.slice(0, 7), p.close);
  return [...by.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map((x) => x[1]);
}
const mom = (m, n) => m[0] / m[n] - 1;
const avgMom = (m) => (mom(m, 1) + mom(m, 3) + mom(m, 6) + mom(m, 12)) / 4;          // HAA "13612U"
const fastMom = (m) => 12 * mom(m, 1) + 4 * mom(m, 3) + 2 * mom(m, 6) + mom(m, 12);   // BAA "13612W"
const slowMom = (m) => m[0] / mean(m.slice(0, 13)) - 1;                               // BAA price vs 13 month-ends
function months(ctx, syms) {
  const out = {};
  for (const s of syms) {
    const a = ctx.adjusted[s]; if (!a || !a.length || a[a.length - 1].day !== ctx.day) return { missing: s };
    out[s] = monthEnds(a, ctx.day); if (out[s].length < 13) return { missing: s };
  }
  return { out };
}
// Full target weights → orders for everything that has to change.
function toOrders(target, positions, why) {
  return [...new Set([...Object.keys(positions), ...Object.keys(target)])].map((sym) => ({ sym, weight: target[sym] || 0, why: target[sym] ? why : `No longer selected · ${why}` }));
}
const add = (w, s, x) => { w[s] = (w[s] || 0) + x; };
function haaTarget(m) {
  const safe = avgMom(m.IEF) > avgMom(m.BIL) ? "IEF" : "BIL", w = {};
  if (avgMom(m.TIP) <= 0) return { w: { [safe]: 1 }, note: `Defense: inflation-linked bonds are falling, so it holds ${safe}` };
  for (const s of [...HAA].sort((a, b) => avgMom(m[b]) - avgMom(m[a])).slice(0, 4)) add(w, avgMom(m[s]) > 0 ? s : safe, 0.25);
  return { w, note: `Offense: ${Object.keys(w).join(", ")}` };
}
function baaTarget(m) {
  const bad = BAA.canary.filter((s) => fastMom(m[s]) < 0);
  if (!bad.length) { const top = [...BAA.offense].sort((a, b) => slowMom(m[b]) - slowMom(m[a]))[0]; return { w: { [top]: 1 }, note: `Offense: ${top} is the strongest` }; }
  const w = {}; for (const s of [...BAA.defense].sort((a, b) => slowMom(m[b]) - slowMom(m[a])).slice(0, 3)) add(w, slowMom(m[s]) < slowMom(m.BIL) ? "BIL" : s, 1 / 3);
  return { w, note: `Defense: ${bad.join(", ")} momentum is negative; holds ${Object.keys(w).join(", ")}` };
}
function monthly(ctx, syms, pick) {
  if (!ctx.first && !ctx.monthEnd) return { orders: [], note: null }; // between month-ends: hold
  const m = months(ctx, syms); if (m.missing) return { wait: `${m.missing} history` };
  const r = pick(m.out); return { orders: toOrders(r.w, ctx.positions, r.note), note: r.note };
}

// Walk one sector's channel rule through its history: is it in a trend today, and where is the stop?
function sectorState(bars) {
  let inside = false, stop = null;
  const tr = [0, ...trueRanges(bars)], ema20 = [], ema40 = [];
  bars.forEach((b, i) => { ema20.push(i ? ema20[i - 1] + (2 / 21) * (b.close - ema20[i - 1]) : b.close); ema40.push(i ? ema40[i - 1] + (2 / 41) * (b.close - ema40[i - 1]) : b.close); });
  for (let i = 60; i < bars.length; i++) { // bands use bars before today, so today's close can cross them
    const p20 = bars.slice(i - 20, i), p40 = bars.slice(i - 40, i), c = bars[i].close;
    const upper = Math.min(Math.max(...p20.map((b) => b.high)), ema20[i - 1] + 2 * mean(tr.slice(i - 20, i)));
    const lower = Math.max(Math.min(...p40.map((b) => b.low)), ema40[i - 1] - 2 * mean(tr.slice(i - 40, i)));
    if (inside) { stop = Math.max(stop, lower); if (c < stop) { inside = false; stop = null; } }
    else if (c > upper) { inside = true; stop = lower; }
  }
  return { inside, stop };
}
function sectorTrend(ctx, { dailyVol = 0.015, drift = 0.03 } = {}) {
  const w = {};
  for (const s of SECTORS) {
    const b = upTo(ctx.bars[s], ctx.day); if (!current(b, ctx.day) || b.length < 120) return { wait: `${s} daily history` };
    if (!sectorState(b).inside) continue;
    const vol = sd(returns(b.slice(-15).map((x) => x.close))); if (vol > 0) w[s] = dailyVol / SECTORS.length / vol;
  }
  const total = Object.values(w).reduce((a, x) => a + x, 0), scale = total > 1 ? 1 / total : 1, held = Object.keys(w);
  for (const s of held) w[s] *= scale;
  const cash = 1 - Math.min(1, total); if (cash > 0.001) w.BIL = cash;
  const note = held.length ? `${held.length} of ${SECTORS.length} sectors trending up: ${held.join(", ")}` : "No sector is trending up, so it holds T-bills";
  const orders = toOrders(w, ctx.positions, note).filter((o) => {
    const now = ctx.weights[o.sym] || 0; return (o.weight === 0 || now === 0) ? o.weight !== now : Math.abs(o.weight - now) >= drift;
  });
  return { orders, note };
}

const DAILY = { "swing-double7": double7, "swing-ibs": weakClose, "swing-ath": allTimeHigh, "quant-sectors": sectorTrend,
  "quant-haa": (ctx) => monthly(ctx, [...HAA, "TIP", "BIL"], haaTarget),
  "quant-baa": (ctx) => monthly(ctx, [...new Set([...BAA.canary, ...BAA.offense, ...BAA.defense])], baaTarget) };
const planDaily = (id, ctx) => DAILY[id](ctx);

// ================================================================ day rules
// Decide on the newest sealed minute bar. Returns null (nothing to decide this minute) or { target: { SYM: weight }, why, note }
// with signed weights; symbols missing from target go flat.
const session = (bars, day, close) => (bars || []).filter((b) => b.d === day && b.m >= OPEN && b.m < close);
function vwapOf(bars) { let pv = 0, v = 0; for (const b of bars) { const w = b.v > 0 ? b.v : 0; pv += w * (b.h + b.l + b.c) / 3; v += w; } return v > 0 ? pv / v : null; }
// Enough of the session must have printed for a VWAP to mean anything.
const complete = (s) => s.length > 0 && s[0].m === OPEN && s.length >= 0.95 * (s.at(-1).m - OPEN + 1);
const FLAT_BEFORE = 4; // decide to flatten four minutes before the close, so the fill still prints in the session

function vwapTrend(ctx) {
  const s = session(ctx.minute.QQQ, ctx.day, ctx.close), b = s.at(-1); if (!b) return null;
  const mins = b.m + 1 - OPEN; if (mins < 5 || mins % 5) return null;
  if (!complete(s)) return { skip: "QQQ minute bars are incomplete" };
  const v = vwapOf(s); if (!v || b.c === v) return null;
  const up = b.c > v;
  return { target: { QQQ: up ? 1 : -1 }, why: `QQQ ${b.c.toFixed(2)} is ${up ? "above" : "below"} the VWAP (${v.toFixed(2)})` };
}

// history30: { SYM: [{ d, m, o, c }] } half-hour bars from earlier sessions (m = bar start).
function noiseBand(ctx, { days = 14, volTarget = 0.02, maxLev = 4 } = {}) {
  const s = session(ctx.minute.SPY, ctx.day, ctx.close), b = s.at(-1); if (!b) return null;
  const at = b.m + 1; if (at % 30 || at < OPEN + 30) return null;
  if (!complete(s)) return { skip: "SPY minute bars are incomplete" };
  const by = new Map(); for (const h of ctx.history30.SPY || []) if (h.d < ctx.day) { if (!by.has(h.d)) by.set(h.d, []); by.get(h.d).push(h); }
  const past = [...by.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([, v]) => v.sort((x, y) => x.m - y.m)).filter((v) => v[0].m === OPEN && v.length >= 6);
  const recent = past.slice(-days - 1), moves = recent.slice(-days).map((v) => { const h = v.find((x) => x.m + 30 === at); return h ? Math.abs(h.c / v[0].o - 1) : null; }).filter((x) => x != null);
  if (recent.length < days + 1 || moves.length < days - 2) return { skip: "14 sessions of SPY half-hour history aren't available" };
  const closes = recent.map((v) => v.at(-1).c), vol = sd(returns(closes)), prev = closes.at(-1), open = s[0].o, sigma = mean(moves), v = vwapOf(s);
  if (!(vol > 0) || !v) return null;
  const hi = Math.max(open, prev) * (1 + sigma), lo = Math.min(open, prev) * (1 - sigma), size = Math.min(maxLev, volTarget / vol);
  const dir = b.c > hi && b.c > v ? 1 : b.c < lo && b.c < v ? -1 : 0;
  return { target: dir ? { SPY: dir * size } : {}, why: dir ? `SPY ${b.c.toFixed(2)} broke ${dir > 0 ? "above" : "below"} its normal range (${lo.toFixed(2)}–${hi.toFixed(2)}), ${size.toFixed(1)}× size` : `SPY ${b.c.toFixed(2)} is inside its normal range (${lo.toFixed(2)}–${hi.toFixed(2)})` };
}

function lastHalfHour(ctx) {
  const target = {}, bits = [], rows = ["SPY", "IWM", "IYR"].map((sym) => [sym, session(ctx.minute[sym], ctx.day, ctx.close)]);
  if (!rows.some(([, s]) => s.length && s.at(-1).m + 1 === ctx.close - 30)) return null;
  for (const [sym, s] of rows) {
    const b = s.at(-1); if (!b || b.m + 1 !== ctx.close - 30) return { skip: `Waiting for ${sym} prices` };
    const ten = s.find((x) => x.m === OPEN + 29), prev = ctx.prevClose[sym];
    if (!ten || !(prev > 0) || ten.c === prev) continue;
    const r = ten.c / prev - 1; target[sym] = r > 0 ? 1 / 3 : -1 / 3; bits.push(`${sym} ${p2(r)}`);
  }
  return { target, why: bits.length ? `First half-hour: ${bits.join(", ")}` : "First-half-hour prices unavailable" };
}

const DAY_RULES = { "day-vwap": vwapTrend, "day-noise": noiseBand, "day-lasthalf": lastHalfHour };
function planDay(id, ctx) {
  const t = byId(id), last = Math.max(...t.symbols.map((s) => { const b = session(ctx.minute[s], ctx.day, ctx.close).at(-1); return b ? b.m : -1; }));
  if (last + 1 >= ctx.close - FLAT_BEFORE) return { target: {}, why: "Flat before the close" };
  return DAY_RULES[id](ctx);
}

module.exports = { rulesOf, START, OPEN, DESKS, TRADERS, SECTORS, LARGE_CAPS, FLAT_BEFORE, byId, planDaily, planDay, monthEnds, avgMom, fastMom, slowMom, haaTarget, baaTarget, sectorState, vwapOf };
