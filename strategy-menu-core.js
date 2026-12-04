// Trader strategy menu (2026-12-03): each paper trader can run one of three published rule sets, picked by the owner on
// Trade Desk. Switching keeps the trader's account: open positions are managed by the new strategy's exit rules.
// Pure functions; server.js supplies prices/bars and keeps the accounts. Paper money only.
//   Swing (daily closes, 45 large caps, 10 equal slots, 8% stop, 7-session time exit):
//     rsi2        Connors & Alvarez 2008: above the 200-day, 2-day RSI < 10 → buy; close above the 5-day average → sell
//     double7     Connors & Alvarez 2009 "Double 7s": above the 200-day, close at a 7-day low → buy; close at a 7-day high → sell
//     cumrsi      Connors & Alvarez 2009 "Cumulative RSI": above the 200-day, RSI(2) of the last 2 days summed < 35 → buy; RSI(2) > 65 → sell
//   Day (minute bars on SPY/QQQ/IWM/DIA, one trade per ETF per day, out one minute before the close):
//     orb5        5-minute opening range breakout (Zarattini, Barbon & Aziz 2024): stop at the far side of the range, 10R target
//     orb15       15-minute opening range breakout (Crabel 1990; Zarattini & Aziz 2023): same rules on the 9:30–9:44 range
//     vwap        VWAP trend (Zarattini & Aziz 2023): at 10:00 ET trade the side of the session VWAP, stop at the VWAP, 10R target
//   Quant (daily closes, 8 asset-class ETFs, 10% volatility target, rest in T-bills):
//     tsmom       time-series momentum (Moskowitz, Ooi & Pedersen 2012): hold each asset beating T-bills over 12 months, inverse-vol sized
//     dual        dual momentum (Antonacci 2014): the top 3 assets by 12-month return, only if they beat T-bills, equal weight
//     parity      naive risk parity (Maillard, Roncalli & Teiletche 2010 inverse-volatility form): all 8 assets, no trend filter
"use strict";
const DTC = require("./daytrade-core.js");

const MENU = Object.freeze({
  swing: [
    { key: "rsi2", name: "RSI(2) pullback", source: "Connors & Alvarez (2008)", summary: "Buys large caps above their 200-day average after a 2-day RSI below 10; sells when the close gets back above the 5-day average.",
      rules: ["Buy at the opening scan: close above the 200-day average and 2-day RSI under 10 (deepest pullback first)", "Sell: close above the 5-day average, 7 trading days held, or an 8% stop-loss", "10 equal slots"] },
    { key: "double7", name: "Double 7s", source: "Connors & Alvarez (2009)", summary: "Buys large caps above their 200-day average that close at a 7-day low; sells when they close at a 7-day high.",
      rules: ["Buy at the opening scan: close above the 200-day average and at the lowest close of the last 7 days", "Sell: close at the highest close of the last 7 days, 7 trading days held, or an 8% stop-loss", "10 equal slots"] },
    { key: "cumrsi", name: "Cumulative RSI", source: "Connors & Alvarez (2009)", summary: "Buys large caps above their 200-day average when the last two 2-day RSI readings add up to under 35; sells when RSI(2) rises above 65.",
      rules: ["Buy at the opening scan: close above the 200-day average and RSI(2) today + yesterday under 35 (lowest first)", "Sell: RSI(2) above 65, 7 trading days held, or an 8% stop-loss", "10 equal slots"] },
  ],
  day: [
    { key: "orb5", name: "5-minute opening range breakout", source: "Zarattini, Barbon & Aziz (2024)", summary: "Trades SPY, QQQ, IWM and DIA in the direction of the first 5-minute candle, stop at the other side, target 10R, out by the close.",
      rules: ["Range: 9:30–9:34 ET; entry 9:35–9:37 ET in the direction the range candle closed", "Stop at the far side of the range; target 10× the risk; otherwise out one minute before the close", "One trade per ETF per day"] },
    { key: "orb15", name: "15-minute opening range breakout", source: "Crabel (1990); Zarattini & Aziz (2023)", summary: "The same breakout rules on the first 15 minutes, which waits out more of the opening noise.",
      rules: ["Range: 9:30–9:44 ET; entry 9:45–9:47 ET in the direction the range candle closed", "Stop at the far side of the range; target 10× the risk; otherwise out one minute before the close", "One trade per ETF per day"] },
    { key: "vwap", name: "VWAP trend", source: "Zarattini & Aziz (2023)", summary: "At 10:00 ET goes long an index ETF trading above its session VWAP, short below it; stop at the VWAP, out by the close.",
      rules: ["Decision 10:00–10:02 ET: price above the session's volume-weighted average price → long, below → short", "Stop at the VWAP at entry; target 10× the risk; otherwise out one minute before the close", "One trade per ETF per day"] },
  ],
  quant: [
    { key: "tsmom", name: "Trend following", source: "Moskowitz, Ooi & Pedersen (2012)", summary: "Holds each of 8 asset-class ETFs only while its 12-month return beats T-bills, sized by inverse volatility.",
      rules: ["Signal: 12-month return minus T-bills; hold only while positive", "Size: inverse 60-day volatility, each ≤ 25%; book scaled to 10% volatility", "Rest in T-bills (BIL); rebalance at the next open"] },
    { key: "dual", name: "Dual momentum", source: "Antonacci (2014)", summary: "Holds the 3 assets with the best 12-month returns, but only those beating T-bills, in equal weights.",
      rules: ["Rank the 8 ETFs by 12-month return; keep the top 3 that also beat T-bills", "Equal weight; book scaled to 10% volatility", "Rest in T-bills (BIL); rebalance at the next open"] },
    { key: "parity", name: "Risk parity", source: "Maillard, Roncalli & Teiletche (2010)", summary: "Holds all 8 asset-class ETFs all the time, each sized so it adds similar risk; no trend filter.",
      rules: ["Weight: inverse 60-day volatility for all 8 ETFs, each ≤ 25%", "Book scaled to 10% volatility", "Rest in T-bills (BIL); rebalance at the next open"] },
  ],
});
const BOTS = Object.keys(MENU);
const DEFAULTS = Object.freeze({ swing: "rsi2", day: "orb5", quant: "tsmom" });
const find = (bot, key) => (MENU[bot] || []).find((s) => s.key === key) || null;
const valid = (bot, key) => !!find(bot, key);
// the saved picks, cleaned: anything unknown falls back to the trader's original strategy
function normalize(picks) {
  const out = {}; for (const b of BOTS) out[b] = picks && valid(b, picks[b] && picks[b].key) ? { key: picks[b].key, since: picks[b].since || null, prev: picks[b].prev || null } : { key: DEFAULTS[b], since: null, prev: null };
  return out;
}
function pick(picks, bot, key, now = Date.now()) {
  if (!BOTS.includes(bot)) return { ok: false, error: "Unknown trader." };
  if (!valid(bot, key)) return { ok: false, error: "That strategy isn't available for this trader." };
  const cur = normalize(picks);
  if (cur[bot].key === key) return { ok: true, changed: false, picks: cur };
  cur[bot] = { key, since: now, prev: cur[bot].key };
  return { ok: true, changed: true, picks: cur };
}
function view(picks) {
  const cur = normalize(picks), out = {};
  for (const b of BOTS) out[b] = { active: cur[b].key, since: cur[b].since, options: MENU[b].map((s) => ({ ...s, active: s.key === cur[b].key })) };
  return out;
}

