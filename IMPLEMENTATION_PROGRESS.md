# Market Desk 2.0 — implementation progress

Branch: `feat/desk-2.0-phase1` · Spec: the "Market Desk 2.0" directive (13 phases). Naming: the owner rejected "Mission Control" — the landing page is **Home**. Avoid grandiose names for new modules; prefer plain ones.

## Done
### FK button: paste the FRED key on the site (2026-12-24)
- FRED (#88): every FRED request goes through `fredText` (server.js), so `FRED_API_KEY` now covers the Treasury-yield quotes, the Fed funds rate and the Strategy Lab's T-bill rate too, not only the macro charts. Tested in `market-data-core.js`.
- FK button (Data Health, owner only): paste the FRED key on the site instead of re-running the Oracle script. `POST /api/fred-key` checks it with FRED, stores it encrypted in `site-settings-v1` and never returns it; it takes effect at once and replaces `FRED_API_KEY`. Changing the site password means pasting it again. Tests: `tests/fred-key.test.js`.

### Real account terms, taxes and the 1.5× comparison (2026-12-23, owner request)
- **Rules** in `real-terms-core.js`; `ftp-get.js` reads Interactive Brokers' public short list (hourly). Short fees and shares to borrow are real; without the list (36 h) the modeled fee in `cost-core.js` returns.
- **Bid and ask** (`bidAsk`, `halfOf`): the owner's Robinhood connection in any session, else Yahoo in regular hours. `halfSpread` rejects empty, crossed or absurd quotes. `costFor` is the one place a bot's fill rate is decided: real half-spread + 1 bp + price impact, or the flat rate / estimate, whichever is higher.
- **Splits** (`termsTick`, `splitBook`): Nasdaq's calendar ahead of time, Yahoo's event as confirmation (its exact ratio corrects a rounded one). A book changes when the price on screen does, before orders, stops or rebalancing look at it. Every price source used by a bot must call `seePx`.
- **Cash interest** (`payInterest`, once a day in `divTick`): Interactive Brokers' published terms with the Fed funds rate from FRED. Nothing on the first $10,000; short proceeds excluded.
- **Large orders** in My Trader fill at most a tenth of a real minute's volume a minute and stay one trade in the log (`order`, `parts`). A stop that has started keeps selling (`position.exit`).
- **After taxes and 1.5×** (`/api/after-tax`, `public/after-tax.js`, bots page, owner only): federal bracket chosen by the owner plus Massachusetts, FIFO holding periods, wash sales; leverage repeats each account's daily returns at 1.5× less Fed funds + 1.5% on the borrowed half. The bots themselves never borrow.
- Not modeled: queue position at the bid or ask, exchange fees on sales, the $3,000 loss deduction, and qualified-dividend rates (dividends are taxed as ordinary income).

### Realism: dividends, costs, shorts, past-day practice (2026-12-22, owner request)
- **Dividends** (`dividend-core.js`, `divTick` in server.js, every 10 minutes): every paper account is credited on the ex-dividend day for shares held the evening before (from its own trade log); shorts pay. Booked once per symbol and day, back to the account's start; if a trade log no longer reaches that far, nothing is booked. The S&P 500 side uses `benchOf`: older levels are lowered by SPY's dividend yield, stored levels stay raw (`spx0Raw`, point `raw`). Any new S&P comparison must go through `benchOf`.
- **Costs** (`public/cost-core.js`): half-spread from median daily dollar volume, wider before/after hours and overnight, plus price impact by order size. My Trader pays exactly this; bots pay it or their flat rate, whichever is higher. It is a model: free feeds have no bid and ask. The index-fund orders of the Day and Quant traders keep the flat rate.
- **My Trader:** a market order fills on the first trade after it was placed unless the price is under 5 s old; orders over 2% of a normal day's volume and shorts of barely traded stocks are refused; borrow fee 0.5-30% a year by liquidity.
- **Practice a Past Day** (`public/replay.js`, `replay-core.js`, `/api/replay-day`; command PAST): real 1-minute bars (5-minute beyond four weeks), next-bar-open fills, stop counts first when a bar touches both. Results in MDDesk `learning.replays`, apart from My Trader.

### Screener, trade plan, portfolio tools, commands, workspace, calendar, option depth (2026-12-22, owner request)
- **Pages** (`public/desk-pages.js`, owner only): Stock Screener (`screen-core.js`, `/api/screener`), Trade Plan (levels, size, earnings, overlap; opens the Trade Desk ticket filled in through `/trade?sym=&side=&stop=&target=&risk=`), Calendar (`/api/market-calendar`: earnings, ex-dividend days, economic releases, Fed decisions, holidays), Workspace (four panels following one ticker).
- **Commands** (`commands-core.js`): "AAPL FA", "NVDA OPT", "EQS", "HELP" in the search box. A bare word that is also a ticker opens the ticker first.
- **My Portfolio** (`pf-tools-core.js`, `pf-tools.js`): share of risk against share of money, target weights with preview trades and a Massachusetts tax estimate, return split into market, sector, picks and dividends (`/api/dividends`; hypothetical, today's holdings).
- **Options** (`options-depth-core.js`, `/api/options-depth`): expected move and implied against actual volatility. One reading a day is stored in `iv-history-v1` (3:30-3:55 PM ET, holdings, watchlist and symbols looked up); a rank appears after 20 days.
- **Filings** (`/api/filing-change`): newest quarter against the same quarter a year earlier. Needs the SEC contact email; tested on sample data only, not yet on a live filing.
- Practice tickets now price from the newest real trade (`MDTrade.newestPrice`), not the 4 PM close, after hours.

### Phone alerts and earned bot size (2026-12-22)
- **Phone alerts:** `/api/push` (owner only), `push-core.js` (Web Push encryption and signing with node:crypto, checked against the RFC 8291 example), `alerts-core.js` (rules), `public/phone-alerts.js` (panel behind 🔔 Alerts). The server checks every 5 s: price alerts, paper stops/targets/waiting orders, 5% moves, clear company news, earnings the day before. Free. Only browsers' own push services are accepted as addresses. iPhone needs the site on the Home Screen. Real delivery has to be confirmed on the owner's device.
- **Bot size** (`bot-size-core.js`): day, swing and news bots start at half size; 75% after 20 closed trades and full after 40 if ahead of the S&P 500 (held at the bot's own size) and profitable after costs; a quarter while behind. Portfolio bots and the monthly quant desk are not scaled.

### Trade Desk rebuilt for practice (2026-12-22, owner request)
- **Levels** (`public/levels-core.js`): shaded support and resistance zones from today's minutes, five days and six months, with how often the price turned there, plus yesterday's and today's high/low/close. A turn counts only if the price then left by two typical bars. Volume by price is optional. Crypto shows real waiting orders from Coinbase (`GET /api/depth`); no free source has that for stocks and the site says so.
- **Speed:** one-second candles, drawn trade by trade from `event: tape` on `/api/stream` (every 100 ms, owner's open symbol only), a live trade list and a last-minute buying share. For stocks that share is inferred from price direction.
- **Lines on the chart** (`public/trade-overlay.js`): entry, stop, target and waiting orders with dollars; drag to move, off-screen ones wait at the edge. The wheel zooms at the pointer; + − 0 keys and buttons.
- **Ticket:** dollars by default, stop and target filled in from the levels until edited, limit and breakout orders, win/loss after costs, optional one-click. Stop and target are attached on the server with the fill, also for waiting orders.
- Stops, targets and waiting orders are checked on live prices twice a second (was once a minute) with the page closed. "My progress" tab shows average win and loss and what to fix.

### Audit fixes: false prices, loading totals, SEC contact, shock betas (2026-12-22, owner request)
- **False after-hours prints** (`bad-print-core.js`): Yahoo mixes late-reported trades into extended-hours bars and its stream (SPY $690.85 while trading at $729). Bars must agree with their neighbours, live trades with the last accepted one (three agreeing trades confirm a real jump), before any chart, quote or bot sees them. Regular-session bars are untouched. Nothing is invented: a bar keeps only its own believable prices.
- **My Portfolio** shows a dash while prices load; gains compare only holdings that have a price.
- **SEC EDGAR** refuses requests without a contact email. Data Health → "Set contact email" (`POST /api/sec-contact`, owner only) stores one on the server; it is sent only to sec.gov and never returned.
- **Shock Simulator** uses each holding's one-year beta to SPY and proper fund sectors.
- `marketStatus` has a NIGHT code (9 PM–4 AM ET). Old "opening bell" and swing-rule wording replaced. Pages open at their top.

### 23-hour trading for the whole site, real screens in Bot HQ (2026-12-22, owner request)
- **One trading day** runs 9 PM to 8 PM ET: overnight, pre-market, regular, after-hours. 8–9 PM is the pause: no new orders, bots review. (The daily pause used to be 9:00–9:30 AM.) Calendar and price rules: `phaseAt`, `sessionQuote`, `withinLimit`, `asDaySession` in `desk-traders-hours.js`.
- **Swing** decides once per session on finished daily closes. **Day** trades each session's own opening range. **Quant** plans at 4:25 PM and fills at the next session. Outside 9:30–4 a fill needs a real trade after the decision, within 1% of the signal's close for swing and quant, and pays 8 bps (overnight) or 3 bps (pre/after) extra per side. None of this was tested on past extended-hours prices.
- Overnight prices exist only while the owner's Robinhood login is connected; without it nothing trades overnight.
- Published strategy results still describe regular hours only. The S&P 500 map and index levels are still regular-session figures.
- **Bot HQ:** `GET /api/hq/screens` (owner only, `hq-screens-core.js`) feeds each desk: the chart it is judging with its levels, its latest table and its log. Walls show the session, every bot's result, recorded actions, waiting orders, risk limits and headlines read. Point at a desk or wall to enlarge it; empty means nothing is recorded.
- **Blank closes:** Yahoo left the 12/22 daily close empty for hours on every stock checked. `fillLastClose` uses that day's official last price from the same response. The swing bot now skips a stock whose latest close is missing instead of using the day before's.

### News trader, portfolio bots, bot map, charts on every market (2026-12-22, owner request)
- **Four new paper bots** (`auto-bots-core.js` rules, `auto-bots-runner.js` books and schedule, one stored document `auto-bots-v1`). News Trader: 10% per trade, up to 8, −2%/+3%/two hours, flat before 8 PM. Aggressive, Average and Safety hold 80/20, 50/50 and 20/80 stocks to T-bills (BIL/IEF) and rebalance at 2 points of drift. The rules are our own, not published and not backtested. No broker order call exists.
- Portfolio bots never touch the owner's portfolios. "Copy into bot" (`POST /api/auto-bots/link`) copies holdings at live prices and restarts that bot's record.
- **Headlines** (`web/live-headlines.js`): Seeking Alpha, PR Newswire, GlobeNewswire, CNBC and Yahoo (25 symbols a request, whole S&P 500 about every 2.5 minutes). Free feeds publish later than paid wires. Word rules, no AI. Opinion, questions, recaps and law-firm adverts are ignored. Clearly bad news on a holding makes the portfolio bots sell it for 24 hours.
- **Scan:** all S&P 500 stocks after each close, again every 30 minutes in regular hours. 8:05–9 PM: review of the day; a kind of news that lost money over 20+ trades is paused for 14 days. All-Time-High Breakout now scans 100 large caps instead of 22.
- **10s chart:** works on foreign shares (bars at the time of the trade, labelled with the 15–20 minute exchange delay). With fewer than 6 ten-second bars it shows real 1-minute candles and says so.
- **Bot HQ:** desks no longer overlap; Bot map shows what feeds each bot, recorded events and a correlation table (real daily returns after 10 shared days, before that an estimate from current holdings, in italics).

### Live prices (2026-12-22, owner's request)
- `yahoo-stream-core.js` decodes Yahoo's free live stream (stocks, ETFs, indexes, futures, currencies, crypto; pre-market and after-hours too). Format confirmed on real messages, which are the test fixtures. It joins Finnhub and Coinbase in the shared live-price map; the newest trade wins. Unofficial feed: it can change without notice, and the 15-second quotes remain underneath.
- Trade Desk: prices, newest candle, position P&L and the 10s chart update about once a second. The chart shows how long ago the last trade was. Main site: the same stream, now with indexes, sectors and extended hours. Bot HQ and desk cards: every 10 seconds.
- Every symbol the owner opens on Trade Desk keeps recording ten-second bars (up to 40 symbols, 12 hours of bars, 24 hours after last viewed) and overnight Robinhood prints. Charts include extended hours by default.
- After-hours trades move the pre-market/after-hours line, never the regular close. Bots still decide on finished minutes.
- Robinhood (owner's login): every 5 seconds around the clock while the owner has a page open, overnight always. Pushed only to the owner's screens. Failing logins back off instead of retrying constantly.

### Stale S&P close and quiet stock stream (2026-12-22)
- Yahoo served the previous session's ^GSPC close as the current price after hours, so every "vs the S&P" figure dropped today's move. `staleMeta` (market-data-core.js) uses today's own bars when they are newer than the quote.
- `/api/ticks10` reports what the Finnhub socket is doing. After hours on 2026-12-22 it was connected but sent no stock trades; pre-market trades had arrived at 7:19 AM that day.

### Ten-second candles, Trade Desk risk tools, Bot HQ scoreboard (2026-12-22, owner's request)
- **10s chart:** `public/tick-bars-core.js` builds bars only from real trades on the existing Finnhub (US stocks/ETFs) and Coinbase (crypto) streams. `/api/ticks10` is owner-only. SPY, QQQ and My Trader holdings record all day; other symbols from when their 10s chart opens, for 2 hours after. Memory only (up to 6 hours, lost on restart, no backfill). At most 12 symbols of Finnhub's free 30.
- **Resistance & support** (Indicators): confirmed swing highs/lows grouped into levels, up to two each way. The 10s chart also reads today's 1-minute bars.
- **Trade Desk:** opens on a holding; warns about positions without a stop; "Risk %" sizes from the stop; Review lists size, stop, earnings within 10 days and 6-month correlation with holdings; a one-line reason goes to the Decision Journal with the real fill. The RH button also shows when the login is expired or failing. An order that queues still needs its stop set after it fills, and the page says so.
- **Bot HQ:** opens on a scoreboard of all 12 bots with a Needs attention list (`board`, `attention` in `hq-core.js`). The globe is one click away. Desk traders appear in Strategies, Costs and the trade counts.
- Fixed: the "Signals" output was never fed, so it always read 0. It now counts signals whose newest evidence is from today. Overlapping boxes on the globe and overview.

### Desk traders work the 23-hour market (2026-12-22, owner's request)
- `desk-traders-hours.js`: trading date from 9 PM the evening before to 8 PM (sessions: overnight, pre-market, regular, after-hours; weekends, holidays, 1 PM closes). Tests: `tests/desk-traders-hours.test.js`.
- Regular-session rules are unchanged. Accounts, history and queued orders carry over. Orders queued by the old version still fill at 9:30.
- Swing and quant traders still decide on the regular close; orders now fill at the first fresh real price in any session within 1% of that close, otherwise at the 9:30 opening print.
- Day traders trade each session separately and end it flat. VWAP Trend uses a plain average price outside regular hours (no free volume there). Noise Band sits out overnight (no history). Entries have a 0.3% limit.
- Prices: Yahoo minutes 4 AM–8 PM; 9 PM–4 AM only Robinhood overnight prints from the owner's connection. Not connected → they wait and say so. No price is estimated.
- Extra modeled cost per side: overnight 8 bps, pre-market and after-hours 3 bps. These, the limits and all extended-hours rules are our assumptions, not part of the published studies, and are not backtested.
- Replayed on 2026-12-22's real minute prices (4 AM–7 PM) before release. Fixed from that: SPY stopped printing at 9:14, so getting flat now goes by the clock from 15 minutes before each extra session ends; Last Half-Hour enters earlier there and ignores moves under 0.1%.
- Overnight trading needs a Robinhood price read in the last 10 minutes. A saved login isn't enough: the owner's token showed as expired since Dec 10 while the page said Connected.

### Desk fixes and finance tools (2026-12-21)
Bot engines, rules, accounts and bot pages were left alone (another session was adding bots).
- **My day** on Overview (`my-day-core.js`), **Decision Journal** under Portfolio (`journal-core.js`, MDDesk `journal`), **economic calendar** on Macro (`econ-calendar-core.js`, `/api/econ-calendar`, owner-only). UI for all three: `public/desk-extras.js`. Forecasts come from the Forex Factory weekly feed, which has no actuals; actuals are BLS/FRED figures captured once after release.
- Menu: related pages share one entry and a tab row (`nav-core.js`). Page addresses are unchanged. World clocks other than New York show only on Global Markets.
- Macro: core PCE, payrolls, high-yield and investment-grade spreads. `FRED_API_KEY` (free) uses FRED's API; GDP, core PCE and spreads need it.
- Research memory over 200 KB is stored gzipped (`web/store.js`); it had outgrown the 900 KB save limit.
- A new browser picks up the sync code after sign-in (MDDesk `prefs.syncCode`), only when it has no holdings and sync wasn't turned off there.
- Security: no built-in password check value; `SITE_PASSWORD` is required. The saved Robinhood login is encrypted (`secret-box-core.js`).
- `deploy/oracle-cloud.sh`: a version goes live only after its Tests run passed. An existing server needs its updater replaced once.
- Data Health shows the running commit and only Tests runs. The Morning Brief opens by itself only on weekdays 4:00–9:30 AM ET.
- **Layout pass over every page** (`public/layout.css`, loaded last, one block per page): larger globe, news and heatmap grids, full-width source table, year columns that line up across the four statements, DCF answer before the inputs on phones, graphite instead of blue Studio cards, sticky watchlist, equal margins. Checked at 390, 1024, 1440 and 1920 px with sample data. Bot HQ: phone buttons in two rows, no overlapping output boxes.
- Fixed "Allocation by sector" showing `[object Promise]`: two functions were both named `sectorOf`; the risk page's is now `rkSectorOf`.
- **Still open (bots):** `botsLive` keeps an old S&P price after the close (`BL.px` refreshes only in market hours), so the big card disagrees with the trader cards; exposure-matched benchmark; interest on idle cash; swing position sizes vs. "10 equal slots"; outdated "80% risk" text.

- Added provider-available **All** history to Overview, stock research, comparisons, portfolio charts, and Trade Desk. The longest period uses monthly bars. The multi-holding portfolio begins at shared price history.
- Added **Global Markets** under Markets. The rotating globe has clickable boundaries and a searchable directory of 250 countries and territories. It uses Natural Earth admin-0 map units (v5.1.2, 1:50m with 1:10m island supplements), World Bank WDI observations with their years, and labeled Natural Earth population estimates where WDI is missing. Yahoo Finance coverage includes 42 local indexes and eight explicitly labeled U.S.-listed country ETFs.
- Removed the Claude interface, billing indicators, and provider calls. The source-linked Research Assistant and its optional free Gemini path remain available.
### Market Desk redesign (2026-12-09)
- Markets Overview combines an interactive chart, cross-asset quotes, the existing watchlist, SEC fundamentals, U.S. economic releases, and headlines. Expanded market details contain earnings, movers, portfolio context, and the cross-asset tables. Existing `#terminal` links open Overview.
- Markets, Research, and Portfolio share a compact page picker. Quant Lab, Backtest Lab, and Research Assistant are grouped under Research. The paper-trading comparison is grouped under Portfolio. Page hashes stay compatible.
- Trade Desk and Bot HQ are owner-only destinations in Portfolio and use same-tab navigation. Both return to Market Desk through their existing links. Other desk tools sit in the footer. Trader strategies, orders, schedules, and storage are unchanged.

- Doctor fix (2026-12-24): a daily close Yahoo hasn't published (GE's 2026-12-22 bar) was retried and logged as a new swing-bot error on every swing and day-trader scan, so one data gap became a "5 errors in 30 min" burst. The symbol is still skipped (never judged on an older close), but the gap is noted once per symbol and session and refetched every 10 min (`paper-execution-core.createCloseGaps`, tested). Fixes #97.
- Doctor fix (2026-12-22): at 4:00 ET, before the feed's first pre-market bar, the doctor reported a "16 h" 1D chart and "unmarked pre-market bars"; the chart was right, just not updated yet. When the newest bar is over 20 min old only the existing "stale" warning is raised (`doctor-core.checkChart`, tested). Fixes #92, #93.
- Doctor fix (2026-12-17): the day trader's "VWAP trend" menu strategy can fill its paper orders; the final entry check rejected every one of them (`day-pullback-core.openPullback`, tested). Its trades are labeled "VWAP trend". Possible cause of #90, left open until the live site shows a new trade.
- Doctor fix (2026-12-07): `/api/pub/events` no longer crashes (502 "reading 'cik'") for symbols that aren't SEC filers; it answers "Not an SEC filer" with no events (`sec-events-core.js`, tested). Fixes #87.
- Doctor fix (2026-12-07): the owner's 1D chart after a weekend or holiday (e.g. Monday 4 AM ET) keeps the previous session's bars instead of showing only a few minutes (`market-data-core.last24h`, tested). Fixes #89.
- Doctor (2026-12-04): a single 502/503/504 seen by the browser (the server restarting after a push redeploys it) no longer files a GitHub issue; gateway errors are filed only when they repeat 3+ times in an hour (`doctor-core.checkClient`, tested). Closes #84–#86.
### Overnight candles from Robinhood, minute by minute (2026-12-03)
- 8 PM–4 AM ET the owner's intraday charts (Trade Desk and any `/api/history` chart, owner only) get overnight bars marked `ext:"night"` (legend: NIGHT · RH). Sources: 1-minute bars built from Robinhood last-trade prints the server samples every 20 s (`rhSample`: SPY, QQQ and every symbol the owner looked at in the last 2 h), plus Robinhood's own 5-minute 24-hour-market bars on 5m+ charts when its historicals endpoint answers (refusals pause it 30 min). Bars are kept 30 h.
- Pure logic `robinhood-core.addPrint / parseHistoricals / mergeNight` (tested). Trade Desk reloads the chart every 30 s overnight (45 s by day). `/api/robinhood` status adds `watching`, `nightBars`, `rhBarsOff`.

### Portfolio: sell shares + Massachusetts tax estimate (2026-12-03)
- Each holding has a **Sell** button: pick shares (or All), the sale price (prefilled with the latest quote; blank with "unavailable" if there is none) and the purchase date. The preview shows proceeds, gain/loss, short- vs long-term, the estimated MA tax and profit after MA tax.
- Selling keeps the money: proceeds go to `portfolio.cash`, the sale is recorded in `portfolio.sales` (synced with the portfolio), and the rest of the holding keeps its cost basis.
- New "Sales & Massachusetts tax" card: cash from sales, realized gain this year, estimated MA tax (8.5% short-term, 5% long-term, cross-netted losses, 4% surtax above the year threshold using optional other income), profit after MA tax, sales list. Labeled an estimate; federal tax not included.
- Logic in `public/sell-tax-core.js` (tests: `tests/sell-tax-core.test.js`). Surtax thresholds: 2023 $1,000,000, 2024 $1,053,750, 2025 $1,083,150, 2026 $1,107,750; update yearly.

### Trade Desk rail cleanup (2026-12-03)
- SCROLL toggle removed: the roomy scrolling layout is always on (`S.scroll = true`). The RH (Robinhood overnight prices) button and its DATA label show only while Robinhood is not connected (`showRh`).

### Overnight US stock prices from Robinhood (2026-12-03)
- 8 PM–4 AM ET (Sun night–Fri morning) the free feed has no US stock prices. `robinhood-core.js` (tested) + server: the owner pastes their robinhood.com `web:auth_state` once in Trade Desk → RH (rail, DATA). The server keeps it (Upstash `pft:secret:robinhood-login`, else a 0600 temp file), never returns it, renews it with the refresh token, and only calls `/marketdata/quotes/?bounds=24_5` (read-only; no Robinhood orders ever). Unofficial API: may break.
- `getQuotes` attaches `q.overnight` (price, time, change from the regular close, `fresh` = traded in the last 15 min) to US stocks/ETFs during the overnight session; `/api/quotes` only for the owner. `MDInstruments.extendedNow` shows it as "Overnight" (newest of after-hours/pre-market/overnight); the main price is never replaced. Trade Desk: "● Overnight (Robinhood)" status, OVERNIGHT legend chip, ticket prices from the fresh print.
- My Trader: a US stock with a fresh overnight print counts as open and fills (paper) at that print (`mtNight`), so the account trades around the clock. The bots' published strategies still trade the regular session only.
- Routes: `GET/POST /api/robinhood` (owner-only, same-origin; connect / disconnect; in deploy-mode REMOTE_EXACT).

### Trader strategy menu on Trade Desk (2026-12-03)
- Trade Desk → SWG / DAY / QNT: a STRATEGY box shows the strategy the trader runs now (with its rules and since when) and boxes for the other strategies it can run; clicking one switches the trader. `strategy-menu-core.js` (tested) holds the menu and the pure rules: Swing `rsi2` (default) / `double7` (Connors Double 7s) / `cumrsi` (Connors Cumulative RSI); Day `orb5` (default) / `orb15` / `vwap` (Zarattini & Aziz VWAP trend at 10:00 ET); Quant `tsmom` (default) / `dual` (Antonacci dual momentum, top 3) / `parity` (inverse-vol risk parity) via `quant-trader.decide(px, { mode })`.
- Server: picks saved in paper store `strategy-picks-v1`; `stratKey(bot)` drives apScore/apDecide, the day setup scan and the quant plan; `stratOf(bot)` describes the active strategy in the bot view (`menu` added to `/api/trade/bot/live`). `POST /api/trade/strategy {bot,key}` (owner-only, same-origin, in deploy-mode REMOTE_EXACT). Switching keeps the account (no new run); open positions follow the new exit rules; a quant switch drops the queued rebalance and re-plans at the next review. STRATS ids/versions are unchanged, so no run resets.
- Day-bot activity text now names the active strategy's entry window instead of a fixed 9:35–9:37.
### Around-the-clock Bot HQ work and dashboard cleanup (2026-12-03)
- All twelve desks have recurring assignments on the server. Bot HQ shows the current assignment, latest result and next scheduled check. When markets are closed the trading desks review their paper books and plans. Market sessions and existing risk checks still govern order execution.
- Pre-Market Desk reviews upcoming catalysts outside its market-data windows. Morning Brief refreshes throughout the day, Research Assistant builds a rules-based digest with sources, and Code Fixer checks the Doctor issue queue between external repair runs.
- Research Assistant fits on its desk nameplate. Removed Claude Predictor and Prediction Accuracy from navigation and retired the prediction route. Portfolio shows the Analyst card when it has findings.

### Finished Codex's unpushed work: Trade Desk scroll + trader workspaces, Analyst news reader, live globe stream, US hours (2026-12-02)
- Brought in Codex's unpushed working copy (its own clone under Documents/Codex, last edited 9:52 PM): Trade Desk SCROLL (roomy) mode, SWG/DAY/QNT trader workspaces (chart, watchlist, decisions, positions, pending, fills with buy/sell markers), the Analyst's publisher article reader (`web/news-sources.js`: robots.txt-aware, labels article / publisher summary / headline only) feeding News and the Morning Brief, global paper books for each trader, and the publisher iframe pane removed (security test updated: no page allows outside frames).
- 9:30 AM–4:00 PM ET on weekdays is US-market time (owner's rule): `global-paper-core.usHours`; the global books open no new positions then and drop buys queued before 9:30. Exits still run. The bots already run 24/7 (`ALWAYS_ON` default) with global trading checked every minute.
- Trader live view (Trade Desk → SWG/DAY/QNT): every round trip is drawn like a screen share — entry arrow → exit arrow joined by a line, green if it made money, red if it lost (before costs, `trade-core.tradeTrips`, FIFO incl. shorts, tested); open trades run a dashed line to the live price with live P&L; the chart refreshes every 5 s, auto-cycles every 20 s through the symbols the trader is in (Follow fills toggles it), and a LIVE LOG lists each step and fill in ET. Server focus now prefers held symbols over the scan list.
- Global books: added AUD/USD, NZD/USD and SOL, XRP, ADA, DOGE, AVAX, LINK, LTC (all US$-quoted) so the traders have real setups to find overnight (was 4 eligible symbols at night, now 13).
- Trade Desk shows every tradable price in US$: foreign-stock charts convert bar by bar at each bar's own USDxxx rate (`trade-core.usdCandles`, tested; no rate → chart says so and stays local), markets table, ticket Sell/Buy, estimate, account, bot watchlist and bot trade lines all in US$. Forex pairs stay exchange rates and indexes stay points.
- Trade Desk overlap fixes: LIVE status moved to its own strip above the chart (was on top of the RSI pane); candles kept clear of the legend; arrow labels shortened to BUY / SELL ±$; RSI 70/30 axis labels removed (clashed); trader panel drops the duplicate tiles and decision list (performance strip + live log cover them). Indicators menu now uses plain names with a one-line meaning each (e.g. 20-bar average, Average price paid today (VWAP), Momentum (RSI 14)).
- Trade Desk trader view is now a scrolling page (no overlap): big chart + trader panel, a full-width Performance strip with the same numbers as the Trading Bots tab (account value, total P&L, S&P 500 same dates, vs S&P, realized, cash, invested, open positions, trades/closed, win rate, profit factor, avg win/loss, max drawdown, Sharpe, costs, trading days, global book), then fills + watchlist. My Trader view defaults to the scroll layout too (SCROLL button turns it off).
- Globe stream: added 20 publisher RSS feeds (MarketWatch, WSJ, CNBC x4, FT, NYT, BBC, Guardian, Seeking Alpha, FXStreet, CoinDesk, Cointelegraph, Business Wire, PR Newswire x2, GlobeNewswire x2), SEC Form 4 and 8-K current feeds, ECB and Bank of England. Headlines about quarterly results go to the Earnings lane. One scan = ~1,150 items across all five lanes. Drain now spreads the queue over ~10 min (min one item per 2 s) so lights keep going between 15-minute GDELT batches.
- Bot HQ header now reads agent hours from `/api/health` duty (shows "24/7" instead of the old Mon–Fri 6–5 label).
- Bot HQ globe: wired Codex's research stream (`web/research-stream.js` + `web/stream-sources.js`: GDELT Global Knowledge Graph every 15 min, Fed / BLS / BEA / EIA / SEC feeds) into server.js with `/api/hq/flow` (+ `/search`); scanned every minute, drained ~once a second (≈ tens of thousands of items a day at GDELT's pace), trades and pre-buy checks recorded as outputs. The globe's boxes and lanes now use these live counts; a white light runs only when an item arrives and an output light only when a result comes out (the old always-on particles are gone). Bot HQ polls the stream every second. Local check: 186 GDELT items + official releases from 18 publishers in the first minute.
- Tests: research-stream (dedupe, lights only on real items/results), global-paper US hours. 478/478.

### Global paper strategies and daily market review (2026-12-02)
- Swing, Day, and Quant each have a separate $5,000 global paper book alongside their existing U.S. competition book. The initial universe covers selected London, German and Tokyo stocks, EUR/USD and GBP/USD, and BTC/USD and ETH/USD. Orders require an eligible market session and a fresh post-signal quote. Foreign stock fills require a fresh USD conversion.
- Swing scans trend-filtered daily pullbacks. Day watches local stock openings and rolling forex and crypto ranges. Quant sizes daily momentum signals by volatility. The global books report positions, strategy reasons and fills in Trade Desk.
- The daily 9:00–9:30 a.m. Eastern review pauses automated orders and clears outstanding global orders. The bots resume after completing the benchmark review and checking data for their own strategies.

### Live bot decisions and full-story news pane (2026-12-02)
- Trade Desk shows the selected bot's paper fills on the chart, follows the latest fill by default, and opens a separate activity panel for strategy decisions, orders, and reasons. The chart follows bot symbols independently of the manual order ticket. The open bot panel polls the owner-only activity snapshot.
- News opens the full-story link in a half-width publisher pane. It shows public-domain full text or the publisher's own permitted embedded page. The panel keeps the credited summary and original link available for publishers that restrict embedding.

### My Trader navigation and Trade Desk paper bots (2026-12-02)
- The Market Desk header opens Trade Desk. The AI Lab's My Trader button opens its account panel inline.
- Swing, Day, and Quant buttons in the Trade Desk tool rail request a strategy check through the owner-only `/api/trade/bot/run` endpoint. The activity dialog shows each bot's rules, positions, pending strategy orders and recent paper fills. The checks use the normal market windows and risk limits.

### Trade Desk redesign: trading-platform layout, worldwide markets, stop loss / take profit, US-dollar conversion (2026-12-02)
- Layout (owner's reference screenshot): tool rail (drawing tools, zoom, panel toggles), chart card (timeframes, chart type candles/bars/line/area, Indicators popover, market status, undo/redo for drawings, symbol search, screenshot, full screen; range bar 1d–5y with %, log, auto scales), markets panel, order / edit-position panel, account panel (Positions, Pending, Closed Positions, Balance, Trades; cash, open P&L, equity, in positions, buying power; Close all / winners / losers). Compact 12px base.
- Markets: `MDTrade.CATALOG` (forex vs USD, index futures, world indexes view-only, commodities, crypto, US stocks/ETFs, country ETFs, London, Europe, Japan, Hong Kong, Canada, Australia, India, Korea/Taiwan) plus worldwide search. Sell / Buy columns are the account's own fill prices (last ∓ modeled cost); the free feed has no bid/ask, so none is shown.
- Stop loss / take profit: `my-trader-core.setBrackets` (validated against the current price, per long/short) and a check in `work()` every tick: a fresh quote at or through the level closes the whole position at that quote plus modeled costs (gaps fill at the quote, never at the level). Route `POST /api/mytrader/brackets`; positions carry `stop`/`target`; chart shows entry / SL / TP lines with their P&L.
- US dollars: the account converted nothing before (a ¥3,425 share would have cost $3,425). `my-trader-core.toUsd` + server `mtUsd()` convert foreign-currency quotes at 1 ÷ USDxxx (xxxUSD fallback, cached 2 min; pence ÷ 100) before any fill or valuation; no rate → no usable price. Forex pairs not quoted in USD (USDJPY, EURJPY…) are refused with a clear message and view-only in the page; the catalog trades dollar-quoted pairs (EURUSD, JPYUSD, CHFUSD…). Positions in foreign markets carry `local` price/currency for the chart.
- Tests: my-trader-core (brackets, currency), trade-core (catalog, fill prices, level P&L, USD price). 456/456.

### Less lag: measured and fixed (2026-12-02)
- Measured in headless Edge (CPU busy over 10 s, local server, 1440×860): Market Desk home 91% → 32%, Bot HQ globe 100% → 16%, overview 79% → 37%, agent room 44% → 21%, Trade Desk 2%.
- Home: the pulsing "live" dots animated `box-shadow`, which repainted the page every frame. Now a ring pseudo-element that only scales and fades (compositor-only); the tickers get `will-change: transform`; reduced-motion users get no pulse.
- Bot HQ: the canvas loop runs at ~30 fps (12 with reduced motion) instead of every refresh; canvases render at most 1.5× device pixels; the globe's 2,600 dots use one fill color with stepped `globalAlpha` instead of a new color string per dot; particles use a cheap halo instead of `shadowBlur`.

### Bot HQ cubicles, real ticker numbers, "Analyst", Trade Desk logo (2026-12-02)
- Agent room: one even 4 × 4 cubicle grid (`SEATS` in hq.js: 3 units across, 2.8 deep; desks are 2.6 × 1.3), 13 bots plus 3 "open desks" that can't be opened.
- Holdings ticker on the back wall shows each position's real P&L to the cent and its percent of cost basis (was whole dollars, so small moves read "+$0").
- The Spider is now called "Analyst" everywhere on screen (page text, Bot HQ, trade reasons, briefings; 🕷 → 🔎). Code names, routes and saved data keys (`spider`, `/api/web/*`) are unchanged.
- Trade page: its own candlestick mark (`public/trade-logo.svg`), used as header logo and tab icon, with the name "Trade Desk".

### MD Trade full-screen page + every bot in Bot HQ (2026-12-02)
- `/trade` (owner-only, served like `/hq`; `/trade.html` itself is blocked): full-screen My Trader. TradingView layout (drawing tools left, chart center with candles/volume/SMA20/SMA50/EMA9/VWAP and an RSI pane, watchlist + quote + order ticket right, positions/orders/history/account below) with terminal styling (amber command line `TICKER ⏎` with search suggestions, function-key bars, status bar). EXT toggle for pre/after-hours candles (off by default, so stray extended-hours prints don't squash the chart). Orders use the same `/api/mytrader/order` and `/cancel` with REVIEW → PLACE; nothing is simulated in the page. Watchlist, timeframe, indicators and drawings are saved in MDDesk `prefs.trade`. Pure helpers in `public/trade-core.js` (tests: `tests/trade-core.test.js`). The AI Lab "My Trader" button now opens `/trade`.
- Bot HQ agent room: every bot except My Trader. Added Head of Finance (its card), Pre-Market Desk (its card), Morning Brief, Claude Predictor (saved calls from this browser's `predDB`, graded the same way as Prediction Accuracy), Research Assistant, Strategy Scout (Spider `strategy_scout` runs) and Code Fixer (doctor issues + "Fix doctor issue" commits via owner-only `/api/doctor/github`, cached 5 min, since the page's CSP only allows same-origin requests). The retired Strategy Lab seat is gone. Each opens a page with What it is / Doing now / Latest result / Runs next plus its own data.
- Checked in headless Edge against a local server: both pages render with no script errors. 451/451 tests.

### Header: DATA status badge removed (2026-12-02)
- The `#diBtn` "DATA · Current · last close" button overlapped the ticker line on narrow headers; removed from `public/index.html`. `health.js` already skips its poll when the button is missing. Data status stays in Markets → Data Health.

### GitHub token pasted in Bot HQ (2026-12-02)
- The Head of Finance card shows a private "Paste GitHub token" box while no token is set. `POST /api/doctor/github-token` (owner-only, like every non-PUBLIC_API route) checks the shape (`doctor-core.githubTokenShape`), proves it with GitHub (must read this repo's issues), then stores it server-side (Upstash key `pft:secret:github-token`, else a 0600 file in the temp folder). It is never returned; `/api/doctor` only says `github.on/source/savedAt`. `GITHUB_TOKEN` in the environment still wins. Lets the owner enable issue filing for the code fixer without SSH.

### All three bots reset to $30,000 with one shared S&P 500 start (2026-12-02)
- Owner request: `BOT_RESET_ID` → `2026-12-02-same-sp500-30k` restarts swing, day and quant at $30,000 (old runs archived, reason `BOT_RESET_REASON`). `raceStart()` in server.js takes one real ^GSPC quote, saved in Upstash `pft:race:<id>` (SET NX) + a local file; `RISK.joinRace` (risk-core.js, tested) gives every fresh run that `spx0` and start time, so all bots show the same S&P figure. No quote → nothing set, bots fall back to their own first-tick baseline. Bots still trade only by their own rules. Also fixed: the swing reset archive recorded a $10,000 start for the 2026-11-17 $30k run. My Trader (hand-traded) is not reset, but follows the same S&P start: `MYT.joinRace` (my-trader-core.js, tested) records its real value at the race start (exactly $30,000 if it hadn't traded; else its own intraday mark within 10 min, else its live mark, with `baseAt`), and `MYT.raceView` feeds `/api/mytrader` and the leaderboard the race window (lifetime figures kept under `lifetime`). `racePeek()` reads the race without creating one.

### Head of Finance: reviews the bots and fixes them itself (2026-12-02)
- `head-of-finance-core.js` (UMD, tested in `tests/head-of-finance-core.test.js`): a runbook over the System Doctor's findings, every Doctor run (10 min, Mon–Fri 6 AM–5 PM ET). Fixes itself: restart the swing/day loop (stalled, erroring, not scanning, bars failing), drop a quant plan that missed its window, clear a quant error so the next run starts clean — at most 3 tries per problem, 15 min apart. Hands off to the code fixer (GitHub issue via `drFile`, when `GITHUB_TOKEN` is set): code bugs at once, runbook problems still there after 3 tries, a data source failing for over a day. Never acts on owner-only calls (desk drawdown lock, a second live server). Problems that go away are closed in its log.
- server.js: `HOF.review` runs after the Doctor's own quick heals in `drTick`; `hofAct()` performs the actions (reuses `drHeal` for loop restarts); `/api/doctor` adds `headOfFinance { status, log, open }`. Memory is per process (a restart starts a fresh review).
- Bot HQ: the System Doctor card is now the Head of Finance card (status line, findings, its log).
- The scheduled code fixer (a Claude Code cloud task on the owner's plan, outside the website, so no automatic paid AI calls from the site) reads the `doctor` GitHub issues. It needs `GITHUB_TOKEN` on the server to receive them.

### System Doctor fixes after the one-strategy deploy (2026-12-02)
- "Another server is running the same bots" was this server's own previous process after the restart (same host, new id). `doctor-core.otherServer(hb, me)` ignores a heartbeat from the same host; a different host within 15 min is still flagged.
- "Day trader hasn't scanned today" was a counting error after a restart: the baseline was taken at the first check, so earlier scans counted as 0. `doctor-core.dayBase` starts a new process's baseline at 0 (counters reset with the process).
- Quant "Approved entries canceled by current desk risk checks": `qtExecute` now refreshes the desk's market mark (stale after 3 min, last refreshed at approval) and retries for the same 150 s as a late bar before canceling; the error now names the desk's reason. A strategy switch with no trades now also starts the quant book clean, and `qtDropPreStrategyState()` removes the old strategy's decisions/error/plan once (trades are never touched).
- SEC EDGAR "37% success": failures were HTTP 400/404 with no request named. `data/health.js` failures now include the request path (no query string), which showed the cause: `filings8K` passed the whole `secCik` record to `secSubs` (`/submissions/CIK[object Object].json`). Fixed; `secSubs` now rejects a non-numeric CIK before calling SEC.
- Day trader status text now describes the opening-range breakout instead of the retired setups.
- Tests: three new cases in `tests/doctor-core.test.js`. 438/438 pass.

### One published strategy per bot (2026-12-02)
- Each paper bot now runs exactly one published strategy. New `STRATS` ids/versions archive the old runs and start fresh $30,000 runs on the next load.
  - Swing v5 `connors-rsi2` (server.js `apScore`/`apDecide`): Connors RSI(2) pullback on the 45 `AP_FALLBACK` large caps — at the opening scan, buy after a close above the 200-day with RSI(2) < 10 (deepest first, 10 equal slots); sell on a close above the 5-day, after 7 trading days, or an 8% stop (no trailing stop). The old multi-signal rules stay as `apScoreLegacy`/`apDecideLegacy` (not called).
  - Day v6 `orb-5min` (`orb-core.js`): 5-minute opening range breakout (Zarattini, Barbon & Aziz; Crabel) on SPY/QQQ/IWM/DIA — direction of the 9:30–9:34 candle, one try per ETF per day (9:35–9:37 only), stop at the far side of the range, 10R target, out one minute before the close. VWAP reversals, momentum setups and forecasts no longer place trades. Desk caps unchanged.
  - Quant v5 `tsmom-trend` (`quant-trader.js`): time-series momentum only (Moskowitz, Ooi & Pedersen 2012) on SPY, EFA, EEM, VNQ, IEF, TLT, GLD, DBC — hold while the 12-month return beats BIL, inverse 60-day-vol weights ≤ 25%, 10% vol target, rest in BIL. Replaces v4's stock ranking + risk parity + regime split (regime still shown, never used for weights). Toughness test varies vol target and lookback ±20%. The Quant Lab's own `tsmom-core.js` backtest is untouched.
- Strategy Lab side experiments retired (`strategy-lab.js` `LAB_ENABLED = false`: no ticks, fetches or fills; `/api/strategy-lab` lists no experiments). `extra-bots-runner.js` drops the sector-rotation book. Bot HQ rulebook (`public/hq-rules.js`) rewritten to the three strategies.
- Note: the desk drawdown lock (see the Doctor entry below) still blocks new swing/day entries until the owner presses "Review drawdown lock".
- Tests: `tests/one-strategy.test.js`; `quanttrader`, `extra-bots` and `strategy-lab` tests updated for the retired rules. 435/435 pass.

### System Doctor checks "doing its job", not just "not crashed"; strategy scout (2026-12-01)
- Why the swing bot and day trader stopped trading (~Nov 19): the shared desk's `peakLockAt` drawdown lock ($1,000 below the $90k high-water) blocks every new entry until the owner presses "Review drawdown lock" (AI Lab). Working as designed, so the old Doctor (crash checks only) never flagged it.
- `doctor-core.checkIntent` + `EXPECT` (override with env `DOCTOR_EXPECT` JSON): quiet bots (no trade in N weekdays), quant error / missed rebalance / parked in cash outside risk-off, day trader scanning without 1-minute bars, Spider queue stuck on duty, data source under 50% success, desk drawdown lock, and a second server writing the same Upstash (heartbeat key `pft:doctor:heartbeat`). New fix type "review" ("Not doing its job" in Bot HQ). `drIntentFacts()` in server.js gathers the facts; expectations are in `/api/doctor`.
- Spider `strategy_scout` (every 12 h, and when the Backtest Lab is opened): free feeds (arXiv q-fin.TR/PM, Quantocracy, Alpha Architect, Quantpedia) → `strategy-scout-core.js` keeps posts describing a testable strategy, tags the family and the closest Backtest Lab rule → "Strategy idea" discoveries (cat `research`, group `strategies`), each link once. No AI, $0.

### Time-series momentum from published research (Quant Lab + Quant trader v4) (2026-11-30)
- Source: Moskowitz, Ooi & Pedersen, "Time Series Momentum", Journal of Financial Economics 104(2), 2012 (Tobias Moskowitz, Yale SOM). Rule: sign of the 12-month excess return over T-bills; size 40% ÷ ex-ante vol (EWMA, 60-day center of mass) per 1/N slot; monthly. Built from the published description; no code or data copied.
- `public/tsmom-core.js` (UMD, tests in `tests/tsmom-core.test.js`): `excessReturn`, `ewmaVol`, `weights`. Our version is long-only and unlevered (negative signal = cash, not a short; each slot ≤ 1×; book ≤ 100%) and says so wherever it's shown.
- Backtest lab: new strategy "Time-series momentum (Moskowitz–Ooi–Pedersen, Yale)" with optimizer grid (lookback 126/189/252, vol target 20/30/40%); Quant Lab's strategy tournament runs it on the owner's holdings. Loaded via the quant lazy group.
- Quant trader v4 (`STRATS.quant.version` 3 → 4, so the v3 run is archived and a fresh $30,000 run starts): every equity pick also needs a positive 12-month excess return over BIL; the IEF/TLT/GLD sleeve is sized by the paper's rule and non-trending assets go to T-bills. Regime split, factor ranking, risk parity on equities and the 15% vol target are unchanged. `decide()` returns `tsmom` (blocked names, defensive rows) and `ranked[].ts12`; `decide(px, { tsmom: false })` restores v3 behavior.

### Spider: owner requests run off duty even when the job is already queued (2026-11-30)
- `web/spider.js` enqueue: asking for a job that the scheduler had already queued returned the waiting (non-manual) job, so off duty it sat until 6 AM. The waiting job is now marked manual and due now. Test in `tests/web.test.js`.

### Oracle Cloud Always Free hosting (2026-11-30)
- Render's free plan caps outbound bandwidth at 5 GB/month; Market Desk sent ~5.2 GB Nov 6–26 and the workspace was suspended. Oracle Always Free allows up to 10 TB/month and never sleeps.
- `deploy/oracle-cloud.sh` (run in OCI Cloud Shell): VCN + internet gateway + public subnet (ports 22/80/443), one Always Free VM — Ampere A1 Flex 1 OCPU/6 GB, falling back to the AMD E2.1.Micro — Ubuntu 24.04, Node 22 + Caddy HTTPS on `<ip>.sslip.io`, iptables opened for 80/443. Secrets are typed once and kept in instance extended metadata; the VM's 5-minute timer pulls main and re-reads secrets (restart only on change), so updating secrets needs no SSH. No ANTHROPIC key is asked for ($0).
- Live 2026-11-30: VM.Standard.E2.1.Micro in US-ASHBURN-AD-3 (the only AD with a micro limit; A1 was out of host capacity), IP 150.136.58.208, https://marketdesk.duckdns.org (DuckDNS free name, A record set by hand) + https://150-136-58-208.sslip.io. Running in legacy mode (MODE unset, built-in password) until the owner adds secrets with the script's "update secrets". Fixed: a key may not be in both metadata and extended metadata (launch failed with LimitExceeded/other errors hidden behind `}`).
- Only one host may run the bots: once Oracle is live, suspend Render and point keep-warm/PUBLIC_URL at the new address. Free-only Oracle accounts can have idle VMs reclaimed (95th-pct CPU, network and, on A1, memory all under 20% for 7 days).

### Render 24/7 on the free plan (2026-11-29)
- One Render service only: `petersfinanceterminal` (my-terminal-28tq.onrender.com) runs Market Desk + Bot HQ (`/hq`); every other service stays suspended. One service running all month is ≤ 744 of the 750 free hours.
- `deploy-mode-core.keepAwake(env)`: the server pings its own address every 9 minutes around the clock (was weekday bot hours only). `KEEP_AWAKE=bot-hours` restores the old window. Bot and spider duty hours are unchanged.
- `keep-warm.yml` wakes the site every 10 minutes, every day. Tests: `tests/deploy-mode-core.test.js`.
- Google Cloud attempt: Bryant's Workspace blocks project creation; a project `market-desk-xi8pfu` exists on the owner's Gmail but has no billing account, so nothing runs there.

### Free Gemini for the Coach chat and the Research Assistant (2026-11-24)
- `gemini-core.js` + `gemini()` in server.js: Google Gemini free tier via `GEMINI_API_KEY` (Google AI Studio, no card; keep billing off). Picks the newest plain Flash model the key can use (`/models`), daily cap `GEMINI_DAILY_CAP` (default 300), 20 s timeout, friendly errors.
- Coach chat: Gemini reads the message into a checked instruction (`toParse` whitelists intents, bots, tickers, numbers) that still goes through coach-orders-core's rules; questions/small talk are answered from a live summary of the bots, the Coach's fixes and the owner's instructions. Falls back to the rule interpreter when Gemini is off, fails or hits its cap. Chat shows which mode is on and today's usage.
- Research Assistant: with no Claude key, `/api/ask` answers with Gemini (plain answers; portfolio-building actions still need Claude). The laptop forwards it to the bot server's new Gemini-only route `/api/ai/ask` (token-only; Claude still never runs on the public server), so the key lives in one place: Render.
- Tests: `tests/gemini-core.test.js` (model pick, bodies, checked parsing, real-server fallback).

### Talk to the Coach: owner instructions the bots obey (2026-11-24)
- Bot HQ → Coach page has a chat. `coach-orders-core.js` is a free rule-based interpreter (no AI model; the server has no Claude key and the site may not make paid calls). It understands plain phrasing ("tell swing trader to buy nvda", "swing bot invest $2,000 in microsoft", "never buy TSLA for 2 weeks", "get the swing trader out of amd", "day trader no shorts", "pause the quant", "half size", "max $2,000 per trade", "list", "cancel 3", "clear all"), reads back what it understood, and says when a bot can't do something and why (the day trader can't hold an investment; the Quant only holds its own list, so "quant sell X" becomes "avoid X").
- Names and lowercase tickers are looked up (exact ticker first, then search). Instructions are saved with the Coach's plan (`coach-actions-v1` → `orders`) and outrank the Coach's fixes. Swing: owner buys/sells at the next fresh price; an owner-bought position is held until "sell" (stops, bad-news, earnings-miss and trend exits still protect it; no rank/thesis/Coach exits, swaps or run-up trims). Swing/day: pause, avoid, size, max per trade; day: no shorts. Quant: avoided symbols' weight goes to T-bills; pause keeps current holdings.
- `/api/coach/chat` (GET history, POST message) is the one write route Bot HQ allows (owner only); the laptop forwards it to the server that runs the bots. Tests: `tests/coach-orders-core.test.js` (parser, rules, access, a real server conversation).

### Coach becomes the VP of Finance: it fixes, then reports (2026-11-24)
- `coach-actions-core.js` turns each Coach review into automatic, bounded fixes on the paper bots: pause a losing setup 5 days (re-paused only on new losses), half size after 3+ losses in a row until the next win, 14-day cooldown on a stock that lost 3+ times, swing loss cap at the average win, swing time stop, trim a stock over 20% of the swing book, sell half of a swing holding whose chart reads Sell (once). Fixes end on their own; a later review can't extend them.
- Deliberately left alone, with the reason shown: the Quant's allocation (volatility target, regime filter) and defensive bond/cash funds (e.g. IEF at 100% in risk-off), causes already handled by existing rules, correlated pairs (covered by the 20% limit).
- The plan is saved (`coach-actions-v1`), re-reviewed every 2 hours in the background, and read by the swing bot (exits, cooldown, half size; sells say "Coach: …", rule "Coach rule") and the day trader (paused setups, cooldown, half size). `/api/coach` now returns `fixed`, `noted`, `headline` (`flags` is empty; the old list is `findings`).
- Bot HQ: the Coach is "VP of Finance"; its page shows "What I fixed" and "Reviewed, left alone on purpose"; counters show fixes in place. New Rulebook card. Tests: `tests/coach-actions-core.test.js` (includes tonight's real review).

### Multi-asset platform, 100% free sources (2026-11-24)
- **One schema for everything** (`public/instruments-core.js`, used by server and browser): symbol, displaySymbol, name, assetClass (equity · etf · future · forex · crypto · index · option), exchange, currency, tickSize, marketHours, provider. Classified from Yahoo's own type plus the symbol's shape (no ticker list). Futures contract specs table (~40 CME/CBOT/NYMEX/COMEX contracts: tick, tick value, multiplier, months, hours; tested tick × multiplier = tick value). Asset-aware price formatting (2 dp stocks, 5 dp FX / 3 for yen, tick precision for futures, Treasury futures in 32nds, dynamic crypto), market status (LIVE 24/7 crypto; PRE/OPEN/AFTER/CLOSED stocks from the provider's own session times; CME Globex hours + daily break; FX Sun 17:00–Fri 17:00 ET; unknown foreign sessions show "—" rather than a guess).
- **Free adapter** (`market-data-core.js` + server): every Yahoo call goes through one gate (≤4 at once, ≥100 ms apart, growing cool-down after a 429). Quote fallbacks by class, all keyless: crypto → Coinbase REST → Binance.US (Binance.com refuses US IPs); FX → Frankfurter (labelled a daily reference rate); Treasury yields → FRED CSV. Cache TTLs: quotes 15 s (crypto 5 s), search 10 min, instrument metadata 24 h, options 60 s, FX reference 1 h, FRED 6 h. Quotes now carry instrumentType, the provider's session times and its delay.
- **Routes:** `/api/instrument?symbol=` (instrument + quote + status + class details: P/E & market cap, futures specs/expiry/OI, crypto 24h volume, option strike/expiry/IV/OI, FX reference rate, FRED yield), `/api/options?symbol=&date=` (chain), `/api/search` returns the schema too (old fields kept). Option contract symbols (up to 21 chars) are valid tickers.
- **Live crypto without a key:** Coinbase Exchange public WebSocket feeds the existing SSE stream (connects only while a page streams a Coinbase-listed coin). `/api/stream` no longer needs FINNHUB_API_KEY; Finnhub (if set) still streams stocks.
- **UI:** Cmd+K / "/" shows class badges and exchange; picking a result opens its quote page and chart and adds it to the watchlist. Watchlist and quote header format prices by class and show market status, delay and fallback source. Research gets an asset-aware details panel and an Options tab (stocks/ETFs; click a contract for its own page).
- **My Trader:** trades futures, FX, crypto and options too: each in its own session (crypto 24/7), whole contracts with the multiplier (fully cash-backed), futures/option fills on the tick, delayed feeds allowed for their delay, indexes refused with a hint. Stock fills unchanged.
- Tests: `tests/instruments-core.test.js`, `tests/market-data-core.test.js`, new cases in `tests/my-trader-core.test.js`.

### Swing bot v4: thesis tracker + volatility sizing (2026-11-24)
- **Thesis tracker** (`thesis-core.js`, idea from the equity-research plugin): each buy stores the reasons that were true (3-month momentum, good news, analysts positive, 10-K grade A/B, ratios beat peers, spider research positive; needs ≥2). Each re-score checks them with the same inputs; when ≥2 and ≥half are clearly gone (wide hysteresis bands; missing data never counts as gone), it sells at the opening re-score after the 2-day minimum hold. Sells read "Thesis broken: bought for …; now …", rule "Thesis rule", post-mortem cause "thesis". The spider-off twin leaves the spider pillar out.
- **Volatility sizing** (`RISK.volSize`, idea from the pyvar plugin): within each sleeve a new slot = equal slot × clamp(median sleeve volatility ÷ stock volatility, 2/3, 1.5). Trims and defense cuts use each holding's own `size`. The buy reason says how it was sized.
- Strategy version 3 → 4, so the current swing run is archived and a new $30,000 run starts (registry rule). Positions in `/api/autopilot` now carry `thesis` (labels) and `size`. Two new Rulebook cards in Bot HQ; the toughness card mentions the walk-forward. Tests: `tests/thesis-core.test.js`.

### Toughness test: walk-forward + downside risk (2026-11-24)
- New sixth check for the pullback and sector-rotation lab bots (`robustness-core.walkForward`): the period after warm-up is split into 5 parts; for parts 2–5 the setting (20% lower / as is / 20% higher) that did best on all earlier prices is picked and scored only on the unseen part. Passes when the chained out-of-sample result is positive and at least half the windows are up. It counts like any other check (one miss = borderline, two = fail and new buys pause). The Quant trader's replay doesn't run it yet.
- The "made money" check now also shows Sortino (only down days count as risk) and Calmar (yearly return ÷ worst drawdown). Shown only, not a gate.
- Ideas borrowed from the QuanterLab and pyvar plugins, built in plain JS with no paid service. Tests in `tests/robustness-core.test.js`.

### Bots vs S&P 500 — easier to read for a personal trader (2026-11-24)
- Page order: scoreboard → the race chart and holdings → under the hood → test runs. Risk desk, Strategy Lab, day-volume panel, put/call gauge and market signals moved into a collapsed "Advanced" section; a "What the terms on this page mean" glossary sits under it.
- No more "AI bot" / "AI leads": each view names its bot (Swing bot, Day trader, Quant trader, You). The headline between the two big numbers just says "Ahead of the S&P" / "Behind the S&P" and by how many dollars. Wording in `public/bots-verdict-core.js` (`leadText`, tested in `tests/bots-verdict-core.test.js`; `summarize` is kept but not shown — the owner removed the summary box).
- Bot cards say "S&P x% over the same dates (since <first trade>)" so the differing S&P numbers make sense.
- Head to head hides volatility and Sharpe until 20 trading days, volatility no longer shows a "+", and the table notes it's built from daily closes.
- Accessibility: 12px minimum text in the section, lighter `--dim`, focus outlines, charts have `role="img"` labels and arrow-key stepping, bot buttons use `aria-pressed`.
- My Trader: full-width view (the bots' holdings panel is hidden there so the holdings table isn't cut off), plain words ("Close short", "Your P&L", costs as 0.075%), Action / Quantity toggles are labelled groups with `aria-pressed` and a ✓ (clicking "Action" no longer triggers Buy), clearer empty-ticket and empty-chart messages.

### Workspace tab removed (2026-11-21, owner's request)
- Research → Workspace (and its Multi-screen layout) is gone: `public/workspace.js`, `public/workspace-core.js` and their tests deleted, the tab, lazy group and `?pane=1` page mode removed. Saved `md_ws` layouts are simply ignored.

### Bot HQ — a separate website for the bots (2026-11-21)
- Its own site, not a page of Market Desk: on the laptop desk it runs at **http://127.0.0.1:3001** (second port of the same local server, `HQ_PORT`); online it can run as its own service with `MODE=hq` (its own sign-in with SITE_PASSWORD; reads the bots from PUBLIC_URL with DESK_TOKEN, read-only routes only). Market Desk's "HQ" button links to it when one is available (`/api/health` → `hqUrl`; `HQ_URL` env for an online one). The main site no longer serves `/hq`.
- Laid out like the agentic-trading video: top bar (spider/bots status, $0 AI budget, jobs run, decisions, clock), live tape, sidebar (Overview · Lab · Research · Strategies · Rulebook · Agent room · Paper & live · Decisions · Costs · Machines). Overview: 8-number strip, brain core (sources flow into a particle sphere, signals/checks/trades flow out, with sparklines and jobs-per-minute), daily report, pipeline, automatic decisions. Lab: toughness checks + bad-luck reshuffle fans of each bot's own trades. Research: findings constellation, now-reading, thought stream. Strategies: list with sparklines and check dots; key numbers, equity vs S&P, drawdown, monthly grid, weekday/hour, holdings, queued orders, trades. Rulebook: 11 rule cards (plain words + the deciding code, `public/hq-rules.js`). Agent room: 2.5D floor drawn in code (drag to turn, click a desk for NOW/WHY/FOUND/NEXT). Machines: public-server health (`/api/system/health`).
- Home is the globe page: research sources (SEC filings, news & movers, earnings, macro & markets, with sparklines) funnel into the particle globe and signals, pre-buy checks and trades flow out of it; there is no sidebar: everything flows through the globe. Source cards open Research filtered to that kind; Signals → Research, Pre-buy checks → Decisions, Trades → Paper & live; six ports flow out of the bottom of the globe (Overview, Strategies, Lab, Rulebook, Costs, Machines); every other page has a "‹ back to the globe" button. Click the globe and it zooms into the agent room: every agent at its desk (name and live status above its head). Click a desk for that agent's page: its research (what it holds, plans and weighs, with the spider's findings, signals and pre-buy checks on each; the spider's page shows what it's reading, its queue, findings and thought stream), then its numbers and trades. Back buttons: agent page → room → globe. The research map was removed; Research keeps filters, findings, now reading, queue and stream.
- Logo: an orange globe (`public/hq-favicon.svg`, also on its top bar and sign-in page).
- Rules in `deploy-mode-core.js` (`hqAccess`, `hqPage`); logic in `public/hq-core.js`; UI `public/hq.html` + `public/hq.js`. Tests: `tests/hq-core.test.js`, `tests/hq-site.test.js` (runs the server with MODE=hq).

### Multi-screen, Bloomberg style (2026-11-21)
- Research → Workspace → **Multi-screen**: 2, 3, 4 or 6 live screens at once, each showing any site tool (news, heatmap, stock research for any ticker, macro, portfolio, bots, labs…), with reload, enlarge (Esc to shrink), pop out into its own window, and a ⛶ full-screen grid. Layout and choices are saved.
- Each screen zooms on its own (− / % / + buttons or Ctrl + scroll inside it, 50%–200%, saved with the layout).
- Each screen is the normal site at `?pane=1` (top bar, menus, watchlist and pop-ups hidden), so every tool works as usual. Pane helpers in `public/workspace-core.js` (tested).
- Framing policy is now same-site only (`X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`): other websites still can't embed Market Desk.

### Toughness test with automatic gating (2026-11-21)
- `robustness-core.js` replays a bot's own rules on past daily prices and checks: profit after costs, the later 40% of the period on its own, settings ±20%, doubled costs, and 1,000 bad-luck reshuffles (5th-percentile result > −15%, 95th-percentile drawdown < 30%). One miss = borderline; a loss or two misses = fail; under 15 trades = too few to judge. Limits (today's stock list, daily bars, modeled costs, hypothetical) are shown with every result.
- Runs weekly after the close inside the Strategy Lab (pullback, sector rotation) and the Quant trader's planning step (monthly replay of `decide()`; put/call tilt and ratio score off — no free history). Earnings-drift, insider-buying, the swing bot and the day trader have no free history for their inputs, so they're judged on their live paper record after 20 closed trades.
- No approvals: a failing lab bot's new buys pause automatically until a re-test passes; exits keep running. The three main bots show their result but keep trading. Results appear in the existing Strategy Lab rows and notes (no new section).

### Four more paper bots in the Strategy Lab (2026-11-21)
- New rows in the existing Strategy Lab table (AI Lab → Bots vs S&P 500), no new page: **2-day pullback** (Connors RSI(2) < 10 above the 200-day, exit above the 5-day average, 8% stop, 7 sessions), **monthly sector rotation** (top 3 of 11 sector funds by 3/6-month return, only above their 200-day), **post-earnings drift** (≥5% EPS beat confirmed by a ≥2% up day, 10% stop, 40 sessions), **insider buying** (≥2 different open-market insider buyers in a spider Form 4 finding from the last 10 days, not >20% below the 200-day, 12% stop, 60 sessions).
- Rules: `extra-bots-core.js`; books: `extra-bots-runner.js` (decide after the close on final daily bars, fill only at the verified 9:30 open with modeled costs; unfilled buys expire, unfilled sells retry). Each $30k paper book. Tests: `tests/extra-bots.test.js`, lab test in `tests/strategy-lab.test.js`.
- The pairs bot already existed as "Quant · hedged spread book".

### Bots and the spider work together (2026-11-21)
- **Pre-buy check:** before the swing bot buys, the spider's research on that stock is checked (`bot-teamwork-core.preBuyCheck`). Negative regulatory, negative earnings or negative filing findings, or a strongly negative research signal, veto the buy; insider selling or a news spike is logged as a caution. Stocks the spider hasn't researched in 7 days are queued for research and allowed.
- **Quant regime confirmation:** a new regime is used only after it shows up 3 trading days in a row, or sooner toward safety when the spider's own macro research shows stress (`confirmRegime`). Raw vs confirmed regime is stored with each decision.
- **Quant cash fix:** BIL (T-bills) was treated like a stock with a 2% stop, so the desk's per-trade risk cap clipped each BIL buy near $3k and left most of the account in plain cash. BIL now counts as near-zero stop risk.
- **Post-mortems:** every closed swing trade is paired with its buy and its loss classified (earnings, bad news, market selloff, stop, trend break, rank decay). Buy patterns (e.g. chasing a 3%+ gap) with ≥4 trades, <40% wins and a net loss lower new picks' scores by up to 0.06.
- **Earnings early warning:** holdings reporting within 5 trading days are held, or trimmed (half if the spider's research leans negative; a third of a big high-risk winner the day before). New buys wait for the report unless research leans positive (never within 1 day).
- **Smarter defense mode:** full defense needs a broad selloff or two independent warnings (VIX ≥30 or +20%, S&P −2%, black-swan headline, the spider's own macro findings — not its mirror of the bot). High-risk holdings are trimmed first; the safe sleeve keeps its normal size; no new high-risk buys for the rest of the day. One warning = caution (high-risk buys paused, nothing sold).
- **Spider-off twin:** a hypothetical copy of the swing bot without any spider input runs from the same holdings, filled at scan prices, to show whether the research helps.
- **Why card:** Research → "Why (bots)" shows each bot's view of a stock (rank, score parts, holdings, plans, trades) and the spider's evidence with sources (`/api/why`, owner/desk only).
- **Morning brief (pop-up):** opens by itself once a day the first time the owner opens the desk, and from the ☀ button in the top bar (no separate tab). It lists overnight spider findings, each bot's plan for the open, today's earnings, risk flags, the twin comparison, lessons and pre-buy checks (`/api/brief`, owner/desk only; `public/teamwork.js`, lazy group `team`).
- Anthropic (ANT) is an ordinary stock again: no IPO shortcut, banner or special data handling, and not in the default watchlist (existing personal watchlists unchanged).

### Lists that update themselves (2026-11-21)
- The S&P 500 list refreshes daily from github.com/datasets/s-and-p-500-companies (`sp500-core.js`, tests in `tests/sp500-core.test.js`); `/sp500.json` is served from memory with `asOf`, `joined`, `left`; a bad download keeps the last good list. Bots and screens using `SP500` see the update in place.
- The instant search list adds S&P joiners and the exchange catalog's new listings (past week) on page load, so new IPOs appear without editing `tickers.js`.
- The owner's laptop desk (`Market Desk.bat`) downloads the latest `main` from GitHub on every start and keeps the existing copy when offline.

### Bigger built-in ticker directory (2026-11-21)
- `public/tickers.js` grew from 296 to 753 entries: every S&P 500 company (names from `sp500.json`), about 130 popular non-S&P stocks (growth, ADRs, crypto-linked, recent IPOs such as CRWV, CRCL, FIG, CBRS, FRVO) and 26 more ETFs. No duplicates. Live Yahoo search still finds anything not listed.

### SpaceX (SPCX) (2026-11-21)
- SpaceX, public on Nasdaq since June 12, 2026 as SPCX, is in the built-in ticker directory (instant search suggestions) and the default watchlist after ANT. Existing personal watchlists are unchanged.

### News page polish (2026-11-20)
- News sources use theme-friendly colors (Yahoo orange, CNBC gold, Morningstar red, Seeking Alpha burnt orange, WSJ off-white, Official grey); story counts are neutral text, only "unavailable" is red.
- The newspaper masthead stacks (title, date, index moves) when the news column is under 900px wide, so the index strip is never squeezed or clipped.

### Back to black and orange (2026-11-20, owner's request)
- Every military/olive-green accent (theme, Studio, spider, Quant, reader, charts, favicons) is mapped back to the original orange `#ff991f` family; gains stay green and losses red. Categorical chart palettes, news-source colors and the red-to-green mood gauge keep their colors. `tests/orange-theme.test.js` now fails if an olive accent returns.

### Research → Workspace (2026-11-20)
- One ticker, four panels side by side: price chart (1M/6M/1Y/5Y), key stats, latest tagged news (opens in the in-site reader) and the last four 10-K years (revenue, growth, net income, margin, free cash flow). Grid or Focus layout; watchlist chips; stacks on phones.
- Each panel loads and fails independently with its own message; missing values show "—". Growth and margins are computed only from reported figures. Logic in `public/workspace-core.js` (tests in `tests/workspace-core.test.js`); UI in `public/workspace.js`, loaded on demand.

### Faster first load, phone polish, "Trading bots vs. S&P 500" (2026-11-19)
- Quant Lab, Backtest Lab and Studio tools load when their tab first opens (`public/lazy-core.js`, tests in `tests/lazy-core.test.js`); each tool still opens itself once loaded. THE WEB's spider code loads for the owner only, after the page settles, so the demo no longer downloads it or polls its private endpoints. About 460 KB less code on the demo's first page.
- AI Lab's bot page is now "Trading bots vs. the S&P 500", with a line saying the rules decide every trade and no AI model trades. Welcome, About and meta text updated to match.
- Phones: the demo welcome strip is two lines with one button; the spider button is owner-only.

### Review fixes (2026-11-19)
- Demo visitors land on Markets Overview. Prediction Accuracy is hidden in the demo (the owner's log is private). The About box links to the code on GitHub.
- DCF and Financials open on the selected stock only when it has 10-K data; otherwise AAPL (a fresh IPO such as ANT has no 10-K yet).
- Live price streams are capped at 4 per visitor and 200 in total.
- Accessibility: decorative nav emoji are hidden from screen readers, the About dialog traps and restores focus, keyboard focus is always visible.
- `og.png` compressed from 838 KB to 270 KB. Removed the committed `srv.log`, an unreachable THE WEB branch in `setTab`, and stale README text ($10,000 accounts, `cd stock-hub`).

### Two-server deploy modes (2026-11-19)
- `MODE=public` serves only the demo: no sign-in page, no Claude, owner-only API routes return 404. It keeps running the paper bots and THE WEB and answers the owner's bot, sync and desk routes only for requests carrying `DESK_TOKEN`.
- `MODE=local` is the owner desk on 127.0.0.1 with no password. It runs no bots or Spider and forwards their routes, sync and the desk store to `PUBLIC_URL` with `DESK_TOKEN`.
- Unset `MODE` keeps the existing sign-in behavior. Routing rules live in `deploy-mode-core.js` with tests in `tests/deploy-mode-core.test.js`.
- Rate limits, password lockouts and the Claude hourly cap use `True-Client-IP` / `CF-Connecting-IP` (set by Cloudflare in front of Render) or the socket address, never the client-supplied first `X-Forwarded-For` entry.
- Dockerfile uses Node 22 to match `engines`. Four tests that checked removed Home/Studio markup now check the current routing.

### Research trade updates and one-minute charts (2026-11-19)
- Prioritize the active Research ticker in the owner’s live stream. A valid regular-session trade can update an IPO quote without a previous close. Slower snapshots preserve newer trades.
- Update the Research price and its timestamp at most once per second as trades arrive. Use one-minute candles for the 1D Research view.

### ANT Research and extended-hours quotes (2026-11-19)
- Open ANT in its own Research view and start on the intraday chart. Reset the visible chart immediately on symbol changes and exclude zero-volume IPO placeholders from trade history.
- Label pre-market and after-hours prices with their New York timestamps. Keep the IPO offer separate and link to the auction indication while the first market quote is pending.

### Free ticker discovery and portfolio review (2026-11-19)
- Refresh the exchange ticker directory and SEC company names in the background and use them in the existing search. Type “new listings” to see symbols first detected in the last seven days. The first complete snapshot establishes a baseline for future changes.
- Calculate and preview dashboard holdings changes before saving them. Show shares, price and resulting average cost in a confirmation using the existing portfolio controls. An unavailable market price can be replaced by the owner's actual cost. Existing sync saves the confirmed changes.

### Anthropic IPO and Day Trader momentum (2026-11-19)
- Add Nasdaq-listed ANT to ticker search, the default watchlist and a Research shortcut. Show the official $83 IPO offer separately from the latest observed quote. Wait for a positive-volume regular-session candle before showing a debut market price.
- Add confirmed momentum to the main paper Day Trader alongside ETF reversals. Require aligned one- and five-minute moves plus either a qualified forecast or an observed five-minute move of at least 25 basis points. Rank candidates by target room after costs and recheck fixed brackets at the scheduled opening print. Use the existing Day allocation and desk controls.

### Main Day Trader ETF reversals (2026-11-18)
- Switch the main paper strategy to confirmed one-minute ETF reversals toward session VWAP. Preserve the original forecast for learning and the separate Volume Test.
- Require a sweep of a recent range, a separate confirmation, at least twice modeled round-trip cost in target room, and a fresh exact opening print. Recheck target room, fixed bracket, and paper allocation at the opening print.
- Give this Day-only paper strategy a bounded exception to the standard shared exposure caps, with $15 modeled risk per entry, $30 open or queued, and $60 committed in a session. Gross exposure and gross SPY beta are each capped at $3,000 for the allocation. Desk loss and volatility controls still apply. Preserve paper balances and position history.

### Day Trader volume experiment (2026-11-18)
- Run a separate paper experiment with a target of 1,000 completed intraday round trips on a full session. Reuse the one-minute scanner and rank the available forecasts by estimated edge, including forecasts below the main strategy's cost hurdle.
- Settle only observed post-decision opens and completed bars. Use up to $200 per order and $10,000 of gross paper exposure. Charge 5 basis points per side and a one-basis-point short entry allowance. Show fees, net paper P&L, and the number of completed trials that cleared the cost hurdle.

### Day Trader entry cadence (2026-11-18)
- Evaluate each new completed minute while a symbol is flat and has no entry queued. A separate observation remains scheduled for model scoring, with one unfinished research sample per symbol.
- Cap forward paper entries between learning samples at $15 of modeled stop risk. Report the extra forecasts and fills separately.
- Preserve open positions, queued risk-approved orders, learned weights, paper balances, modeled costs and desk limits across the state migration. Expire a missed entry independently of its research observation.

### Owner Strategy Lab and cash benchmark (2026-11-18)
- Independent forward paper books evaluate five-minute Day continuation/reversal and gap-filter ablation, Stage 2 Swing with and without timestamped SEC earnings confirmation, and fixed-hedge Quant pairs. The incumbent books remain the operational comparison.
- The lab records synchronized completed-session comparisons, doubled-cost sensitivity, SPY and a prior-observation cash benchmark using FRED DGS3MO with a U.S. Treasury par-yield fallback. The cash hurdle is a comparison series and adds no interest to the paper ledgers.
- Pairs require a recorded borrow estimate and an eligible opening print for both legs. The owner interface records the evidence source and timestamp. Original research and trader sources appear under the owner-only notes.

### Shared paper desk risk (2026-11-18)
- The combined paper desk now uses synchronized position marks and a persistent session reference/high-water mark. New risk is scaled at a $400 daily loss, stopped for the session at $650, and locked at a $1,000 peak drawdown pending owner review.
- Paper entry sizing uses aggregate stop risk, estimated SPY beta and per-strategy dollar budgets. Reducing orders remain eligible. The current Quant allocator uses a labeled 2% adverse-price scenario plus costs because its legacy positions have no individual stops.
- Owner controls live on AI Lab → AI vs S&P 500, with one dashboard showing the active reference, marked equity, exposure, and any risk lock.

### AI vs S&P 500: top hero and Three-Trader leaderboard removed from the page (2026-11-18, owner's request)
- Removed the `#apHero` readout and the `#apLb` Three-Trader Challenge leaderboard (markup, CSS, `apLeaderboard`/`heroRender`/`lbRender`). The tab now opens on the trader switcher.
- Kept server-side: `/api/pub/leaderboard`, `competition-core` (`windowStats` with `spxProfit`/`edge`, `combine`) and their tests, in case the UI comes back.

### Day Trader forecast horizon (2026-11-18)
- Model, research scoring and the paper holding clock use the same ten-minute window. Score the originally issued prediction only after its scheduled outcome is available. History and account equity carry over, and training starts fresh for the new window.
- Keep the modeled round-trip costs, buffer and exposure limits. Require the whole window to fit before the regular or early close. Settle stops, targets and time exits from completed bars, with a conservative first-fresh-open exit after an actual data gap.
- Show the strongest forecast against its cost threshold and distinguish qualified, queued, vetoed, expired and filled entries. Use Block's `XYZ` ticker in the scanner and sector lookup.

### Paper execution audit and capital reset (2026-11-17)
- Swing uses prior-session daily indicators and fills queued orders against a fresh, later print with a 7.5 bp adverse allowance.
- Day fills strictly after the decision at a scheduled completed minute's open. Missing bars expire, ambiguous stop/target bars take the stop first, and the model scores the corresponding open-to-close return. New fills use 5 bp per side plus 1 bp for short entries.
- Quant freezes share orders using finalized daily inputs, fills against the following session's opening data, and accounts for entry and exit costs in closed-trade P&L.
- Backtest Lab values positions using carried marks while requiring observed completed bars for fills. Rebalances with unavailable prices expire after five benchmark sessions, and closed-trade P&L includes both legs' costs.
- The three deployed paper accounts restart at $30,000 under a new reset marker and archive their earlier trades. Market data quotes and modeled fills cannot establish actual broker slippage.

### Phase 0 — audit
- `CLAUDE.md`, `docs/ARCH-MAP.md` (concise map). Existing `docs/ARCHITECTURE.md` = feature-ownership rules.
- Already present (extend, don't rebuild): Quant Lab strategy tournament + walk-forward backtests, Intelligence Studio browser alerts, Spider research memory (versioned discoveries, sources, fact/interpretation, timelines, export/import), knowledge graph `/api/web/graph`, command palette `#cmd` (search only), military-green theme.

### Phase 1 — Home (personalized landing page)
- `server.js`: owner-only `/api/desk` doc store (`deskRoute`, `DESK_KEYS` allowlist, 800 KB cap, timestamp validation, 409 on stale write, `?force=1`).
- `public/desk-store.js`: `window.MDDesk` — sections in localStorage + debounced server mirror + pull/adopt newer + export/import. Visitors: memory only.
- `public/home-core.js` (pure): `summarize` (merged lots, unpriced excluded, unrealized vs day), `exposureShift`, `risk` (hypothetical 1Y, today's shares, vs benchmark), `briefing` (sourced+timestamped only, relevance + reasons, dedupe, new-since-last-visit), `priorities`, layout model.
- `public/home.js` + `home.css`: widgets (priorities, briefing, portfolio, allocation, risk, catalysts); drag/drop + ↑/↓ keyboard, resize 1–3 cols, hide/restore, named layouts, reset, portfolio picker, compact/expanded, export/import personal data. Owner lands on `#home`; demo still lands on News.
- `index.html`: Home nav group/tab, `setTab` hook, quote/news refresh hooks, scripts/CSS.
- Limits/benchmark read from `MDDesk.get("dna")` when Phase 2 exists (`maxPosition`, `maxSector`, `benchmark`).

Tests: `tests/home-core.test.js`, `tests/desk.test.js` (incl. privacy: 401 for visitor/forged cookie). `npm test` → 132 pass. Browser smoke (Playwright + local Chrome, `/tmp/smoke.py` not committed): render, persistence across reload, server copy, demo mode, mobile layout.

### Day trader — self-learning brain (AI vs S&P 500)
- Same pace as before (every stock, every minute, ~38,800 trades/day), but the side and size now come from `daytrade-brain.js` (pure, tested in `tests/daybrain.test.js`): 18 features — chart (1/5/15-min momentum, VWAP distance, EMA trend, order flow, per-stock autocorrelation, sweeps/gap-and-go via `daytrade-core.js`, patterns), tape (beta-adjusted RS vs SPY, SPY last minute × beta, breadth), and the rest of the site (News/earnings/analysts/Financials health grade, Spider `signal(sym,{trader:true})`, swing-bot score percentile `apScoreOf`, Quant trader ranking + regime, sector ETF vs SPY, Macro page yield curve/Sahm, VIX).
- Online linear forecaster: Huber error, one RMSprop step per minute on the averaged gradient, L2 pull toward starting weights. Prequential scorecard (hit rate, IC) → `/api/daytrader` `model`, shown as "🧠 The forecast model" card.
- Sizing by edge after costs (0.15×–2× a slice), half size into earnings / after −3% day, portfolio guard: gross ≤ 4×, |net| ≤ 1.5× (0.75× under stress). Brain persists in the DT doc and survives busts.
- Offline replay (synthetic 100 stocks × 390 min): 38,800 trades, ~3.5 ms per minute of decisions.

### All bots reset to $30,000 (2026-11-16)
- `BOT_RESET_ID` in server.js: on the first start with a new id, the swing bot, day trader and Quant trader each archive the old run (test-run history; Quant gets a `runs` list) and restart at $30,000 together. Backups from before the reset are refused by `apRestore`/`dtRestore`. Swing bust line is now $3,000 (still a 90% loss). `QT_START` = 30000.

### Home: trading bots replace Daily priorities (2026-11-16)
- `priorities` removed (core, widget, CSS, test). New top widget `trading` ("AI vs S&P 500 · trading bots"): swing, day and Quant bots — value, return, the S&P over each bot's own run, lead in $, combined total — from `/api/pub/botslive` (now includes Quant + run/trades/hit-rate extras), polled every 10 s while Home is visible. Pure `botBoard()` in home-core (tested). Saved layouts get the new widget on top; clicking a bot opens it on AI vs S&P 500.
- "Strategy drawdown" / "thesis contradiction" priorities from Known limitations no longer apply.

### Day trader leverage raised to 10× (2026-11-16, owner's choice: same $30,000, higher risk)
- `DT_LEV = 10` (gross cap; was 6×, before that 4×, above a real broker's 4× PDT limit — labeled on the page), slice = 0.75 × DT_LEV × equity ÷ stocks, `DT_NET = 3.75` net cap (half under stress).

### Day trader: evidence first (2026-11-16, owner: "quick profits backed by news and earnings")
- `evidenceTilt()` in daytrade-brain.js (tested): evidence = research lean (news/earnings/analysts/health) + ½ Spider. |e| ≥ 0.4 picks the side when the forecast is weak; agreeing evidence ×(1+1.5|e|) up to 2.5×, opposing down to 0.25×. Earnings-due half size only when unbacked. Trade log says "backed by: …".

### Day trader: Quant Lab factor analysis (2026-11-16)
- `quantScores()` in daytrade-brain.js (tested, qmath.js math): daily cross-sectional z-scores for all 100 stocks — 12-1 momentum, residual momentum vs SPY (beta-adjusted), 3-month momentum, low vol, 200-day trend, 5-day reversal, 6-month Sharpe. The `quant` feature = 65% factors + 35% Quant trader ranking (where covered); also +0.3 into the evidence tilt. `/api/daytrader` `quantFactors` → "📐 Quant factor analysis" card.

### Zweig put/call ratio for all three bots (2026-11-16)
- `putcall-core.js` (UMD, tested in `tests/putcall.test.js`): Marty Zweig's contrarian reading — more puts than usual = crowd bearish = **bullish**; more calls = crowd bullish = **bearish**. 10-day average of the Cboe EQUITY put/call ratio, ranked against its own history (≥60 days, up to a year; fixed bands before that). A turn back from an extreme = BUY/SELL signal. Score −1…+1 (+ = bullish).
- server.js: daily Cboe market statistics (free), backfilled ~40 days per 30-min run up to a year, persisted (Upstash or tmp, key `pft:putcall:v1`). Today's figure is marked provisional. Fallback only when Cboe has <10 days: labeled proxy from Yahoo option-chain volume (10 mega-caps, nearest expiry). No data → no tilt.
- Swing bot: `exposureTilt` — fear + S&P below 200-day → up to 95% invested (not 80%); euphoria in an uptrend → up to 15% cash; never overrides defense mode. Buy reasons mention a BUY signal. Quant trader: `decide(px, {putcall})` nudges the equity sleeve ±10% (not in risk-off), shown in the trade reason. Day trader: ±0.25 added to the market lean.
- Public `/api/pub/putcall` → "Put/call ratio · Marty Zweig's contrarian gauge" card on AI vs S&P 500 (10-day avg, zone, crowd vs contrarian read, signal, chart, how each bot uses it, source).
- Not verified against live Cboe from the dev sandbox (no network): check the card after deploy; if it says unavailable, Cboe is blocking Render and the proxy takes over after 10 trading days.

### Three-Trader Challenge — Phase 1 audit + Phase 2 reliability (2026-11-16)
- Audit (live data, Nov 16 after the $30k reset): day trader 16,315 trades, −$1,293, of which modeled costs $1,234 (≈ flat before costs); avg forecast 0.034 ATR vs round-trip cost ≈ 0.083 (long) / 0.167 (short) ATR. Swing bot: a single-stock headline ("Helus Pharma stock tumbles 21%") tripped market defense mode 10 min after buying; rank sells within 1–4 h. Quant: one day, tracking the market.
- `risk-core.js` (tested, `tests/risk-core.test.js`): market-wide swan filter, stale-quote check, Alex's net-edge qualification rule, daily loss limit, expectancy with 95% interval, swing rank-exit rule, strategy-version check, data-gap minutes.
- Strategy registry `STRATS` in server.js (Alex `alex-intraday` v2, Sarah `sarah-swing` v2, Daniel `daniel-macro-quant` v2). A version change archives the run (full records) to `pft:archive:v1:<bot>` (Upstash list + tmp file) and starts a new $30,000 run. Busts archive too (swing no longer wipes trades). Public `/api/pub/archive?bot=`, `/api/pub/strategies`.
- Alex v2: trades only when |forecast| > round-trip costs + 50% buffer; 1 bp/side costs + 1 bp borrow; 0.25% risk per trade, ≤0.5× equity per position, 4× gross / 2× net; 1% daily loss halt; evidence can veto/shrink only; gaps > 5 min close trades at the reconnect price, only the newest bar can open; 5,000-record log; daily aggregates; research scorecard (all forecasts vs qualified, net of costs, in ATR) on the page.
- Sarah v2: rank sells/swaps only at the opening re-score after ≥2 days held; no trades/stops on quotes older than 15 min in session.
- "Order flow" relabeled "candle pressure (OHLC proxy)".
- Next (directive phases 3–8): central risk engine across bots, walk-forward validation + research registry for each strategy, Daniel's macro (FRED/ALFRED vintages) model vs simple baselines, Sarah's setup scoring trained out of sample, competition leaderboard + Investment Committee view, trader profiles/portraits, trade replay.

### Three-Trader Challenge leaderboard (2026-11-16)
- `competition-core.js` (tested): same-window stats per trader (profit, return, S&P and alpha over identical dates, max drawdown, vol, Sharpe/Sortino ≥20 days, annualized/Calmar ≥60 days, t-stat vs S&P), ranking by net profit, 20% drawdown limit → ineligible.
- `/api/pub/leaderboard` + cards at the top of AI vs S&P 500 (Alex/Daniel/Sarah, initials as portraits, period switch Today/Week/Month/Quarter/Lifetime, expectancy with 95% range, costs, exposure, latest decision); clicking a card opens that bot.

### Fin 370 ratio indicators (2026-11-16, owner's course units 6–9)
- `ratio-core.js` (tested against the Unit 6 Sage Inc. DuPont workbook): profitability (gross/operating/net margin, ROE, 3-step DuPont), leverage (D/E, D/A, A/E, LT debt/capital — total liabilities as "debt", as in the units), efficiency (AR/inventory/asset turnover on average balances, DSO/DIO/DPO, cash conversion cycle), valuation (P/E, P/S, P/B, PEG, P/CF, EV/EBITDA, dividend yield). `score()` = 75% rank vs peers scored at the same time + 25% better/worse than the prior year, per family, −1…+1; needs ≥ 8 peers.
- SEC tags added: `payables` (AccountsPayableCurrent…), `dividends` (PaymentsOfDividends…).
- Sarah v3: +0.08 × ratio score in the ranking; buy reasons cite the strongest/weakest ratio. Daniel v3: +0.25 × ratio score in the stock ranking (ETFs 0). Both weights are fixed priors, labeled in STRATS, to be tested out of sample. Alex unchanged (annual ratios have no 1-minute signal).
- Leaderboard portraits removed at the owner's request (2026-11-17).

### Coach agent + chart read (2026-11-24)
- `public/coach-core.js` (UMD, tests/coach-core.test.js): rule-based chart read (support/resistance from clustered pivots, 20/50/200-day averages, RSI 14, 3-month momentum, 60-day trend → Buy/Hold/Sell with a stop under support and target at resistance), journal review of each bot's last 20 closed trades (win rate, profit factor, recurring mistakes, up to 3 rules), and a hypothetical −20% market test (1-year beta to SPY, >20% positions, pairs correlated ≥0.80, stock held by several bots, inverse-fund hedge and trims).
- `/api/coach` (owner-only, remote route, in HQ_API): built on the bot server from the bots' books and Yahoo daily closes, cached 2 hours. Missing history is reported, never estimated. The Coach never trades.
- Bot HQ: seventh desk "COACH" in the agent room; its page shows To fix, journals, the −20% test and chart reads. `#bot/<id>` deep links.
- Market Desk Research → Why (bots): a "Chart read" card at the top (coach-core in the lazy `team` group, adjusted closes via MD.hist).
- Tests updated for the owner's removal of the public demo (sign-in only; integrity/article routes are owner-only) and a spider retry test that depended on today's date.

### Bot HQ trading floor (2026-11-24)
- Agent room redrawn as a trading floor: a status strip (paper equity, since start, open positions, fills, regime, risk desk, Coach flags, spider), a video wall with every main bot's return curve and a scrolling holdings board, an LED ticker of holdings with P&L, the Coach's to-fix list on the wall, three angled monitors per desk with each agent's real data (equity, positions P&L, vs S&P 500; spider findings; lab returns; risk gauges; Coach counts), name plates with returns, chairs and headsets, data packets from the spider. Screens with no data say NO DATA.

### My Trader (2026-11-24)
- The owner's own $30,000 paper account on "Trading bots vs. the S&P 500" (4th card, `public/my-trader.js`). Rules in `my-trader-core.js` (tests/my-trader-core.test.js): fills at a quote ≤3 min old during regular hours, otherwise at the first fresh quote stamped after the order; 7.5 bps modeled cost per side (same as the swing bot); long only, no margin/shorting; fractional shares for dollar orders; waiting orders cancellable.
- Server: `/api/mytrader` (view), `/api/mytrader/order`, `/api/mytrader/cancel`, owner-only remote routes on the bot server; state in Upstash (`my-trader-v1`) when configured; a one-minute tick fills waiting orders and records one equity point per day plus intraday points.
- Leaderboard (`/api/pub/leaderboard`) ranks "My Trader" beside the bots once it trades; the bots' combined total vs the S&P excludes it. The comparison chart adds "You".

### My Trader: shorting + cleaner ticket (2026-11-24)
- Actions Buy / Sell / Short / Cover. Each short sets aside 2× its value in cash (proceeds + the same again), so shorts can't exceed the account; modeled 3%/yr borrow fee charged daily; automatic buy-back if a short rises 50% above entry. Dividends owed and hard-to-borrow fees aren't modeled (stated on the page).
- The trade ticket now sits inside the scoreboard, directly under the four trader cards and the you-vs-S&P result; it shows what you hold in the typed ticker and your free cash. Holdings table has a Long/Short column.

### My Trader: broker-style ticket (2026-11-24)
- Modeled on Schwab's All-in-One Trade Ticket and Robinhood's review flow: symbol → market data appears beside the ticket (quote, day and 52-week ranges, volume, bid/ask, market cap, P/E, EPS, dividend, beta, analysts and target, next earnings, short interest, growth/margin, company summary, link to full research), actions that match what you hold (Buy / Sell short; Sell / Sell all / Buy more; Buy to cover / Cover all / Short more), live "Estimated cost/proceeds", then Review order → Place order.
- `public/order-preview-core.js` (tests/order-preview-core.test.js) computes the estimate with the same rules as my-trader-core.js. Holdings rows have Sell / Buy to cover buttons that fill the ticket.

## Next
- **Phase 2 — Investor DNA**: new `dna` desk section + profiles; form page (probably under Portfolio group); wire into Home (limits, benchmark, sector interests → briefing reasons), news-intel For-you weights, Spider `/api/web/context` priorities. Suggested-preference approvals (never auto-apply).
- Then 3 (thesis tracking on top of Spider memory), 4 (analyst: deterministic mode first), 5 (extend Quant Lab tournament), 6 (extend `/api/web/graph`), 7 (workspaces + extend `#cmd` palette), 8, 9, 10 (extend Studio alerts), 11 (purge leftover orange e.g. Ask Claude FAB `--claude`), 12–13.

## Known limitations
- Without Upstash keys, `/api/desk` lives in Render's temp folder (wiped on redeploy); localStorage copy + Export cover that.
- Briefing "since last visit" uses the previous session ≥30 min old, per browser profile (synced via desk doc).
- "Strategy drawdown" and "thesis contradiction" priorities wait for Phases 3/5.

### Gemini in the Coach chat + Research Assistant (2026-11-25)
- Coach chat: Gemini gets a 4096-token budget (thinking models spend tokens before answering), JSON replies are read even inside code fences, and greetings/questions the rules don't recognise go to Gemini instead of the help text. Parse failures show in `ai.lastError`.
- Research Assistant (`/api/web/ask`, runs on the public server): when `GEMINI_API_KEY` is set and Claude isn't requested, Gemini writes the answer from the Spider's numbered evidence (cites [n]). With no matching research it answers in plain English but is told not to state prices, figures or news. The UI labels which model wrote the answer. Falls back to the rules answer on any error. When a free model is busy (503/429) the call tries up to two backup flash models first.

### Pre-market / after-hours everywhere (2026-11-25)
- Fix: pre-market change is now measured from yesterday's close (before the open, Yahoo's chartPreviousClose is the close *before* that, which made e.g. NVDA show −10.9% instead of −5.3%).
- `MDInstruments.extendedNow(q, now)` (tested): before the open → latest pre-market print, after the close → latest after-hours print, in session → nothing. Stocks/ETFs only; futures, crypto and FX already quote around the clock.
- Charts: 1D and 5D (main chart and Research) now include pre-market and after-hours candles (`/api/history?...&ext=1`, faded candles + orange volume outside 9:30–4:00); the 1D baseline before the open is yesterday's close. Bots keep regular-session data.
- Shown in: watchlist cards, ticker tape, quote tables (new sortable "Pre / after hrs" column), chart title, mini charts, Markets tables, portfolio (value and $ move at the extended price), Claude Predictor cards, head-to-head, Cmd+K, My Trader, the news reader, Ask Claude context. Research page already had it.

### Pre-Market Desk agent (2026-11-25)
- `premarket-core.js` (tested) + runner in server.js: every 5 min from 6:00–9:30 AM and 4:00–5:00 PM ET on trading days it reads real extended-hours prints for every bot holding, the swing bot's opening plan and the day trader's universe.
- What the bots do with it: holding alerts (under stop / 5%+ gap, with $ impact); swing bot skips NEW buys in 5%+ gappers for the first 30 min after the open; day trader scans the biggest gappers first; swing plan orders are tagged with their pre-market price; the Coach chat (Gemini) sees the pre-market summary.
- `/api/premarket` (owner-only; proxied from the laptop and Bot HQ). Bot HQ → Coach page shows the Pre-Market Desk card.
- No paper fills happen in extended hours (thin quotes, wide spreads); fills stay in the regular session.

### Owner site on Render (2026-11-25)
- `MODE=public` + `SITE_PASSWORD` = owner site (`DEPLOY.ownerSite`): the full desk at `/` and Bot HQ at `/hq` behind the password (scrypt cookie, 8 tries / 15 min lockout), so the website works with the laptop off. The laptop desk keeps working through DESK_TOKEN. Without SITE_PASSWORD the public server is unchanged (bots-only, 404 everywhere else). Tested in deploy-mode-core and by a local smoke run.
- Free-plan note: awake 6 AM–5 PM ET weekdays (self-ping); outside that the first visit wakes it in about a minute.
- Before the open the pre-market trade IS the main number (`MDInstruments.premarketView`, applied in `mergeQuotes`): price, % change from yesterday's close, portfolio value and Today P&L, tape, tables, charts' titles, Research head. A "Pre-market · close $X" note marks it; yesterday's close/day change are kept. Stocks with no pre-market trade, futures and crypto are unchanged. At 9:30 regular numbers take over. Bots' server-side prices are unaffected.
- Chart fixes: axis labels in New York time (`ET_TICK` tickMarkFormatter; lightweight-charts labelled the axis in UTC, so 9:33 AM read "14:33"); 1D = the last 24 hours of 1-minute bars incl. pre-market/after-hours (server fetches 5d and trims, `range:"24h"`); 1D baseline stays at yesterday's close when the pre-market price is the main price; no stray "0" volume tag on the price axis.

### System Doctor (2026-11-25)
- `doctor-core.js` (tested) + runner in server.js, every 10 min Mon–Fri 6 AM–5 PM ET: checks SPY/AAPL/NVDA quotes (freshness, pre-market % measured from yesterday's close), the SPY 1D chart (24 h coverage, order, extended bars marked, freshness), bot loops (swing/day stalls, Pre-Market Desk), bot error bursts, server 5xx bursts per route (recorded in `send()`), the owner's browser errors (`public/doctor-client.js` → `/api/doctor/report`), and Gemini errors.
- Heals on its own: clear stale quote/chart caches, restart a stalled bot loop (only after 15 min inside one tick, so ticks never overlap), re-run the Pre-Market Desk, re-pick the Gemini model. Code-level bugs are listed in Bot HQ → Coach → System Doctor and, with `GITHUB_TOKEN` (fine-grained, Issues: write) on Render, filed once each as GitHub issues labelled `doctor` (max 6/day) for the scheduled fixer.
- `/api/doctor` (owner/token only), `/api/doctor/report` (owner/token; HQ write route).
- Faster AI replies: Gemini answers with low/no "thinking" (`thinkingFor`: 2.5 → budget 0, 3+ → level "low"; a model that rejects it is remembered and asked without). Coach chat: clear instructions are handled by the rules instantly; anything else is ONE Gemini call that classifies and answers (`reply` in COACH_SCHEMA) instead of two. "typing…" bubble in the Coach chat. Research Assistant: Enter sends, Shift+Enter = new line (Coach chat and Ask Claude already sent on Enter).

### Agent work hours (2026-11-25)
- `onDuty()` in server.js (= `DM.awakeWindow()`, Mon–Fri 6:00 AM–5:00 PM ET; `ALWAYS_ON=1`/AP_TEST lift it) gates every background agent on the server: swing, day, quant ticks, Coach 2-hour review, predictions refresh, strategy lab, risk desk, best-buys, Spider research (`workHours` dep: off duty only owner-pressed jobs run; tested). Pre-Market Desk and System Doctor were already inside these hours. Owner-pressed actions run any time. `/api/health` reports `duty`; Bot HQ's bots pill says on/off duty with the hours.

### Google Cloud hosting option (2026-11-26)
- Render's free hours ran out on Nov 26 (four services shared 750 h). `deploy/google-cloud.sh` (run in Google Cloud Shell) puts the public server on Google's free e2-micro VM: Node 22 + Caddy HTTPS on `<ip>.sslip.io`, `MODE=public` with secrets typed once into VM metadata, 1 GB swap + `--max-old-space-size=640`, `True-Client-IP` set by Caddy for rate limits/lockouts, and a 5-minute `git pull` timer as auto-deploy. Only one host may run the bots: suspend Render once Google is live, and point the laptop's PUBLIC_URL at the new address.

### Desk traders: four paper traders per desk (2026-12-21, owner's request)
- Supersedes the 2026-12-02 "one strategy per bot" decision for the page as a whole. The three main traders are unchanged: same accounts, history, strategy menu. Nine new $30,000 paper accounts run beside them (three per desk), saved under `desk-traders-v1`.
- `desk-traders-core.js` (rules, published results, caveats, source links), `desk-traders-runner.js` (books, fills, schedule), `desk-traders-replay.js` (weekly replay of the six daily traders). Tests: `tests/desk-traders.test.js`.
- Day: VWAP trend, noise-band breakout, last half-hour. Swing: Double 7s, weak-close reversal, all-time-high breakout. Quant: Bold Allocation (BAA-G4), Hybrid Allocation (HAA), sector trend.
- Daily traders plan after the close (or before the next open if the server was off) and fill at the 9:30 print. Day traders fill at the open of a bar that starts after the decision and end flat. No price → no fill.
- Our additions, not in the papers: half size at a 10% drawdown, quarter at 20%, day traders stop after losing 3% in a session, the VWAP trader checks every 5 minutes. They are outside the shared desk-risk limits and the global review gate.
- `/api/desk-traders?desk=` (owner-only, forwarded from the laptop desk). UI: `public/desk-traders.js` / `.css`, on Bots vs S&P 500 under the Swing / Day / Quant tabs and in the Trade Desk bot panel.
- Not verified from the dev sandbox (no market-data access): live Yahoo feeds and the first real replay. Check both after the first session.

### Session labels follow the 23-hour day (2026-12-23)
- `MDInstruments.usSession()` (instruments-core.js) is the one session clock for page labels, with the holiday and 1 PM close list the server also uses. Pre-market, after-hours and overnight show green as "Open · <session> until <time>" on the Trade Desk, Research, the header and the NYSE page. Overnight without Robinhood prices says so.

### Trading-hours page and overnight order rules (2026-12-23)
- `public/market-hours.html` (public): the 23-hour day explained, with sources. The part between START and END can be pasted into any page. Linked from the Heatmap, the Trade Desk status and the order ticket.
- My Trader overnight (9 PM-4 AM): limit orders only (others wait for 4 AM), no fills outside the 20% band (`nightBand`), stop losses act from 4 AM, take profits still work. Nothing fills in the 8-9 PM pause. Not modelled: wider bands for leveraged ETFs, exchanges cancelling unfilled night orders near 4 AM (ours keep waiting).

### Bot HQ opens on the globe (2026-12-24)
- `/hq` starts on the globe (`#globe`). Clicking it opens `#inside`: the agent room on the left, the scoreboard on the right (stacked under 1100px). Old `#board` and `#room` links go there. Top left: MARKET DESK links to the website at every width, BOT HQ to the globe. Views use pushState, so the browser's Back button works.

### Bot HQ robots (2026-12-24)
- The cubicle room is gone. `#inside` is a full-page canvas with two groups of robots: every trading bot, and the heads. They send messages nonstop; each message is a line from that robot's own records (`C.robotLines`), and news from the last 10 minutes gets every other turn. Clicking a group or robot opens a panel (`sidePanel`) with what it did and why. `#board` is its own page again.
- The robots are 3D models (`tools/robots/robot.glsl`) rendered once by `node tools/robots/bake.js` into `public/robots/*.webp` (1.3 MB, 25 strips); `public/hq-robot.js` animates the pictures and draws eyes, chest screens and glow live. Never compile that shader in the page: it froze the browser. `bake.js sheet out.png` gives a quick look at every design.

### Market charts are green and red lines (2026-12-24)
- Overview, Stock Research and one-holding Portfolio charts open as a line: green above the start of the period, red below (1D: yesterday's close on Stock Research). Candles are still a button on Overview and Stock Research. Trade Desk and Practice a Past Day keep candles.

### Day trader's lost orders and FRED outages (2026-12-24)
- Issue #90: a cut-back size (quarter, half) rounded SPY/QQQ/DIA orders to 0 shares, and a one-share order was dropped when the fill was a cent worse. `wholeShares` / `fillShares` in `bot-size-core.js` keep one share, still under the desk's per-trade risk limit. Replay of Dec 18-24 at quarter size, 5-minute opening range: 1 of 18 signals filled before, 16 after. The quiet-bot report now says what stopped the orders (`dayWhy`).
- Issue #88: FRED is asked under the site's own name; the fed funds rate comes from the New York Fed first, FRED second, with a 10-minute wait after a failure. The report now includes the last error. Core PCE, GDP and credit spreads still need FRED (a free `FRED_API_KEY` if the live server stays refused).
