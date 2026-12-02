// Day trader — ONE strategy: the 5-minute Opening Range Breakout (ORB), as tested in
//   Zarattini, Barbon & Aziz, "A Profitable Day Trading Strategy For The U.S. Equity Market" (SSRN 4729284, 2024) and
//   Zarattini & Aziz, "Can Day Trading Really Be Profitable?" (SSRN 4416622, 2023); the opening-range idea goes back to
//   Toby Crabel, "Day Trading with Short Term Price Patterns and Opening Range Breakout" (1990).
// Rules (one trade per ETF per day, paper money):
//   1. the opening range is the first 5 one-minute bars (9:30–9:34 ET)
//   2. if that 5-minute candle closed up, go long at the next minute's open; if it closed down, go short; flat = no trade
//   3. stop at the other side of the opening range (the range low for a long, the high for a short)
//   4. profit target 10R (10× the stop distance); otherwise exit at the last minute before the close
// Pure functions; server.js supplies the bars and keeps the account.
"use strict";
const DTC = require("./daytrade-core.js");

const ORB = Object.freeze({
  universe: Object.freeze(["SPY", "QQQ", "IWM", "DIA"]), // liquid index ETFs only (easy to borrow, tight spreads)
  rangeMinutes: 5,
  targetR: 10,
  lateMinutes: 2, // the decision may still be taken up to 2 minutes after the range closes; later than that, no trade
  minRangePct: 0.0005, // skip a range narrower than 0.05% of price (stop would sit inside the costs)
  minBodyPct: 0.0001, // skip a near-flat (doji) opening candle
});

// bars: one symbol's minute bars ({ t, d, m, o, h, l, c, v }); returns an idea for the server's paper order path, or null.
function findOpeningRangeBreakout(symbol, bars, { day, now, close = DTC.CLOSE, maxLagSec = 90, costPerSide = 0.0005, shortBorrow = 0.0001 } = {}) {
  if (!ORB.universe.includes(symbol) || !Array.isArray(bars) || typeof day !== "string" || !Number.isFinite(now)) return null;
  const regular = bars.filter((b) => b.d === day && b.m >= DTC.OPEN && b.m < close && (b.t + 60) * 1000 <= now);
  const range = regular.slice(0, ORB.rangeMinutes);
  if (range.length < ORB.rangeMinutes || range[0].m !== DTC.OPEN ||
      !range.every((b, i) => DTC.validMinuteBar(b) && (!i || (b.t === range[i - 1].t + 60 && b.m === range[i - 1].m + 1)))) return null;
  const last = regular.at(-1), rangeEnd = DTC.OPEN + ORB.rangeMinutes - 1;
  if (last.m < rangeEnd || last.m > rangeEnd + ORB.lateMinutes || !DTC.paperBarReady(last, now, maxLagSec)) return null;
  const open = range[0].o, rclose = range.at(-1).c;
  const hi = Math.max(...range.map((b) => b.h)), lo = Math.min(...range.map((b) => b.l));
  const body = (rclose - open) / open;
  if (!(hi > lo) || (hi - lo) / open < ORB.minRangePct || Math.abs(body) < ORB.minBodyPct) return null;
  const long = body > 0, dir = long ? "long" : "short", side = long ? 1 : -1;
  const ref = last.c, stop = long ? lo : hi, stopDistance = Math.abs(ref - stop);
  if (!(stopDistance > 0) || side * (ref - stop) <= 0) return null; // price already back through the far side of the range
  const targetDistance = stopDistance * ORB.targetR, target = ref + side * targetDistance;
  if (!(target > 0)) return null;
  const cost = (ref + target) * costPerSide + (long ? 0 : ref * shortBorrow);
  const hold = Math.max(1, close - 1 - (last.m + 1)); // minutes from the entry bar to one minute before the close
  return {
    kind: "orb", dir, side, stop, target, stopDistance, targetDistance, hold,
    costPerSide, shortBorrow, minGrossCostX: 1,
    netTargetBps: (targetDistance - cost) / ref * 1e4,
    rangeHigh: hi, rangeLow: lo,
    why: `5-minute opening range ${long ? "closed up" : "closed down"} (${(body * 100).toFixed(2)}%): ${dir} with a stop at the range ${long ? "low" : "high"} ${stop.toFixed(2)}, target 10R, else out before the close`,
  };
}

module.exports = { ORB, findOpeningRangeBreakout };