// ---- swing: inputs from finalized daily closes. x: { last, m200, m5, full200, rsi2, rsi2Prev, lo7, hi7 }
const SWING = { rsiBuy: 10, cumBuy: 35, cumSell: 65 };
function swingSignal(key, x) {
  const up = !!(x.full200 && x.last > x.m200);
  if (key === "double7") {
    const setup = up && x.lo7 != null && x.last <= x.lo7, exit = x.hi7 != null && x.last >= x.hi7;
    return { setup, exitSignal: exit, rank: x.lo7 && x.hi7 > x.lo7 ? 1 - (x.last - x.lo7) / (x.hi7 - x.lo7) : 0,
      why: `Double 7s: closed at a 7-day low (${x.last.toFixed(2)}) while above its 200-day average (${(x.m200 || 0).toFixed(2)})`,
      exitWhy: `Double 7s exit: closed at a 7-day high (${x.last.toFixed(2)})` };
  }
  if (key === "cumrsi") {
    const cum = x.rsi2 != null && x.rsi2Prev != null ? x.rsi2 + x.rsi2Prev : null;
    return { setup: up && cum != null && cum < SWING.cumBuy, exitSignal: x.rsi2 != null && x.rsi2 > SWING.cumSell, rank: cum == null ? 0 : 1 - cum / 200,
      why: `Cumulative RSI: RSI(2) ${x.rsi2 != null ? x.rsi2.toFixed(1) : "?"} + ${x.rsi2Prev != null ? x.rsi2Prev.toFixed(1) : "?"} = ${cum != null ? cum.toFixed(1) : "?"} (< ${SWING.cumBuy}) while above its 200-day average`,
      exitWhy: `Cumulative RSI exit: RSI(2) ${x.rsi2 != null ? x.rsi2.toFixed(1) : "?"} > ${SWING.cumSell}` };
  }
  return { setup: up && x.rsi2 != null && x.rsi2 < SWING.rsiBuy, exitSignal: x.m5 != null && x.last > x.m5, rank: x.rsi2 == null ? 0 : 1 - x.rsi2 / 100,
    why: `RSI(2) pullback: 2-day RSI ${x.rsi2 != null ? x.rsi2.toFixed(1) : "?"} (< ${SWING.rsiBuy}) while above its 200-day average (${x.last.toFixed(2)} > ${(x.m200 || 0).toFixed(2)})`,
    exitWhy: `RSI(2) exit: closed back above its 5-day average (${x.last.toFixed(2)} > ${(x.m5 || 0).toFixed(2)})` };
}
// extra daily inputs the swing menu needs, from finalized closes (oldest → newest)
function swingInputs(closes, rsi) {
  const n = closes.length, last7 = closes.slice(-7);
  return { rsi2Prev: n > 2 ? rsi(closes.slice(0, -1), 2) : null, lo7: last7.length === 7 ? Math.min(...last7) : null, hi7: last7.length === 7 ? Math.max(...last7) : null };
}

