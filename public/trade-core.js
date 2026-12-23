/* Market Desk · Trade (the full-screen My Trader page): pure helpers, tested in tests/trade-core.test.js.
 * Indicator math for the chart (SMA, EMA, VWAP, RSI), the timeframe → history request map, and number formats.
 * Indicators are computed from the candles the server returns; nothing is estimated where data is missing. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MDTrade = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // timeframe button → /api/history range + interval (enough bars for the 50-period average where possible)
  const TIMEFRAMES = Object.freeze({
    "1s": { range: "1d", interval: "1s", intraday: true, live: true, span: 1 },
    "10s": { range: "1d", interval: "10s", intraday: true, live: true }, // from /api/ticks10, not the history feed
    "1m": { range: "1d", interval: "1m", intraday: true },
    "5m": { range: "5d", interval: "5m", intraday: true },
    "15m": { range: "1mo", interval: "15m", intraday: true },
    "1H": { range: "3mo", interval: "60m", intraday: true },
    "1D": { range: "1y", interval: "1d", intraday: false },
    "1W": { range: "5y", interval: "1wk", intraday: false },
    "1Mo": { range: "max", interval: "1mo", intraday: false },
  });

  // simple moving average; null until n values exist
  function sma(values, n) {
    const out = new Array(values.length).fill(null); let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i]; if (i >= n) sum -= values[i - n];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }
  // exponential moving average seeded with the first n-value SMA
  function ema(values, n) {
    const out = new Array(values.length).fill(null); if (values.length < n) return out;
    const k = 2 / (n + 1); let e = values.slice(0, n).reduce((a, b) => a + b, 0) / n; out[n - 1] = e;
    for (let i = n; i < values.length; i++) { e = values[i] * k + e * (1 - k); out[i] = e; }
    return out;
  }
  // Wilder's RSI (default 14); null until enough changes exist
  function rsi(closes, n = 14) {
    const out = new Array(closes.length).fill(null); if (closes.length <= n) return out;
    let up = 0, dn = 0;
    for (let i = 1; i <= n; i++) { const d = closes[i] - closes[i - 1]; up += Math.max(0, d); dn += Math.max(0, -d); }
    up /= n; dn /= n; out[n] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
    for (let i = n + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      up = (up * (n - 1) + Math.max(0, d)) / n; dn = (dn * (n - 1) + Math.max(0, -d)) / n;
      out[i] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
    }
    return out;
  }
  // New York calendar day of a unix time (seconds), for the daily VWAP reset and fill markers.
  const nyDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
  const nyDay = (t) => {
    const parts = nyDate.formatToParts(new Date(t * 1000)).filter((p) => p.type !== "literal");
    return ["year", "month", "day"].map((type) => parts.find((p) => p.type === type).value).join("-");
  };
  const week = (t) => {
    const d = new Date(`${nyDay(t)}T00:00:00Z`);
    return d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  };

  // Put a recorded fill on its own candle. Wait for the data feed when that candle has not arrived.
  // The candle a unix time (seconds) falls in for this timeframe, or null while the feed has no such candle yet.
  function candleAt(candles, at, timeframe) {
    const span = { "10s": 10, "1m": 60, "5m": 300, "15m": 900, "1H": 3600 }[timeframe];
    if (span) return candles.findLast((c) => c.time <= at && at < c.time + span)?.time ?? null;
    const period = timeframe === "1Mo" ? (time) => new Date(time * 1000).toISOString().slice(0, 7) : timeframe === "1W" ? week : nyDay;
    const p = period(at);
    return candles.find((c) => period(c.time) === p)?.time ?? null;
  }
  // Pair one symbol's recorded fills into round trips, first in first out: BUY→SELL is a long, SHORT→COVER a short.
  // Each entry fill is one trip; partial exits average into it. P&L is the price move times shares, before costs.
  // Prices are US$ (P&L); chartPrice, when a fill has one, is the same fill in the chart's local currency (line levels).
  // An exit whose entry is older than the fills we have keeps entry null (drawn as an exit marker only).
  function tradeTrips(fills, symbol) {
    const lots = { long: [], short: [] }, trips = [], cp = (f) => (f.chartPrice > 0 ? f.chartPrice : f.price);
    const rows = (fills || []).filter((f) => f.sym === symbol && Number.isFinite(f.t) && f.price > 0 && f.shares > 0).sort((a, b) => a.t - b.t);
    for (const f of rows) {
      if (f.side === "BUY" || f.side === "SHORT") {
        const trip = { sym: symbol, dir: f.side === "BUY" ? "long" : "short", shares: f.shares, entryT: f.t, entryPx: f.price, entryChart: cp(f), left: f.shares, exitShares: 0, exitValue: 0, exitChart: 0, exitT: null };
        lots[trip.dir].push(trip); trips.push(trip); continue;
      }
      const dir = f.side === "SELL" ? "long" : f.side === "COVER" ? "short" : null; if (!dir) continue;
      let need = f.shares;
      while (need > 1e-9 && lots[dir].length) {
        const lot = lots[dir][0], take = Math.min(lot.left, need);
        lot.left -= take; lot.exitShares += take; lot.exitValue += take * f.price; lot.exitChart += take * cp(f); lot.exitT = f.t; need -= take;
        if (lot.left <= 1e-9) lots[dir].shift();
      }
      if (need > 1e-9) trips.push({ sym: symbol, dir, shares: need, entryT: null, entryPx: null, left: 0, exitShares: need, exitValue: need * f.price, exitChart: need * cp(f), exitT: f.t });
    }
    return trips.map((x) => {
      const exitPx = x.exitShares ? x.exitValue / x.exitShares : null, sign = x.dir === "short" ? -1 : 1;
      return { sym: x.sym, dir: x.dir, shares: x.shares, entryT: x.entryT, entryPx: x.entryPx, exitT: x.exitT, exitPx, open: x.left > 1e-9,
        entryChart: x.entryChart ?? null, exitChart: x.exitShares ? x.exitChart / x.exitShares : null,
        pnl: x.entryPx != null && exitPx != null ? sign * (exitPx - x.entryPx) * x.exitShares : null };
    });
  }
  // Open-trip P&L at a live price (before costs).
  const tripPnl = (trip, px) => trip.entryPx != null && px > 0 ? (trip.dir === "short" ? -1 : 1) * (px - trip.entryPx) * trip.shares : null;

  function paperFillMarkers(candles, fills, symbol, timeframe) {
    const span = { "10s": 10, "1m": 60, "5m": 300, "15m": 900, "1H": 3600 }[timeframe];
    const period = timeframe === "1W" ? week : nyDay;
    const buckets = span ? null : new Map(candles.map((c) => [period(c.time), c.time]));
    const markers = [];
    for (const fill of fills) {
      if (fill.sym !== symbol || !Number.isFinite(fill.t) || !["BUY", "SELL", "SHORT", "COVER"].includes(fill.side)) continue;
      const at = Math.floor(fill.t / 1000);
      const time = span ? candles.findLast((c) => c.time <= at && at < c.time + span)?.time : buckets.get(period(at));
      if (time == null) continue;
      const buy = fill.side === "BUY" || fill.side === "COVER";
      markers.push({ time, position: buy ? "belowBar" : "aboveBar", color: buy ? "#21c37a" : "#ff5c5c", shape: buy ? "arrowUp" : "arrowDown", text: fill.side });
    }
    return markers.sort((a, b) => a.time - b.time);
  }
  // session VWAP from candles {time, high, low, close, volume}; resets each New York day; null while no volume yet
  function vwap(candles) {
    const out = new Array(candles.length).fill(null); let day = null, pv = 0, vol = 0;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i], d = nyDay(c.time);
      if (d !== day) { day = d; pv = 0; vol = 0; }
      const v = c.volume > 0 ? c.volume : 0; pv += ((c.high + c.low + c.close) / 3) * v; vol += v;
      out[i] = vol > 0 ? pv / vol : null;
    }
    return out;
  }
  // pair a series with candle times for the chart, dropping the warm-up nulls
  const line = (candles, vals) => candles.map((c, i) => (vals[i] == null ? null : { time: c.time, value: vals[i] })).filter(Boolean);

  // formats used across the page
  const num = (n, d = 2) => (Number.isFinite(n) ? n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
  const usd = (n, d = 2) => (Number.isFinite(n) ? (n < 0 ? "−$" : "$") + num(Math.abs(n), d) : "—");
  const pct = (n, d = 2) => (Number.isFinite(n) ? (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(d) + "%" : "—");
  function vol(n) {
    if (!Number.isFinite(n)) return "—";
    const a = Math.abs(n);
    return a >= 1e9 ? (n / 1e9).toFixed(2) + "B" : a >= 1e6 ? (n / 1e6).toFixed(2) + "M" : a >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(Math.round(n));
  }
  // a ticker the order box and command line accept (letters, digits, . - ^ =, up to 12)
  const cleanSym = (s) => { const t = String(s || "").trim().toUpperCase().replace(/\s+.*$/, ""); return /^[A-Z0-9.\-^=]{1,12}$/.test(t) ? t : null; };

  // estimate for the order box: cost incl. modeled costs, using the last price (the server fills at a fresh quote)
  function estimate({ side, mode, qty, price, cost, held }) {
    if (!(price > 0)) return { ok: false, why: "No live price for this symbol yet" };
    if (mode === "all") return held > 0 ? { ok: true, shares: held, value: held * price, fees: held * price * cost } : { ok: false, why: "You don't hold this position" };
    const q = +qty; if (!(q > 0)) return { ok: false, why: mode === "amount" ? "Enter a dollar amount" : "Enter a number of shares" };
    const shares = mode === "amount" ? q / price : q, value = shares * price;
    return { ok: true, shares, value, fees: value * cost, side };
  }

  // ---- risk
  // Shares to trade so that being stopped out loses about riskPct of the account, costs on both sides included. Never more
  // than free cash buys; capped = true says the cash limit, not the risk, set the size.
  function riskSize({ equity, riskPct, entry, stop, dir = "long", cost = 0, mult = 1, buyingPower = Infinity, whole = false }) {
    const pct = +riskPct, st = +stop; if (!(entry > 0)) return { ok: false, why: "No live price for this symbol yet" };
    if (!(pct > 0 && pct <= 100)) return { ok: false, why: "Enter the percent of your account to risk, like 1" };
    if (!(st > 0)) return { ok: false, why: "Set a stop loss price: the size comes from the distance to it" };
    if (dir === "long" ? st >= entry : st <= entry) return { ok: false, why: `For a ${dir === "long" ? "buy, the stop goes below" : "short, the stop goes above"} the price` };
    if (!(equity > 0)) return { ok: false, why: "Account value unavailable" };
    const per = (Math.abs(entry - st) + (entry + st) * cost) * mult, want = equity * pct / 100 / per, room = Math.max(0, buyingPower) / (entry * (1 + cost) * mult);
    const cut = (x) => (whole ? Math.floor(x + 1e-9) : Math.floor(x * 1e4) / 1e4), shares = cut(Math.min(want, room));
    if (!(shares > 0)) return { ok: false, why: room < want ? "Not enough buying power" : "That risk is too small for one contract at this stop" };
    return { ok: true, shares, risk: +(shares * per).toFixed(2), capped: room < want };
  }
  // Open positions without a stop loss, and what share of the account they are
  function unprotected(positions, equity) {
    const list = (positions || []).filter((p) => p.stop == null), value = list.reduce((a, p) => a + Math.abs(p.value || 0), 0);
    return { list, count: list.length, value, weight: equity > 0 ? value / equity : null };
  }
  // Correlation of daily returns on the days both have; null under 30 shared days
  function correlation(a, b) {
    const by = new Map((b || []).map((x) => [nyDay(x.time), x.close])), rows = (a || []).map((x) => [x.close, by.get(nyDay(x.time))]).filter((x) => x[0] > 0 && x[1] > 0), ra = [], rb = [];
    for (let i = 1; i < rows.length; i++) { ra.push(rows[i][0] / rows[i - 1][0] - 1); rb.push(rows[i][1] / rows[i - 1][1] - 1); }
    if (ra.length < 30) return null;
    const m = (x) => x.reduce((p, q) => p + q, 0) / x.length, ma = m(ra), mb = m(rb); let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i < ra.length; i++) { ab += (ra[i] - ma) * (rb[i] - mb); aa += (ra[i] - ma) ** 2; bb += (rb[i] - mb) ** 2; }
    return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : null;
  }
  // What to know before opening a position. Facts only; unknown inputs are named, not guessed.
  // earnings: { date, hour } or null (none in 30 days) or undefined (couldn't check); overlap: [{ sym, corr }]
  function preTrade({ sym, dir, orderValue, held = 0, equity, stop, earnings, overlap, today }) {
    const out = [], w = equity > 0 ? (held + orderValue) / equity : null;
    if (w != null && w > 0.2) out.push({ level: w > 0.35 ? "high" : "med", text: `${sym} would be ${Math.round(w * 100)}% of your account.` });
    if (!(stop > 0)) out.push({ level: "med", text: "No stop loss on this order." });
    if (earnings && earnings.date) { const d = Math.round((Date.parse(earnings.date) - Date.parse(today)) / 864e5); if (d >= 0 && d <= 10) out.push({ level: d <= 2 ? "high" : "med", text: `${sym} reports earnings ${d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`}${earnings.hour === "bmo" ? ", before the open" : earnings.hour === "amc" ? ", after the close" : ""}. A stop can't protect you from an overnight gap.` }); }
    else if (earnings === undefined) out.push({ level: "info", text: "Couldn't check the earnings date." });
    const near = (overlap || []).filter((x) => x.corr >= 0.7).sort((a, b) => b.corr - a.corr);
    if (near.length) out.push({ level: "med", text: `Moves closely with ${near.slice(0, 3).map((x) => `${x.sym} (${x.corr.toFixed(2)})`).join(", ")}, which you ${dir === "short" ? "have open" : "already hold"}: over the last 6 months of daily moves, 1 is identical.` });
    return out;
  }

  // Markets panel: instrument lists by category (Yahoo symbols, the same ones the paper account trades). Search reaches
  // everything else the data provider lists, worldwide. Indexes are view-only (the account trades their futures or ETFs).
  const CATALOG = Object.freeze({
    // the account is in US dollars, so it trades currencies quoted in dollars (holding EUR, JPY, … against USD)
    "Forex Majors": ["EURUSD=X", "GBPUSD=X", "JPYUSD=X", "CHFUSD=X", "AUDUSD=X", "CADUSD=X", "NZDUSD=X"],
    "Forex vs USD": ["MXNUSD=X", "ZARUSD=X", "TRYUSD=X", "SGDUSD=X", "HKDUSD=X", "SEKUSD=X", "NOKUSD=X", "DKKUSD=X", "INRUSD=X", "CNYUSD=X", "PLNUSD=X", "BRLUSD=X", "KRWUSD=X"],
    "Forex Crosses (view)": ["USDJPY=X", "USDCHF=X", "USDCAD=X", "EURGBP=X", "EURJPY=X", "GBPJPY=X", "EURCHF=X", "AUDJPY=X", "EURAUD=X", "GBPCHF=X", "AUDNZD=X"],
    "Index Futures": ["ES=F", "NQ=F", "YM=F", "RTY=F", "MES=F", "MNQ=F"],
    "World Indexes (view)": ["^GSPC", "^IXIC", "^DJI", "^RUT", "^FTSE", "^GDAXI", "^FCHI", "^STOXX50E", "^N225", "^HSI", "^AXJO", "^GSPTSE", "^BVSP", "^KS11", "^NSEI", "^VIX"],
    "Commodities": ["CL=F", "BZ=F", "NG=F", "RB=F", "GC=F", "SI=F", "HG=F", "PL=F", "PA=F", "ZC=F", "ZW=F", "ZS=F", "KC=F", "SB=F", "CC=F"],
    "Crypto": ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "BNB-USD", "ADA-USD", "DOGE-USD", "AVAX-USD", "LINK-USD", "DOT-USD", "LTC-USD", "BCH-USD"],
    "US Stocks": ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "AVGO", "BRK-B", "JPM", "V", "LLY", "XOM", "UNH", "MA", "COST", "NFLX", "AMD"],
    "US ETFs": ["SPY", "QQQ", "IWM", "DIA", "VTI", "TLT", "IEF", "GLD", "SLV", "USO", "XLK", "XLF", "XLE", "SMH", "ARKK", "HYG"],
    "Country ETFs": ["EWU", "EWG", "EWQ", "EWJ", "EWH", "FXI", "MCHI", "INDA", "EWZ", "EWC", "EWA", "EWY", "EWT", "EWW", "EZA", "VGK", "EEM"],
    "UK (London)": ["SHEL.L", "AZN.L", "HSBA.L", "ULVR.L", "BP.L", "GSK.L", "RIO.L", "VOD.L", "BARC.L", "LLOY.L", "BATS.L", "DGE.L"],
    "Europe": ["ASML.AS", "SAP.DE", "SIE.DE", "ALV.DE", "MBG.DE", "MC.PA", "OR.PA", "TTE.PA", "AIR.PA", "NESN.SW", "NOVN.SW", "ROG.SW", "NOVO-B.CO", "ITX.MC", "ENEL.MI"],
    "Japan": ["7203.T", "6758.T", "9984.T", "8306.T", "6861.T", "9432.T", "7974.T", "8035.T"],
    "Hong Kong & China": ["0700.HK", "9988.HK", "1299.HK", "0005.HK", "3690.HK", "1810.HK", "0941.HK", "2318.HK"],
    "Canada": ["RY.TO", "TD.TO", "SHOP.TO", "ENB.TO", "CNQ.TO", "BN.TO", "CP.TO"],
    "Australia": ["BHP.AX", "CBA.AX", "CSL.AX", "NAB.AX", "WBC.AX", "FMG.AX"],
    "India": ["RELIANCE.NS", "TCS.NS", "HDFCBANK.NS", "INFY.NS", "ICICIBANK.NS"],
    "Korea & Taiwan": ["005930.KS", "000660.KS", "2330.TW", "2317.TW"],
  });
  // a quote's price in US dollars (pence and other minor units first become their major currency); null without a rate
  const MINOR = { GBp: ["GBP", 100], GBX: ["GBP", 100], ZAc: ["ZAR", 100], ZAC: ["ZAR", 100], ILA: ["ILS", 100] };
  const majorOf = (cur) => (!cur || cur === "USD" ? null : MINOR[cur] ? { ccy: MINOR[cur][0], div: MINOR[cur][1] } : { ccy: String(cur).toUpperCase(), div: 1 });
  function usdPrice(price, currency, usdPerMajor) {
    if (!(price > 0)) return null; const m = majorOf(currency); if (!m) return price;
    return usdPerMajor > 0 ? (price * usdPerMajor) / m.div : null;
  }
  // Convert a foreign-currency chart to US$ bar by bar with the exchange rate of that moment (never today's rate for
  // old bars). fx = candles of USD{CCY}=X (local units per US$), div = minor-unit divisor (GBp → 100). null when no rate.
  function usdCandles(candles, fx, div = 1) {
    const rates = (fx || []).filter((x) => x.close > 0).sort((a, b) => a.time - b.time);
    if (!rates.length || !(div > 0)) return null;
    let j = 0;
    return candles.map((c) => {
      while (j + 1 < rates.length && rates[j + 1].time <= c.time) j++;
      const k = 1 / (rates[j].close * div);
      return { ...c, open: c.open * k, high: c.high * k, low: c.low * k, close: c.close * k };
    });
  }
  // the paper account's own fill prices right now: last ± modeled cost per side (the data feed has no bid/ask)
  function fillPrices(last, cost) {
    if (!(last > 0) || !(cost >= 0)) return null;
    const buy = last * (1 + cost), sell = last * (1 - cost);
    return { buy, sell, spread: buy - sell, spreadBps: cost * 2 * 1e4 };
  }
  // P&L if a position closes at a level (stop or target), before closing costs; pct is of the position's cost basis
  function levelPnl({ dir, entry, shares, mult = 1, level }) {
    if (!(entry > 0) || !(shares > 0) || !(level > 0)) return null;
    const sign = dir === "short" ? -1 : 1, usd = sign * (level - entry) * shares * mult;
    return { usd, pct: (usd / (entry * shares * mult)) * 100 };
  }

  // Re-value the account at live prices between server refreshes. prices: { SYM: US$ price }. Positions without one keep
  // the server's figure.
  function markLive(acct, prices) {
    if (!acct || !Array.isArray(acct.positions)) return acct; let delta = 0, hit = false;
    const positions = acct.positions.map((p) => { const px = prices[p.sym]; if (!(px > 0) || !p.priced || px === p.price) return p; hit = true;
      const m = p.mult || 1, pnl = +((p.dir === "short" ? p.cost - px : px - p.cost) * p.shares * m).toFixed(2); delta += pnl - (p.pnl || 0);
      return { ...p, price: px, pnl, value: +(p.shares * m * px).toFixed(2) }; });
    return hit ? { ...acct, positions, value: +(acct.value + delta).toFixed(2) } : acct;
  }
  // Trade Desk opens on a holding: the last chart if it's one you hold, otherwise your largest position
  // The newest real trade: the overnight one if fresh, else whichever of the regular, pre-market and after-hours prints is latest.
  function newestPrice(q) {
    if (!q) return undefined; if (q.overnight && q.overnight.fresh && q.overnight.price > 0) return q.overnight.price;
    let p = q.price, t = q.marketTime || 0; for (const x of [q.preMarket, q.postMarket]) if (x && x.price > 0 && x.marketTime > t && q.marketTime > 0) { p = x.price; t = x.marketTime; } return p;
  }
  function startSymbol(saved, positions) {
    const p = [...(positions || [])].sort((a, b) => Math.abs(b.value || 0) - Math.abs(a.value || 0));
    return !p.length || p.some((x) => x.sym === saved) ? saved : p[0].sym;
  }
  return { markLive, newestPrice, startSymbol, riskSize, unprotected, correlation, preTrade, CATALOG, majorOf, usdPrice, fillPrices, levelPnl, TIMEFRAMES, sma, ema, rsi, vwap, nyDay, line, num, usd, pct, vol, cleanSym, estimate, paperFillMarkers, candleAt, tradeTrips, tripPnl, usdCandles };
});
