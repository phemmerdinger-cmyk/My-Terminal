/* Bot HQ rulebook: every rule the bots actually follow, in plain words plus the line of code that decides it
 * (shortened from the real modules named in `src`). Pictures are illustrations, not market data.
 * Since 2026-12-02 each bot runs exactly one published strategy; the Strategy Lab side experiments are retired. */
(function (root) {
  "use strict";
  root.MDHQRules = Object.freeze([
    { id: "pullback", tags: ["Swing bot", "Price action"], title: "Swing: RSI(2) pullback", src: "server.js · apDecide",
      plain: "Larry Connors' rule (short-term reversal, Jegadeesh 1990 / Lehmann 1990). A large cap above its 200-day average drops sharply for two days (2-day RSI under 10). Buy at the next open, deepest pullback first, 10 equal slots; sell when it closes back above its 5-day average, after 7 trading days, or on an 8% stop.",
      code: "buy  = close > sma(200) && rsi(2) < 10\nsell = close > sma(5) || 7 sessions || down 8%", pic: "pullback" },
    { id: "orb", tags: ["Day trader", "Intraday"], title: "Day: 5-minute opening range breakout", src: "orb-core.js",
      plain: "Zarattini, Barbon & Aziz (2023–24), after Crabel (1990). On SPY, QQQ, IWM and DIA, watch the first 5 minutes. If that candle closed up, go long at the next minute; if down, go short. Stop at the other side of the range, target 10× the risk, otherwise out one minute before the close. One trade per ETF per day.",
      code: "dir    = close(9:34) > open(9:30) ? long : short\nstop   = long ? rangeLow : rangeHigh\nexit   = stop || 10R || 15:59", pic: "stops" },
    { id: "tsmom", tags: ["Quant trader", "Momentum"], title: "Quant: time-series momentum", src: "quant-trader.js",
      plain: "Trend following (Moskowitz, Ooi & Pedersen 2012; Hurst, Ooi & Pedersen 2017; Faber 2007). Each of 8 asset-class ETFs (US, developed and emerging stocks, real estate, 7–10y and 20y+ Treasuries, gold, commodities) is held only while its 12-month return beats T-bills. Sized by inverse volatility (≤ 25% each), scaled to a 10% volatility target; the rest sits in T-bills.",
      code: "hold_i  = ret12m(i) - ret12m(BIL) > 0\nw_i     = hold_i * cap25(1/vol60(i))\nw      *= min(1, 10% / vol(book));  BIL = 1 - sum(w)", pic: "rotation" },
    { id: "stops", tags: ["Risk", "Swing bot"], title: "Swing stop-loss", src: "server.js · apStops",
      plain: "Every swing holding has a fixed 8% stop-loss from its buy price, checked every minute. There is no trailing stop.",
      code: "sell if price <= cost * 0.92", pic: "stops" },
    { id: "coach", tags: ["Coach", "All bots"], title: "Coach: VP of Finance", src: "coach-actions-core.js",
      plain: "Every 2 hours the Coach reviews each bot's trades, risk and charts and fixes what it finds: pauses a losing setup for 5 days, halves size during a losing run, benches a stock that keeps losing for 14 days, caps swing losses, trims a stock over 20% of the book. Each fix ends on its own. It won't override the Quant's allocation or a defensive bond fund, and says why.",
      code: "setup losing      -> pause 5 days (re-pause only on new losses)\nlosses in a row>=3 -> half size until a win\nstock lost >=3x    -> no trades 14 days\nswing: loss > avg win -> close · weight > 20% -> trim", pic: "check" },
    { id: "tough", tags: ["Toughness test"], title: "Toughness test", src: "robustness-core.js",
      plain: "Replay the rules on past prices: must make money after costs, in the later 40%, with settings ±20%, with double costs, and in 1,000 bad-luck reshuffles. Shown for information; the main bots keep trading.",
      code: "pass = profit && later > 0 && settings±20% > 0\n    && 2xCosts > 0 && p05 > -15% && dd95 < 30%", pic: "fan" },
  ]);
})(typeof self !== "undefined" ? self : this);
