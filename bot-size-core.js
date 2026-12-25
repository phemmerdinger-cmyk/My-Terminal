// How much of its normal size a paper bot may trade. Every signal bot starts at half size and has to earn the rest with
// closed trades that beat the S&P 500 after costs. Pure; tests/bot-size-core.test.js.
// The S&P 500 it is measured against is held at the bot's own size, day by day: a half-size bot is compared with half a
// position in the index. Otherwise a small bot could never beat a rising market and never grow.
"use strict";
const STEPS = Object.freeze([{ x: 0.5, name: "Starting size" }, { x: 0.75, name: "Growing" }, { x: 1, name: "Full size" }]);
const MIN = 20, FULL = 40, CUT = 0.25;

// equity: [{ d, v, s, x }] daily closing value, S&P level and the size in force that day (missing: full size, the old rule)
function benchmark(equity, s0) {
  let total = 1, prev = s0 > 0 ? s0 : null;
  for (const p of equity || []) { const s = p.s ?? p.spx; if (!(s > 0)) continue; if (prev) total *= 1 + (s / prev - 1) * (p.x > 0 ? p.x : 1); prev = s; }
  return total - 1;
}
function size({ closed = 0, ret = 0, bench = 0 } = {}) {
  const lead = ret - bench, ahead = lead > 0 && ret > 0, left = (n) => Math.max(0, n - closed), pts = `${Math.abs(lead * 100).toFixed(2)} points`;
  if (closed < MIN) return { x: STEPS[0].x, step: 0, name: STEPS[0].name, why: `${closed} of ${MIN} closed trades. It grows only after ${MIN}, and only if it is ahead of the S&P 500 after costs.` };
  if (!ahead) return { x: CUT, step: -1, name: "Cut back", why: lead > 0 ? `Ahead of the S&P 500 but losing money after costs over ${closed} closed trades, so it trades a quarter of its size until it makes money.` : `${pts} behind the S&P 500 after ${closed} closed trades, so it trades a quarter of its size until it catches up.` };
  if (closed < FULL) return { x: STEPS[1].x, step: 1, name: STEPS[1].name, why: `${pts} ahead of the S&P 500 after ${closed} closed trades. Full size after ${left(FULL)} more if it stays ahead.` };
  return { x: 1, step: 2, name: STEPS[2].name, why: `${pts} ahead of the S&P 500 after costs over ${closed} closed trades.` };
}
const ofBook = (b, start, s0) => { const last = (b.equity || []).at(-1); return size({ closed: b.closed || 0, ret: last ? last.v / start - 1 : 0, bench: benchmark(b.equity, s0) }); };
// Whole-share orders at a reduced size. SPY, QQQ and DIA cost more than a cut-back order, so rounding down gave 0 shares and
// the bot could never trade (or earn its size back). One share is the smallest order; the risk checks still decide on it.
const wholeShares = ({ full, factor, cap = Infinity }) => (full >= 1 && factor > 0 && cap >= 1 ? Math.max(1, Math.floor(Math.min(full * factor, cap))) : 0);
// Shares at the price the order actually fills at: the approved risk is kept, but a one-share order isn't rounded to nothing
// because the fill was a cent worse. perShare over maxRisk still means no trade.
const fillShares = ({ limited, approved, plannedRisk, perShare, maxRisk }) => {
  if (!(limited >= 1 && approved >= 1 && perShare > 0)) return 0;
  const n = Math.floor(Math.min(limited, approved, plannedRisk / perShare)); return n >= 1 ? n : perShare <= maxRisk ? 1 : 0;
};
module.exports = { wholeShares, fillShares, size, benchmark, ofBook, STEPS, MIN, FULL, CUT };
