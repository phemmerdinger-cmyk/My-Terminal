// Overnight US stock prices from the owner's Robinhood account (2026-12-03). Robinhood's 24 Hour Market trades many US
// stocks and ETFs from 8 PM to 4 AM ET, Sunday night through Friday morning; the free feed (Yahoo) has nothing then.
// READ-ONLY: the server only ever calls Robinhood's market-data quotes endpoint with the owner's own login token. It never
// places, changes or cancels a Robinhood order; every trade on this site stays paper money.
// Robinhood has no official stock API, so this uses the same endpoints its website uses; it can stop working without notice.
// Pure functions (tested in tests/robinhood-core.test.js); server.js keeps the token and makes the requests.
"use strict";

const API = "https://api.robinhood.com";
const CLIENT_ID = "c82SH0WZOsabOXGP2sxqcj34FxkvfnWRZBKlBjFS"; // the public client id of Robinhood's own web app
const BATCH = 50, FRESH_MS = 15 * 60_000;
const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/;

// New York wall-clock parts for a time
function ny(t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { wd: p.weekday, min: +p.hour * 60 + +p.minute, day: `${p.year}-${p.month}-${p.day}` };
}
// the 24 Hour Market's overnight session: 8 PM–midnight Sun–Thu, and midnight–4 AM Mon–Fri (ET)
function inOvernight(t = Date.now()) {
  const { wd, min } = ny(t);
  if (min >= 20 * 60) return ["Sun", "Mon", "Tue", "Wed", "Thu"].includes(wd);
  if (min < 4 * 60) return ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(wd);
  return false;
}
// when the current overnight session started (8 PM ET of its first evening), or null outside it
function overnightStart(t = Date.now()) {
  if (!inOvernight(t)) return null;
  const { min } = ny(t), back = min >= 20 * 60 ? min - 20 * 60 : min + 4 * 60; // minutes since 8 PM
  return Math.floor(t / 60_000) * 60_000 - back * 60_000;
}

function quoteUrl(symbols) {
  const s = [...new Set(symbols.map((x) => String(x).toUpperCase()))].filter((x) => SYM.test(x)).slice(0, BATCH);
  return s.length ? `${API}/marketdata/quotes/?bounds=24_5&symbols=${encodeURIComponent(s.join(","))}` : null;
}
const num = (x) => { const n = Number(x); return Number.isFinite(n) && n > 0 ? n : null; };
const time = (x) => { const n = Date.parse(x); return Number.isFinite(n) ? n : null; };
// Robinhood quote JSON → { SYM: { price, marketTime, bid, ask, prevClose } } using the latest non-regular-session print
function parseQuotes(json) {
  const out = {};
  for (const r of (json && Array.isArray(json.results) ? json.results : [])) {
    if (!r || !r.symbol || r.state === "inactive" || r.trading_halted) continue;
    const price = num(r.last_non_reg_trade_price ?? r.last_extended_hours_trade_price), at = time(r.venue_last_non_reg_trade_time ?? r.updated_at);
    // the newest trade in any session: regular hours and extended / overnight hours are separate fields
    const reg = { price: num(r.last_trade_price), t: time(r.venue_last_trade_time) }, ext = { price: num(r.last_non_reg_trade_price), t: time(r.venue_last_non_reg_trade_time) };
    const last = [reg, ext].filter((x) => x.price != null && x.t != null).sort((a, b) => b.t - a.t)[0] || null;
    if (price == null || at == null) { if (last) out[r.symbol] = { price: null, marketTime: null, last }; continue; }
    out[r.symbol] = { last, price, marketTime: at, bid: num(r.bid_price), ask: num(r.ask_price), prevClose: num(r.adjusted_previous_close ?? r.previous_close) };
  }
  return out;
}
// The overnight print to show for a quote, or null: only inside the overnight session, only a trade made during it,
// change measured from the last regular close (refClose; Robinhood's previous close if the quote has none)
function overnightOf(rh, { now = Date.now(), refClose = null } = {}) {
  const start = overnightStart(now);
  if (!rh || start == null || !(rh.marketTime >= start) || rh.marketTime > now + 60_000) return null;
  const ref = num(refClose) ?? rh.prevClose, change = ref ? rh.price - ref : null;
  return { price: rh.price, marketTime: rh.marketTime, change, changePct: ref ? (change / ref) * 100 : null, fresh: now - rh.marketTime <= FRESH_MS,
    bid: rh.bid, ask: rh.ask, source: "Robinhood 24 Hour Market" };
}

