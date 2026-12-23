"use strict";

const INST = require("./public/instruments-core.js");
const PAPER = require("./paper-execution-core.js");
const { rsi } = require("./extra-bots-core.js");

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE, START = 5000;
const MARKETS = Object.freeze({
  "SHEL.L": { type: "equity", zone: "Europe/London", label: "London" },
  "SAP.DE": { type: "equity", zone: "Europe/Berlin", label: "Germany" },
  "7203.T": { type: "equity", zone: "Asia/Tokyo", label: "Tokyo" },
  "EURUSD=X": { type: "forex", zone: "America/New_York", label: "Forex" },
  "GBPUSD=X": { type: "forex", zone: "America/New_York", label: "Forex" },
  "BTC-USD": { type: "crypto", zone: "UTC", label: "Spot crypto" },
  "ETH-USD": { type: "crypto", zone: "UTC", label: "Spot crypto" },
  // more US$-quoted pairs and coins so the books have real setups to find overnight (no currency conversion needed)
  "AUDUSD=X": { type: "forex", zone: "America/New_York", label: "Forex" },
  "NZDUSD=X": { type: "forex", zone: "America/New_York", label: "Forex" },
  "SOL-USD": { type: "crypto", zone: "UTC", label: "Spot crypto" },
  "XRP-USD": { type: "crypto", zone: "UTC", label: "Spot crypto" },
  "ADA-USD": { type: "crypto", zone: "UTC", label: "Spot crypto" },
  "DOGE-USD": { type: "crypto", zone: "UTC", label: "Spot crypto" },
  "AVAX-USD": { type: "crypto", zone: "UTC", label: "Spot crypto" },
  "LINK-USD": { type: "crypto", zone: "UTC", label: "Spot crypto" },
  "LTC-USD": { type: "crypto", zone: "UTC", label: "Spot crypto" },
});
const RULES = {
  swing: ["Foreign stocks: RSI(2) pullbacks above the 200-session average.", "Forex: shallower pullbacks above a 100-session trend, with tighter stops.", "Spot crypto: deep pullbacks above the 100-day trend, with wider stops and smaller weights."],
  day: ["Foreign stocks: break above the first 15 minutes of the local regular session, then exit before the session ends when prices allow.", "Forex: break above the previous hour's range on completed five-minute bars.", "Spot crypto: break above the previous two hours' range on completed five-minute bars. Forex and crypto use intraday stops, targets and a two-hour holding limit."],
  quant: ["Foreign stocks and forex: hold positive 12-month trends with size inversely related to recent volatility.", "Spot crypto: use 90-day momentum, with a lower maximum weight.", "Review once per completed daily bar and trade only meaningful weight changes."],
};

