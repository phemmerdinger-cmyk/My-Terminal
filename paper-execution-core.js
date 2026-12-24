// Quote-based paper fills. A trade print is a reference, so the model adds
// an adverse half-spread and slippage assumption where bid/ask is unavailable.
const MAX_QUOTE_AGE = 3 * 60_000;

function usableQuote(quote, now, after = 0, maxAge = MAX_QUOTE_AGE) {
  return !!quote && !quote.error && Number.isFinite(quote.price) && quote.price > 0 &&
    Number.isFinite(quote.marketTime) && quote.marketTime > after && quote.marketTime <= now &&
    now - quote.marketTime <= maxAge;
}

function paperFill(side, price, costRate) {
  return price * (1 + (side === "BUY" ? costRate : -costRate));
}

function completedCloses(candles, session, sessionOf) {
  return candles.filter((bar) => Number.isFinite(bar.time) &&
    Number.isFinite(bar.close) && bar.close > 0 && sessionOf(bar.time) < session)
    .map((bar) => bar.close);
}

// A daily close the feed hasn't published yet is a data gap, not a bot error. Remember it per symbol and session:
// report it once (true from miss() the first time), and don't refetch for retryMs (the history cache holds 10 min anyway).
function createCloseGaps(retryMs = 10 * 60_000, now = () => Date.now()) {
  const gaps = new Map(), key = (sym, want) => sym + "|" + want;
  return {
    waiting: (sym, want) => { const at = gaps.get(key(sym, want)); return at != null && now() - at < retryMs; },
    miss: (sym, want) => { const k = key(sym, want), first = !gaps.has(k); gaps.set(k, now()); if (gaps.size > 500) gaps.delete(gaps.keys().next().value); return first; },
    found: (sym, want) => { gaps.delete(key(sym, want)); },
  };
}

module.exports = { MAX_QUOTE_AGE, usableQuote, paperFill, completedCloses, createCloseGaps };