// What the owner pastes: the JSON of robinhood.com's "web:auth_state" local-storage entry, or just the tokens.
// Returns { access, refresh, expiresAt } or null. Access tokens are JWT-like; refresh tokens are long opaque strings.
function parseLogin(raw, now = Date.now()) {
  let s = String(raw || "").trim(); if (!s || s.length > 20_000) return null;
  let j = null; try { j = JSON.parse(s); } catch {}
  if (j && typeof j === "object") {
    const a = j.access_token || j.accessToken || (j.auth && j.auth.access_token), r = j.refresh_token || j.refreshToken || (j.auth && j.auth.refresh_token);
    const exp = Number(j.expires_in || j.expiresIn) > 0 ? now + Number(j.expires_in || j.expiresIn) * 1000 : Number(j.expires_at || j.expiresAt) > 0 ? Number(j.expires_at || j.expiresAt) : null;
    return token(a) || token(r) ? { access: token(a), refresh: token(r), expiresAt: exp } : null;
  }
  s = s.replace(/^Bearer\s+/i, "");
  return token(s) ? { access: token(s), refresh: null, expiresAt: null } : null;
}
function token(x) { const s = String(x || "").trim(); return /^[A-Za-z0-9._\-]{20,4000}$/.test(s) ? s : null; }
// form body for swapping a refresh token for a new access token (Robinhood rotates the refresh token too)
function refreshForm(refresh, deviceToken) {
  const f = { grant_type: "refresh_token", refresh_token: refresh, client_id: CLIENT_ID, scope: "internal", expires_in: "86400" };
  if (deviceToken) f.device_token = deviceToken;
  return new URLSearchParams(f).toString();
}
const needsRefresh = (login, now = Date.now()) => !!(login && login.refresh && login.expiresAt && login.expiresAt - now < 30 * 60_000);

// ---- overnight candles: the free feed has no bars 8 PM–4 AM ET, so the server builds 1-minute bars from Robinhood
// last-trade prints it samples (every ~20 s) and, when Robinhood serves them, its own 5-minute 24-hour-market bars.
// bars: { [minuteSec]: {time,open,high,low,close} }. A print only counts once (same trade time = no new trade).
function addPrint(bars, rh, now = Date.now()) {
  if (!bars || !rh || !(rh.price > 0) || !Number.isFinite(rh.marketTime)) return false;
  const start = overnightStart(now); if (start == null || rh.marketTime < start || rh.marketTime > now + 60_000) return false;
  if (bars._last === rh.marketTime) return false;
  bars._last = rh.marketTime;
  const t = Math.floor(rh.marketTime / 60_000) * 60, b = bars[t], p = rh.price;
  if (!b) bars[t] = { time: t, open: p, high: p, low: p, close: p };
  else { b.high = Math.max(b.high, p); b.low = Math.min(b.low, p); b.close = p; }
  return true;
}
// Robinhood historicals JSON → bars inside overnight sessions (synthetic "interpolated" bars dropped)
function parseHistoricals(json) {
  const r = json && Array.isArray(json.results) ? json.results[0] : json, rows = r && Array.isArray(r.historicals) ? r.historicals : [];
  const out = [];
  for (const h of rows) {
    if (!h || h.interpolated) continue;
    const t = time(h.begins_at), o = num(h.open_price), hi = num(h.high_price), lo = num(h.low_price), c = num(h.close_price);
    if (t == null || [o, hi, lo, c].some((x) => x == null) || !inOvernight(t)) continue;
    out.push({ time: Math.floor(t / 1000), open: o, high: hi, low: lo, close: c, volume: Number(h.volume) || 0 });
  }
  return out;
}
const histUrl = (sym) => (SYM.test(sym) ? `${API}/marketdata/historicals/?symbols=${encodeURIComponent(sym)}&interval=5minute&span=day&bounds=24_5` : null);
// Add overnight bars to a chart: group them into the chart's bar length, skip any time the chart already has,
// mark them ext:"night". On 5-minute and longer charts Robinhood's own bars win; sampled minute bars fill after them.
function mergeNight(candles, { minuteBars = [], histBars = [], intervalSec = 60 } = {}) {
  const have = new Set(candles.map((c) => c.time)), last = candles.length ? candles[candles.length - 1].time : 0;
  const bucket = (t) => Math.floor(t / intervalSec) * intervalSec, out = new Map();
  const put = (b, src) => {
    const t = bucket(b.time); if (have.has(t) || t < last - 86400) return;
    const o = out.get(t);
    if (!o) { out.set(t, { time: t, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0, ext: "night", src, f: b.time, l: b.time }); return; }
    if (o.src !== src) return;
    o.high = Math.max(o.high, b.high); o.low = Math.min(o.low, b.low); o.volume += b.volume || 0;
    if (b.time < o.f) { o.open = b.open; o.f = b.time; }
    if (b.time >= o.l) { o.close = b.close; o.l = b.time; }
  };
  if (intervalSec >= 300) for (const b of histBars) put(b, "rh5"); // a 1-minute chart only uses true 1-minute bars
  const fromHist = new Set(out.keys());
  for (const b of minuteBars) if (!fromHist.has(bucket(b.time))) put(b, "rh1");
  const night = [...out.values()].map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, ext: "night" }));
  return night.length ? [...candles, ...night].sort((a, b) => a.time - b.time) : candles;
}

module.exports = { addPrint, parseHistoricals, histUrl, mergeNight, API, CLIENT_ID, BATCH, FRESH_MS, inOvernight, overnightStart, quoteUrl, parseQuotes, overnightOf, parseLogin, refreshForm, needsRefresh };