const clocks = new Map();
function localClock(at, zone) {
  if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }));
  const p = Object.fromEntries(clocks.get(zone).formatToParts(at).map(({ type, value }) => [type, value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: +p.hour * 60 + +p.minute };
}

// The daily pause is the 8-9 PM analysis hour, when US stocks don't trade either.
const REVIEW_FROM = 1200, REVIEW_TO = 1260;
function marketReview(at = Date.now(), reviewedAt = 0) {
  const zone = "America/New_York", { day, minute } = localClock(at, zone);
  const active = minute >= REVIEW_FROM && minute < REVIEW_TO;
  const reviewed = Number.isFinite(reviewedAt) && reviewedAt > 0 && reviewedAt <= at &&
    localClock(reviewedAt, zone).day === day && localClock(reviewedAt, zone).minute >= REVIEW_FROM;
  return { day, active, needsReview: minute >= REVIEW_FROM && !reviewed, allowsOrders: minute < REVIEW_FROM || (!active && reviewed) };
}

// 9:30 AM–4:00 PM New York time on weekdays belongs to the US market: the three bots trade US stocks then, so the global
// books open no new positions (exits, stops and session-end sales still run so nothing is left stranded).
function usHours(at = Date.now()) {
  const { minute } = localClock(at, "America/New_York");
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" }).format(new Date(at));
  return wd !== "Sat" && wd !== "Sun" && minute >= 570 && minute < 960;
}

function eligibleQuote(asset, quote, now, after = 0) {
  if (!PAPER.usableQuote(quote, now, after) || quote.delayMin > 0 || quote.reference) return false;
  if (asset.type === "equity") {
    const window = quote.periods?.regular;
    return !!window && window.start <= quote.marketTime && quote.marketTime <= now && now < window.end;
  }
  return asset.type === "crypto" ? quote.provider === "yahoo" || quote.provider === "coinbase" && quote.verifiedMarketTime === true :
    quote.provider === "yahoo" && INST.marketStatus(INST.normalize(quote.symbol || "EURUSD=X"), now).code === "OPEN";
}

function completedBars(candles, asset, now, intraday = false) {
  const date = localClock(now, asset.zone).day;
  const out = new Map();
  for (const bar of candles || []) {
    if (!Number.isFinite(bar.time) || bar.time <= 0 || ![bar.open, bar.high, bar.low, bar.close].every((p) => Number.isFinite(p) && p > 0) ||
        bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close)) continue;
    if (intraday ? bar.time * 1000 + 5 * MINUTE > now : localClock(bar.time * 1000, asset.zone).day >= date) continue;
    out.set(bar.time, bar);
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}

const mean = (values) => values.reduce((sum, p) => sum + p, 0) / values.length;
function swingSignal(asset, bars, position, price, now) {
  const p = asset.type === "equity" ? [200, 10, 5, 0.08, 0.12] : asset.type === "forex" ? [100, 15, 5, 0.02, 0.12] : [100, 10, 10, 0.12, 0.08];
  const [lookback, limit, exit, stop, weight] = p;
  const close = bars.map((b) => b.close);
  if (position && (price <= position.cost * (1 - stop) || now - position.at >= 9 * DAY)) {
    return { side: "SELL", all: true, why: price <= position.cost * (1 - stop) ? `Swing stop reached (${Math.round(stop * 100)}% below entry).` : "Swing holding limit reached." };
  }
  if (close.length < lookback) return null;
  const last = close.at(-1), bar = bars.at(-1).time;
  if (position) return last > mean(close.slice(-exit)) ? { side: "SELL", all: true, bar, why: `Pullback recovered above its ${exit}-session average.` } : null;
  const trend = mean(close.slice(-lookback)), strength = rsi(close, 2);
  return last > trend && strength != null && strength < limit
    ? { side: "BUY", weight, bar, why: `RSI(2) ${strength.toFixed(1)} below ${limit}, while above the ${lookback}-session trend.` } : null;
}

function daySignal(asset, bars, position, price, now, quote) {
  if (position) {
    if (price <= position.stop || price >= position.target || now >= position.expires) {
      const why = price <= position.stop ? "Intraday breakout stop reached." : price >= position.target ? "Intraday breakout target reached." : "Intraday holding window ended.";
      return { side: "SELL", all: true, why };
    }
    return null;
  }
  const latest = bars.at(-1);
  if (!latest || now - latest.time * 1000 > 11 * MINUTE) return null;
  const opening = asset.type === "equity", session = quote.periods?.regular;
  const end = opening ? session.start + 15 * MINUTE : latest.time * 1000;
  const n = opening ? 3 : asset.type === "forex" ? 12 : 24;
  const selected = bars.filter((b) => b.time * 1000 < end && b.time * 1000 >= end - n * 5 * MINUTE);
  if (selected.length !== n || selected.some((b, i) => b.time * 1000 !== end - (n - i) * 5 * MINUTE)) return null;
  if (opening && (latest.time * 1000 < end || now >= Math.min(session.start + 75 * MINUTE, session.end - 15 * MINUTE))) return null;
  const high = Math.max(...selected.map((b) => b.high)), low = Math.min(...selected.map((b) => b.low));
  if (latest.close <= high || price <= high || high <= low) return null;
  const risk = Math.min(0.06, Math.max(0.003, (high - low) / (2 * latest.close)));
  const label = opening ? "15-minute local opening range" : n === 12 ? "previous hour's range" : "previous two hours' range";
  return { side: "BUY", weight: Math.min(0.12, 0.002 / risk), bar: latest.time, dayKey: opening ? session.start : null,
    risk, expires: opening ? session.end - 10 * MINUTE : now + 120 * MINUTE, why: `A completed five-minute bar broke above the ${label}.` };
}

function quantSignal(asset, bars, position, price, equity) {
  const lookback = asset.type === "crypto" ? 90 : 252, close = bars.map((b) => b.close);
  if (close.length <= lookback) return null;
  const recent = close.slice(-61), returns = recent.slice(1).map((p, i) => p / recent[i] - 1);
  const average = mean(returns), vol = Math.sqrt(mean(returns.map((r) => (r - average) ** 2)) * (asset.type === "crypto" ? 365 : 252));
  if (!(vol > 0)) return null;
  const momentum = close.at(-1) / close.at(-1 - lookback) - 1;
  const weight = momentum > 0 ? Math.min(asset.type === "crypto" ? 0.08 : 0.15, 0.025 / vol) : 0;
  const dollars = equity * weight - (position?.shares || 0) * price;
  const why = `${lookback}-session price momentum ${(momentum * 100).toFixed(1)}%; target ${Math.round(weight * 100)}% after volatility sizing.`;
  const bar = bars.at(-1).time;
  if (!weight && position) return { side: "SELL", all: true, bar, why };
  if (Math.abs(dollars) < equity * 0.015) return null;
  return dollars > 0 ? { side: "BUY", amount: dollars, bar, why } : { side: "SELL", amount: -dollars, bar, why };
}

module.exports = { START, MARKETS, RULES, MINUTE, localClock, usHours, marketReview, eligibleQuote, completedBars, swingSignal, daySignal, quantSignal };
