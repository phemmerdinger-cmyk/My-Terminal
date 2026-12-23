(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MDQuoteStream = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const positive = (value) => Number.isFinite(value) && value > 0;
  const inSession = (time, session) => positive(session?.start) && positive(session?.end) &&
    time >= session.start && time < session.end;

  function withTrade(quote, price, marketTime) {
    const change = positive(quote.prevClose) ? price - quote.prevClose : null;
    const changePct = change === null ? null : (change / quote.prevClose) * 100;
    const next = {
      ...quote, price, marketTime, change,
      changePct: Number.isFinite(changePct) ? changePct : null,
      dayHigh: positive(quote.dayHigh) ? Math.max(quote.dayHigh, price) : price,
      dayLow: positive(quote.dayLow) ? Math.min(quote.dayLow, price) : price,
      streamed: true,
    };
    if (Array.isArray(quote.spark) && quote.spark.length) {
      next.spark = quote.spark.slice();
      next.spark[next.spark.length - 1] = price;
    }
    if (next.status === "awaiting-market-print") delete next.status;
    return next;
  }

  // A trade before the open or after the close moves the pre-market / after-hours line, never the regular-session price.
  function extended(quote, tick) {
    const s = quote.regularSession, per = quote.periods || {};
    if (quote.extSession === "pre") { // the page is already showing the pre-market price as the main number
      if (!s || tick.t >= s.start || !positive(quote.lastClose) || !(tick.t > quote.marketTime)) return quote;
      return { ...quote, price: tick.p, marketTime: tick.t, change: tick.p - quote.lastClose, changePct: (tick.p / quote.lastClose - 1) * 100, streamed: true };
    }
    const put = (key, base) => { if (quote[key] && !(tick.t > quote[key].marketTime)) return quote; const change = positive(base) ? tick.p - base : null;
      return { ...quote, [key]: { ...(quote[key] || {}), price: tick.p, marketTime: tick.t, change, changePct: change === null ? null : (change / base) * 100 } }; };
    if (inSession(tick.t, per.post) && !(s && tick.t < s.end)) return put("postMarket", quote.price);
    if (inSession(tick.t, per.pre) && !(s && tick.t >= s.start)) return put("preMarket", quote.marketTime < (s ? s.start : tick.t) ? quote.price : quote.prevClose);
    // between sessions only an owner's quote carries an overnight line (their Robinhood login); it is updated, never created
    if (quote.overnight && !inSession(tick.t, per.pre) && !inSession(tick.t, per.post) && !(s && inSession(tick.t, s))) { const n = put("overnight", quote.price); return n === quote ? n : { ...n, overnight: { ...n.overnight, fresh: true } }; }
    return quote;
  }
  function applyTrade(quote, tick, now = Date.now()) {
    if (quote && !quote.error && positive(tick?.p) && positive(tick?.t) && positive(now) && tick.t <= now && quote.status !== "awaiting-market-print" &&
        (quote.extSession === "pre" || (quote.regularSession != null && !inSession(tick.t, quote.regularSession)))) return extended(quote, tick);
    if (!quote || quote.error || !positive(tick?.p) || !positive(tick?.t) || !positive(now) || tick.t > now ||
        (Object.hasOwn(tick, "v") && !positive(tick.v)) ||
        (Object.hasOwn(tick, "volume") && !positive(tick.volume)) ||
        (positive(quote.marketTime) && tick.t < quote.marketTime)) return quote;
    const session = quote.regularSession;
    if (session != null && !inSession(tick.t, session)) return quote;
    if (quote.status === "awaiting-market-print" && !inSession(now, session)) return quote;
    return withTrade(quote, tick.p, tick.t);
  }

  // a slower answer never rolls a live extended-hours price back
  function mergeQuote(current, incoming) {
    const out = mergeMain(current, incoming);
    if (!current || !out || out === current || out.error || current.error) return out;
    let next = out;
    for (const key of ["preMarket", "postMarket", "overnight"]) if (current[key] && (key !== "overnight" || out.overnight) && positive(current[key].marketTime) && !(out[key] && out[key].marketTime >= current[key].marketTime) && out.regularSession && current.regularSession && out.regularSession.start === current.regularSession.start) next = { ...next, [key]: current[key] };
    if (current.extSession === "pre" && !out.extSession && current.streamed && out.regularSession && current.marketTime < out.regularSession.start && !(out.preMarket && out.preMarket.marketTime >= current.marketTime))
      next = { ...next, preMarket: { price: current.price, marketTime: current.marketTime, change: current.change, changePct: current.changePct } };
    return next;
  }
  function mergeMain(current, incoming) {
    if (current && current.extSession) return incoming && !incoming.error ? incoming : current;
    if (!incoming || incoming.error) return current || incoming;
    if (!current?.streamed || current.error || !positive(current.price) || !positive(current.marketTime) ||
        (positive(incoming.marketTime) && current.marketTime <= incoming.marketTime) ||
        (incoming.regularSession != null && !inSession(current.marketTime, incoming.regularSession))) return incoming;

    const highs = [current.dayHigh, incoming.dayHigh].filter(positive);
    const lows = [current.dayLow, incoming.dayLow].filter(positive);
    const spark = Array.isArray(incoming.spark) && incoming.spark.length ? incoming.spark : current.spark;
    return withTrade({ ...incoming, dayHigh: Math.max(...highs), dayLow: Math.min(...lows), spark },
      current.price, current.marketTime);
  }

  return { applyTrade, mergeQuote };
});
