# Architecture map (concise)

**Runtime:** single Node 22 process (`server.js`, no deps) on Render free tier; serves `public/` statically (gzip+etag) and JSON APIs. Tests in `tests/` (node:test), CI in `.github/workflows/tests.yml`; `keep-warm.yml` pings ~7AM–11PM ET.

## Server (`server.js`)
| Area | Where |
|---|---|
| Deploy mode | `deploy-mode-core.js` → `DEPLOY` (MODE unset / `public` / `local`); `DM.access()` decides serve / proxy / 404 for each `/api/*`; `proxyToPublic()` forwards bot, sync and desk routes in local mode |
| Auth | `isOwner(req)` (scrypt cookie `md_owner`), `PUBLIC_API` set ≈ line 821; `handle()` ≈ 3011 rejects non-public `/api/*` for visitors |
| Quotes / history / news / earnings / financials | `/api/quotes`, `/api/history`, `/api/pub/hist`, `/api/news` (6 sources + Official incl. SEC 8-Ks), `/api/earnings`, `/api/financials` |
| Ask Claude | budgeted, password-gated (`/api/ask`); `x-api-cost` header → client budget chip |
| Bot HQ work | `desk-work-core.js` schedules recurring assignments on the bot host. `/api/hq/desk-work` serves the owner the latest results and check times. Paper strategy runners control order execution. |
| Sync | `/api/sync?code=` (Upstash or temp dir) — client `SYNC_KEYS` in index.html |
| THE WEB / Spider | `webRoute` → `/api/web/*` (status, discoveries, briefings, graph, timeline, control, export/import, ask) backed by `web/spider.js` + `web/store.js` (`createStore`: Upstash if `UPSTASH_REDIS_REST_URL/TOKEN`, else tmp) |
| Desk (new, Phase 1) | `/api/desk` owner-only doc store for personal data (layouts, DNA, theses, journal…) via `createStore` prefix `pft:desk:v1:` |
| Toughness test | `robustness-core.js` (replay, ±20% settings, 2× costs, later-period, Monte Carlo, live-record gate); weekly in `strategy-lab.js` (`s.robust`, pauses failing lab bots) and `qtPlan` (`QT.robust`, info only) |
| Strategy Lab extra bots | `extra-bots-core.js` (pullback, sector rotation, earnings drift, insider buying rules) + `extra-bots-runner.js` (books, open fills), wired in `strategy-lab.js`; server passes `events` (Finnhub EPS surprises, spider insider findings) |
| News trader and portfolio bots | `auto-bots-core.js` (headline reading, stock ranking, 80/50/20 split), `auto-bots-runner.js` (books, fills, nightly review), `web/live-headlines.js` (feeds); `/api/auto-bots`, `/api/auto-bots/link`, `/api/auto-bots/returns`, `/api/latest-news` (owner-only); UI `public/auto-bots.js` (News and Portfolio pages), Bot HQ map in `public/hq.js` |
| Desk traders | `desk-traders-core.js` (nine published rule sets), `desk-traders-runner.js` (paper books, schedule, loss guards), `desk-traders-hours.js` (the 23-hour trading day, sessions, extended-hours rules), `desk-traders-replay.js` (weekly hypothetical replay); `/api/desk-traders`; panel in `public/desk-traders.js` |
| Multi-asset data | `public/instruments-core.js` (schema, classes, futures specs, formatting, market status, tick/multiplier), `market-data-core.js` (Yahoo gate, Coinbase/Binance.US/Frankfurter/FRED parsers, options chain); server `quote()` fallbacks, `instrumentView` `/api/instrument`, `/api/options`, Coinbase WebSocket (`cb*`) |
| Thesis tracker | `thesis-core.js` (swing bot: reasons recorded at each buy, sell when most are gone); sizing `RISK.volSize` in `risk-core.js` |
| Bot teamwork | `bot-teamwork-core.js` (pre-buy check, regime confirmation, post-mortems, earnings warning, defense decision, twin compare, morning brief); spider `marketStress`/`researchedAt`/`overnight`; `/api/why`, `/api/brief` (desk routes) |
| Paper bots | `putcall-core.js` (Zweig contrarian put/call, `/api/pub/putcall`), `daytrade-core.js` (setups), `daytrade-brain.js` (day trader's self-learning forecast + sizing), `quant-trader.js`, autopilot in server.js |
| Global paper books and review | `global-paper-core.js` holds session, review and strategy rules. `global-paper.js` runs one shared quote cycle and stores separate Swing, Day and Quant global balances. `server.js` applies the review gate to the U.S. runners and merges global fills and decisions into Trade Desk. |

## Client (`public/`)
| File | Role |
|---|---|
| `my-trader-core.js` / `public/my-trader.js` | My Trader: the owner's hand-traded $30,000 paper account (server `mtView`/`mtOrder`/`mtTick`, `/api/mytrader*`), shown on Bots vs S&P 500 and ranked on the leaderboard |
| `public/trade.html` / `trade.js` / `trade.css` / `trade-core.js` | Trade Desk (`/trade`, owner-only): chart, markets, order ticket and account panel use the same `/api/mytrader*` account. Layout in MDDesk `prefs.trade`. The Market Desk header opens Trade Desk. The left rail requests strategy checks through `/api/trade/bot/run` and uses the owner-only `/api/trade/bot/live` snapshot to show paper fills on the chart and bot decisions in a separate panel |
| `coach-core.js` | Coach agent rules: chart read, trade-journal review, −20% stress + hedge. Server `/api/coach` (coachView in server.js); Bot HQ Coach desk; Research → Why chart-read card (teamwork.js) |
| `yahoo-stream-core.js` | Decoder for Yahoo's live price stream; the socket lives in server.js (`ys`) beside Finnhub (`live`) and Coinbase (`cb`) |
| `tick-bars-core.js` | One- and ten-second bars, shared by server.js (`/api/ticks10?span=`) and `trade.js` |
| `levels-core.js` | `MDLevels`: support/resistance zones, volume by price, level breaks, suggested stop/target, buy/sell pressure (`trade.js`) |
| `trade-overlay.js` | Draws the zones and the draggable entry/stop/target/order lines over the Trade Desk chart |
| `desk-pages.js` | Screener, trade plan, calendar, workspace, typed commands, option depth and quarterly-change cards (rules in `screen-core.js`, `commands-core.js`) |
| `replay.js`, `replay-core.js` | Practice a Past Day (`/api/replay-day`) |
| `after-tax.js`, `../real-terms-core.js`, `../ftp-get.js` | Real short fees, bid and ask, splits, cash interest, taxes, the 1.5× comparison (`/api/after-tax`, `termsTick` in server.js) |
| `cost-core.js`, `../dividend-core.js` | What a fill costs; dividends for every paper account and the S&P 500 (`benchOf`, `divTick` in server.js) |
| `pf-tools.js`, `pf-tools-core.js` | My Portfolio: share of risk, target weights, return breakdown |
| `../options-depth-core.js` | Expected move, volatility history, quarterly change, Fed meeting dates (server) |
| `hq-robot.js`, `robots/*.webp`, `../tools/robots/` | The Bot HQ robots: live drawing, rendered pictures, and the 3D models and renderer that make them |
| `hq.html` / `hq.js` / `hq-core.js` (desk screens and walls: root `hq-screens-core.js` via `/api/hq/screens`) | Bot HQ, a separate site: desk port 3001 or `MODE=hq` service (`handleHq` in server.js); overview, every bot in depth, agent room, spider, risk & costs |
| `teamwork.js` | Morning brief pop-up (once a day + ☀ top-bar button) + Research "Why (bots)" card; lazy group `team` |
| `lazy-core.js` | `MDLazyCore.GROUPS` (quant / studio / web / team script lists) + `createLoader`; `window.MDLazy` in index.html loads a group when `setTab` opens a tool |
| `index.html` | Shell, all legacy pages inline. `NAV`/`TABS`/`setTab()` ≈ 1935–2105. Global state `S` (S.pfs portfolios, S.pfActive, S.wl, S.quotes, S.news, S.earn). `store` = localStorage (no-op for visitors). Helpers `api()`, `$`, `esc`, `fmt`, `pct`, `put()`. `riskStats()`, `pfcCombine()` portfolio math |
| `data.js` | `window.MD`: `hist`, `histDays`, `cached`, `earnings`, `macro`, `discoveries`, `sp500` |
| `fin.js`, `qmath.js` | finance formulas (FIN.*), quant math |
| `quant*.js`, `quant-lab.js` | Backtest lab (`QUANT.run`, saved runs `md_qb_runs`), Quant Lab (incl. a tournament) |
| `studio*.js` | Intelligence Studio: scenarios, research bridge, browser alerts (`md_studio_alerts_v1`) |
| `web*.js` | THE WEB page + moving Spider; `web-control.js` control center |
| `news-intel.js`, `reader.js` | For-you relevance ranking, in-site reader |
| `desk-extras.js` / `my-day-core.js` / `journal-core.js` / `nav-core.js` | My day (Overview), economic calendar (Macro), Decision Journal (Portfolio), grouped menu |
| `desk-store.js` (new) | `window.MDDesk` personal data store: localStorage + owner server copy + export/import |
| `home-core.js` / `home.js` / `home.css` (new) | Home (Phase 1) |
| `orange-theme.css` | Global military-green theme, loaded last |