// ---- day: ideas in the same shape as orb-core.js, so the server's paper order path accepts them
const DAY = Object.freeze({ universe: Object.freeze(["SPY", "QQQ", "IWM", "DIA"]), targetR: 10, lateMinutes: 2, minRangePct: 0.0005, minBodyPct: 0.0001, vwapAt: 30, minVwapGap: 0.0005 });
// minutes after 9:30 when each day strategy decides (the entry window is that minute + lateMinutes)
const decideAfter = (key) => (key === "orb15" ? 15 : key === "vwap" ? DAY.vwapAt : 5);
function sessionBars(bars, day, now, close) { return bars.filter((b) => b.d === day && b.m >= DTC.OPEN && b.m < close && (b.t + 60) * 1000 <= now); }
function contiguous(range) { return range.every((b, i) => DTC.validMinuteBar(b) && (!i || (b.t === range[i - 1].t + 60 && b.m === range[i - 1].m + 1))); }
function makeIdea(kind, long, ref, stop, last, close, costPerSide, shortBorrow, why, extra = {}) {
  const side = long ? 1 : -1, stopDistance = Math.abs(ref - stop);
  if (!(stopDistance > 0) || side * (ref - stop) <= 0) return null;
  const targetDistance = stopDistance * DAY.targetR, target = ref + side * targetDistance;
  if (!(target > 0)) return null;
  const cost = (ref + target) * costPerSide + (long ? 0 : ref * shortBorrow);
  return { kind, dir: long ? "long" : "short", side, stop, target, stopDistance, targetDistance, hold: Math.max(1, close - 1 - (last.m + 1)),
    costPerSide, shortBorrow, minGrossCostX: 1, netTargetBps: (targetDistance - cost) / ref * 1e4, why, ...extra };
}
function dayIdea(key, symbol, bars, { day, now, close = DTC.CLOSE, maxLagSec = 90, costPerSide = 0.0005, shortBorrow = 0.0001 } = {}) {
  if (!DAY.universe.includes(symbol) || !Array.isArray(bars) || typeof day !== "string" || !Number.isFinite(now)) return null;
  const regular = sessionBars(bars, day, now, close), n = decideAfter(key), first = regular.slice(0, n);
  if (first.length < n || first[0].m !== DTC.OPEN || !contiguous(first)) return null;
  const last = regular.at(-1), end = DTC.OPEN + n - 1;
  if (last.m < end || last.m > end + DAY.lateMinutes || !DTC.paperBarReady(last, now, maxLagSec)) return null;
  const ref = last.c;
  if (key === "vwap") {
    let pv = 0, v = 0; for (const b of regular) { const w = b.v > 0 ? b.v : 0; pv += w * (b.h + b.l + b.c) / 3; v += w; }
    if (!(v > 0)) return null;
    const vw = pv / v; if (Math.abs(ref - vw) / vw < DAY.minVwapGap) return null;
    const long = ref > vw;
    return makeIdea("vwap", long, ref, vw, last, close, costPerSide, shortBorrow,
      `VWAP trend at 10:00: price ${ref.toFixed(2)} is ${long ? "above" : "below"} the session VWAP ${vw.toFixed(2)}: ${long ? "long" : "short"} with a stop at the VWAP, target 10R, else out before the close`, { vwap: vw });
  }
  const open = first[0].o, rclose = first.at(-1).c, hi = Math.max(...first.map((b) => b.h)), lo = Math.min(...first.map((b) => b.l)), body = (rclose - open) / open;
  if (!(hi > lo) || (hi - lo) / open < DAY.minRangePct || Math.abs(body) < DAY.minBodyPct) return null;
  const long = body > 0;
  return makeIdea("orb", long, ref, long ? lo : hi, last, close, costPerSide, shortBorrow,
    `${n}-minute opening range ${long ? "closed up" : "closed down"} (${(body * 100).toFixed(2)}%): ${long ? "long" : "short"} with a stop at the range ${long ? "low" : "high"} ${(long ? lo : hi).toFixed(2)}, target 10R, else out before the close`,
    { rangeHigh: hi, rangeLow: lo, rangeMinutes: n });
}

module.exports = { MENU, BOTS, DEFAULTS, find, valid, normalize, pick, view, SWING, swingSignal, swingInputs, DAY, decideAfter, dayIdea };
