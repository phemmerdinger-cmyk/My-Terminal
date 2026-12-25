"use strict";
// Deploy modes: one codebase, two ways to run it.
//   MODE unset  — legacy: one server with the owner sign-in page and the public /demo (unchanged behavior).
//   MODE=public — the internet-facing server (Render). Only the demo. No sign-in page, and
//                 owner-only routes do not exist (404). It still runs the paper bots and THE WEB, and it
//                 answers the owner's bot/data routes only for requests carrying DESK_TOKEN.
//                 With SITE_PASSWORD set it is also the owner's website ("owner site"): the full desk at / and
//                 Bot HQ at /hq behind that password, so everything works with the owner's laptop off.
//   MODE=local  — the owner's desk on their own computer. Listens on 127.0.0.1 only, so no password is
//                 needed. Does not run the bots (the public server does); their routes and the owner's
//                 saved data are forwarded to PUBLIC_URL with DESK_TOKEN. It also serves Bot HQ as a separate
//                 site on HQ_PORT (default 3001), 127.0.0.1 only.
//   MODE=hq     — Bot HQ as its own website (e.g. a second Render service): only the bot control room and its
//                 read-only bot routes, behind the owner password (SITE_PASSWORD). Runs no bots; it reads them
//                 from PUBLIC_URL with DESK_TOKEN, like the desk.
const crypto = require("crypto");

const MODES = Object.freeze(["", "public", "local", "hq"]);
const MIN_TOKEN = 32;

// Routes whose state lives on the server that runs the bots: paper bots, desk risk, strategy lab,
// THE WEB, system health (reports on the bots), device sync and the owner's desk store.
const REMOTE_EXACT = new Set([
  "/api/autopilot", "/api/autopilot/restore", "/api/daytrader", "/api/daytrader/restore",
  "/api/quanttrader", "/api/quanttrader/run", "/api/why", "/api/brief", "/api/coach", "/api/coach/chat", "/api/premarket", "/api/doctor", "/api/doctor/report", "/api/ai/ask", "/api/mytrader", "/api/mytrader/order", "/api/mytrader/cancel", "/api/mytrader/brackets", "/api/ticks10", "/api/trade/strategy", "/api/robinhood", "/api/desk-risk", "/api/desk-risk/review",
  "/api/strategy-lab", "/api/strategy-lab/borrow", "/api/day-volume", "/api/desk-traders", "/api/auto-bots", "/api/auto-bots/link", "/api/auto-bots/returns", "/api/latest-news", "/api/system/health", "/api/sec-contact", "/api/fred-key", "/api/push", "/api/options-depth",
  "/api/trade/bot/run", "/api/trade/bot/live", "/api/hq/desk-work", "/api/hq/screens", "/api/doctor/github",
  "/api/pub/botslive", "/api/pub/archive", "/api/pub/leaderboard", "/api/pub/putcall", "/api/pub/strategies",
  "/api/sync", "/api/desk",
]);
const REMOTE_PREFIX = ["/api/web/"];
const isRemoteRoute = (p) => REMOTE_EXACT.has(p) || REMOTE_PREFIX.some((x) => String(p).startsWith(x));

function parseMode(env = {}) {
  const mode = String(env.MODE || "").trim().toLowerCase();
  if (!MODES.includes(mode)) throw new Error(`MODE must be "public", "local", "hq" or unset (got "${env.MODE}")`);
  const token = String(env.DESK_TOKEN || "");
  if (token && token.length < MIN_TOKEN) throw new Error(`DESK_TOKEN must be at least ${MIN_TOKEN} characters`);
  let publicUrl = String(env.PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (publicUrl) {
    let u; try { u = new URL(publicUrl); } catch { throw new Error("PUBLIC_URL must be a full URL, e.g. https://my-terminal.onrender.com"); }
    const loopback = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new Error("PUBLIC_URL must use https");
    publicUrl = u.origin;
  }
  return Object.freeze({
    mode, token, publicUrl,
    ownerSite: mode === "public" && !!String(env.SITE_PASSWORD || "").trim(), // the full site, behind the owner password
    runJobs: mode !== "local" && mode !== "hq", // only one server may trade the paper books and write their state
    host: mode === "local" ? "127.0.0.1" : undefined,
    remoteReady: (mode === "local" || mode === "hq") && !!publicUrl && !!token,
    hqPort: mode === "local" ? Number(env.HQ_PORT || 3001) || null : null,
  });
}

// Constant-time check of the x-desk-token header. False when no token is configured.
function tokenOk(header, token) {
  if (!token || typeof header !== "string" || !header) return false;
  const h = (s) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(h(header), h(token));
}

// What the server should do with an /api/ request: "serve", "proxy", "deny" (401) or "notfound" (404).
function access({ mode, path, owner = false, isPublic = false, token = false, ownerSite = false }) {
  if (mode === "local") return isRemoteRoute(path) ? "proxy" : "serve";
  if (mode === "public") {
    if (path === "/api/login") return ownerSite ? "serve" : "notfound"; // sign-in exists only when the owner site is on
    if (isPublic) return "serve";
    if (token && isRemoteRoute(path)) return "serve";
    if (ownerSite) return owner ? "serve" : "deny";
    return "notfound";
  }
  return owner || isPublic ? "serve" : "deny";
}

// Where a page request goes in each mode; null = serve normally.
function pageRedirect(mode, pathname, ownerSite = false) {
  if (mode === "public" && ownerSite) return pathname === "/hq/" ? "/hq" : null; // owner site: pages behave like the private site
  if (mode === "public") {
    if (pathname === "/ai-vs-sp500") return "/demo#aitrade";
    if (["/", "/index.html", "/login", "/logout", "/hq", "/hq/"].includes(pathname)) return "/demo";
  }
  if (mode === "local" && (pathname === "/login" || pathname === "/logout")) return "/";
  return null;
}

// The visitor's IP for rate limits and password lockouts. Render sits behind Cloudflare, which sets
// True-Client-IP / CF-Connecting-IP itself; X-Forwarded-For is only appended to by Render, so its first
// entry is whatever the client sent and must not be trusted. Without those headers, use the socket address.
function clientIp(headers = {}, remote = "") {
  for (const h of ["true-client-ip", "cf-connecting-ip"]) {
    const v = String(headers[h] || "").trim();
    if (v && v.length <= 64 && /^[0-9a-f:.]+$/i.test(v)) return v;
  }
  return String(remote || "?");
}

// ---- Bot HQ, the separate control-room site (MODE=hq, or the desk's second port)
// Read-only bot and spider routes the control room uses; everything else on that site doesn't exist.
const HQ_API = new Set(["/api/autopilot", "/api/daytrader", "/api/quanttrader", "/api/strategy-lab", "/api/desk-risk", "/api/brief", "/api/coach", "/api/coach/chat", "/api/premarket", "/api/doctor", "/api/doctor/report",
  "/api/web/status", "/api/web/signals", "/api/web/discoveries", "/api/system/health", "/api/hq/desk-work", "/api/hq/screens", "/api/doctor/github", "/api/desk-traders", "/api/auto-bots", "/api/auto-bots/returns", "/api/latest-news", "/api/robinhood", "/api/mytrader"]);
const HQ_WRITE = new Set(["/api/coach/chat", "/api/doctor/report"]);
const HQ_FILES = new Set(["/doctor-client.js", "/hq.js", "/hq-robot.js", "/hq-core.js", "/hq-rules.js", "/hq-favicon.svg"]);
function hqAccess({ path, method = "GET", owner = false, remote = true }) {
  if (path === "/api/login" || path === "/api/health") return "serve";
  // read-only, except the owner's chat with the Coach (its one write route)
  if (!HQ_API.has(path) || (method !== "GET" && !(method === "POST" && HQ_WRITE.has(path)))) return "notfound";
  if (!owner) return "deny";
  return remote ? "proxy" : "serve";
}
// { page } | { file } | { redirect } | { login } | { logout } | null (404)
function hqPage(pathname, owner) {
  if (pathname === "/" || pathname === "/index.html") return owner ? { page: "hq.html" } : { redirect: "/login" };
  if (pathname === "/login") return owner ? { redirect: "/" } : { login: true };
  if (pathname === "/logout") return { logout: true };
  if (HQ_FILES.has(pathname) || /^\/robots\/[a-z0-9-]+\.webp$/.test(pathname)) return { file: pathname };
  return null;
}

// Bot hours on the free host: Mon–Fri 6:00 AM – 5:00 PM New York time the server keeps itself awake (Render's free plan
// sleeps after 15 minutes without visitors). ~11 h × ~22 weekdays ≈ 240 of the 750 free hours a month.
const AWAKE = { from: 6 * 60, to: 17 * 60 };
const etClock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
function awakeWindow(now = Date.now()) {
  const p = Object.fromEntries(etClock.formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), min = (+p.hour % 24) * 60 + +p.minute;
  return wd >= 1 && wd <= 5 && min >= AWAKE.from && min < AWAKE.to;
}
// Whether the server should keep itself awake (ping its own address) right now. Default: 24/7, so the site never
// sleeps; one free Render service running all month is ≤ 744 of the 750 free hours, so only ONE service may do this.
// KEEP_AWAKE=bot-hours goes back to waking only during bot hours. This does not change when the bots and spider work.
function keepAwake(env = {}, now = Date.now()) {
  return String(env.KEEP_AWAKE || "").trim().toLowerCase() === "bot-hours" ? awakeWindow(now) : true;
}
module.exports = { AWAKE, awakeWindow, keepAwake,HQ_API, hqAccess, hqPage, MODES, MIN_TOKEN, parseMode, tokenOk, access, pageRedirect, isRemoteRoute, clientIp };
