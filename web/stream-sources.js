"use strict";

const { createHash } = require("node:crypto");
const { inflateRaw } = require("node:zlib");
const { promisify } = require("node:util");
const inflate = promisify(inflateRaw);

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE, SLICE = 15 * MINUTE;
const INTERVAL = 3 * MINUTE, REQUEST_TIMEOUT = 18_000;
const MAX_ZIP = 14 * 1024 * 1024, MAX_CSV = 70 * 1024 * 1024, MAX_FEED = 800 * 1024, MAX_PER_BIN = 900;
const GDELT = "https://data.gdeltproject.org/gdeltv2/";
const GKG_SOURCE = { id: "gdelt", label: "GDELT Global Knowledge Graph", kind: "news-metadata", intervalMs: INTERVAL };
const OFFICIAL = [
  { id: "fed", label: "Federal Reserve", topic: "Monetary policy", url: "https://www.federalreserve.gov/feeds/press_all.xml", hosts: ["www.federalreserve.gov", "federalreserve.gov"], intervalMs: 15 * MINUTE },
  { id: "bls", label: "Bureau of Labor Statistics", topic: "Jobs and prices", url: "https://www.bls.gov/feed/bls_latest.rss", hosts: ["www.bls.gov", "bls.gov"], intervalMs: 15 * MINUTE },
  { id: "bea", label: "Bureau of Economic Analysis", topic: "Economic releases", url: "https://apps.bea.gov/rss/rss.xml", hosts: ["apps.bea.gov", "www.bea.gov", "bea.gov"], intervalMs: 15 * MINUTE },
  { id: "eia", label: "Energy Information Administration", topic: "Energy markets", url: "https://www.eia.gov/rss/todayinenergy.xml", hosts: ["www.eia.gov", "eia.gov"], intervalMs: 15 * MINUTE },
  { id: "sec", label: "SEC EDGAR", topic: "Company filings", url: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&owner=exclude&count=100&output=atom", hosts: ["www.sec.gov", "sec.gov"], intervalMs: 3 * MINUTE, category: "filings" },
  { id: "sec-4", label: "SEC EDGAR insider trades", topic: "Insider trades (Form 4)", url: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=4&owner=include&count=100&output=atom", hosts: ["www.sec.gov", "sec.gov"], intervalMs: 3 * MINUTE, category: "filings" },
  { id: "sec-8k", label: "SEC EDGAR 8-K", topic: "Material events (8-K)", url: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&owner=include&count=100&output=atom", hosts: ["www.sec.gov", "sec.gov"], intervalMs: 4 * MINUTE, category: "filings" },
  { id: "ecb", label: "European Central Bank", topic: "Monetary policy", url: "https://www.ecb.europa.eu/rss/press.html", hosts: ["www.ecb.europa.eu"], intervalMs: 15 * MINUTE, country: "Euro area" },
  { id: "boe", label: "Bank of England", topic: "Monetary policy", url: "https://www.bankofengland.co.uk/rss/news", hosts: ["www.bankofengland.co.uk"], intervalMs: 15 * MINUTE, country: "United Kingdom" },
];
// Publisher RSS feeds (headline, link, time only; article bodies are not requested here). Free, public, no keys.
const NEWS = [
  ["marketwatch", "MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories", ["feeds.content.dowjones.io", "www.marketwatch.com"]],
  ["marketwatch-pulse", "MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_marketpulse", ["feeds.content.dowjones.io", "www.marketwatch.com"]],
  ["wsj-markets", "Wall Street Journal", "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain", ["feeds.content.dowjones.io", "www.wsj.com"]],
  ["cnbc", "CNBC", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", ["search.cnbc.com", "www.cnbc.com"]],
  ["cnbc-finance", "CNBC", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664", ["search.cnbc.com", "www.cnbc.com"]],
  ["cnbc-earnings", "CNBC", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839135", ["search.cnbc.com", "www.cnbc.com"], "earnings"],
  ["cnbc-economy", "CNBC", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258", ["search.cnbc.com", "www.cnbc.com"], "macro"],
  ["ft-markets", "Financial Times", "https://www.ft.com/markets?format=rss", ["www.ft.com"]],
  ["nyt-business", "New York Times", "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml", ["rss.nytimes.com", "www.nytimes.com"]],
  ["bbc-business", "BBC", "https://feeds.bbci.co.uk/news/business/rss.xml", ["feeds.bbci.co.uk", "www.bbc.co.uk", "www.bbc.com"]],
  ["guardian-business", "The Guardian", "https://www.theguardian.com/uk/business/rss", ["www.theguardian.com"]],
  ["seeking-alpha", "Seeking Alpha", "https://seekingalpha.com/market_currents.xml", ["seekingalpha.com"]],
  ["fxstreet", "FXStreet", "https://www.fxstreet.com/rss/news", ["www.fxstreet.com"]],
  ["coindesk", "CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/", ["www.coindesk.com"]],
  ["cointelegraph", "Cointelegraph", "https://cointelegraph.com/rss", ["cointelegraph.com"]],
  ["businesswire", "Business Wire", "https://feed.businesswire.com/rss/home/?rss=G1QFDERJXkJeGVtRWA==", ["feed.businesswire.com", "www.businesswire.com"]],
  ["prnewswire", "PR Newswire", "https://www.prnewswire.com/rss/news-releases-list.rss", ["www.prnewswire.com"]],
  ["prnewswire-earnings", "PR Newswire", "https://www.prnewswire.com/rss/financial-services-latest-news/earnings-list.rss", ["www.prnewswire.com"], "earnings"],
  ["globenewswire", "GlobeNewswire", "https://www.globenewswire.com/RssFeed/orgclass/1/feedTitle/GlobeNewswire%20-%20News%20about%20Public%20Companies", ["www.globenewswire.com"]],
  ["globenewswire-earnings", "GlobeNewswire", "https://www.globenewswire.com/RssFeed/subjectcode/13-Earnings%20Releases%20And%20Operating%20Results/feedTitle/GlobeNewswire%20-%20Earnings%20Releases%20And%20Operating%20Results", ["www.globenewswire.com"], "earnings"],
].map(([id, label, url, hosts, category = "news"]) => ({ id, label, url, hosts, category, kind: "feed", topic: category === "earnings" ? "Earnings" : category === "macro" ? "Economy" : "Markets news", intervalMs: 3 * MINUTE }));
const FEEDS = [...OFFICIAL, ...NEWS];
// a headline that is clearly about quarterly results counts as earnings, wherever it was published
const EARNINGS = /\b(?:earnings|quarterly results|(?:first|second|third|fourth)[- ]quarter|Q[1-4](?: (?:FY)?20\d\d)? results|EPS|guidance)\b/i;

function binId(time) { return new Date(time).toISOString().replace(/\D/g, "").slice(0, 14); }
function binTime(id) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(00|15|30|45)00$/.exec(id || "");
  if (!m) return null;
  const n = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return binId(n) === id ? n : null;
}
function gkgDate(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s || "");
  if (!m) return null;
  const n = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return binId(n) === s ? n : null;
}

function latestGkg(index) {
  for (const line of index.split(/\r?\n/)) {
    const m = /^(\d+)\s+([a-f0-9]{32})\s+https?:\/\/data\.gdeltproject\.org\/gdeltv2\/(\d{14})\.gkg\.csv\.zip\s*$/i.exec(line.trim());
    if (m && binTime(m[3]) != null && Number.isSafeInteger(+m[1])) return { bytes: +m[1], digest: m[2].toLowerCase(), bin: m[3] };
  }
  return null;
}

async function unzipGkg(zip, bin) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > zip.length || end + 22 + zip.readUInt16LE(end + 20) !== zip.length ||
      zip.readUInt16LE(end + 4) || zip.readUInt16LE(end + 6) || zip.readUInt16LE(end + 8) !== 1 || zip.readUInt16LE(end + 10) !== 1) throw new Error("unsupported archive");
  const cd = zip.readUInt32LE(end + 16), cdSize = zip.readUInt32LE(end + 12);
  if (cd + cdSize !== end || cdSize < 46 || zip.readUInt32LE(cd) !== 0x02014b50) throw new Error("invalid archive directory");
  const flags = zip.readUInt16LE(cd + 8), method = zip.readUInt16LE(cd + 10);
  const compressed = zip.readUInt32LE(cd + 20), expanded = zip.readUInt32LE(cd + 24);
  const nameLen = zip.readUInt16LE(cd + 28), offset = zip.readUInt32LE(cd + 42);
  if ((flags & 1) || ![0, 8].includes(method) || !compressed || compressed > MAX_ZIP || !expanded || expanded > MAX_CSV ||
      cd + 46 + nameLen > end || zip.subarray(cd + 46, cd + 46 + nameLen).toString("utf8").toLowerCase() !== bin + ".gkg.csv" ||
      offset + 30 > cd || zip.readUInt32LE(offset) !== 0x04034b50) throw new Error("invalid or oversized GKG member");
  const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
  if (start + compressed > cd) throw new Error("truncated archive");
  const input = zip.subarray(start, start + compressed);
  const output = method === 8 ? await inflate(input, { maxOutputLength: MAX_CSV }) : input;
  if (output.length !== expanded) throw new Error("archive size mismatch");
  return output;
}

function clean(value) {
  const named = { amp: "&", quot: '"', apos: "'", gt: ">", lt: "<", nbsp: " " };
  return String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|gt|lt|nbsp);/gi, (full, key) => {
      if (key[0] !== "#") return named[key.toLowerCase()];
      const radix = key[1].toLowerCase() === "x" ? 16 : 10, code = parseInt(key.slice(radix === 16 ? 2 : 1), radix);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : full;
    }).replace(/\s+/g, " ").trim();
}
function publicLink(raw, base) {
  let u;
  try { u = new URL(raw, base); } catch { return null; }
  if (u.href.length > 2_000 || !["https:", "http:"].includes(u.protocol) || u.username || u.password || u.port ||
      !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]{1,62}$/i.test(u.hostname) || /\.(?:local|internal|test|invalid)$/i.test(u.hostname)) return null;
  u.hash = "";
  for (const k of u.searchParams.keys()) {
    if (/^utm_|^(?:fbclid|gclid|msclkid|ref_src)$/i.test(k)) {
      for (const key of [...u.searchParams.keys()]) if (/^utm_|^(?:fbclid|gclid|msclkid|ref_src)$/i.test(key)) u.searchParams.delete(key);
      break;
    }
  }
  return u;
}
const entryId = (u) => {
  const canonical = new URL(u.href);
  canonical.searchParams.sort();
  return createHash("sha256").update(canonical.hostname.replace(/^www\./, "") + canonical.pathname.replace(/\/$/, "") + canonical.search).digest("hex").slice(0, 24);
};

const TOPICS = [
  ["Stocks and earnings", /^(?:ECON_STOCKMARKET|ECON_EARNINGS|ECON_IPO|WB_\d+_(?:CAPITAL_MARKETS|EQUITY_MARKETS|STOCK_MARKETS))/],
  ["Currencies and rates", /^(?:ECON_CURRENCY_EXCHANGE_RATE|ECON_WORLDCURRENCIES|ECON_INTEREST_RATES|ECON_CENTRALBANK|WB_\d+_(?:CENTRAL_BANKS|MONETARY_POLICY|EXCHANGE_RATES))/],
  ["Inflation and jobs", /^(?:ECON_INFLATION|ECON_UNEMPLOYMENT|ECON_WAGES|ECON_LABOR|WB_\d+_(?:INFLATION|UNEMPLOYMENT|LABOR_MARKETS|EMPLOYMENT|WAGES))/],
  ["Banking and credit", /^(?:ECON_BANKRUPTCY|ECON_DEBT|ECON_BANKING|WB_\d+_(?:FINANCIAL_SECTOR|NON_BANK_FINANCIAL|BANKING|MACROECONOMIC_VULNERABILITY_AND_DEBT))/],
  ["Trade and economy", /^(?:ECON_TRADE|ECON_GROWTH|ECON_TAXATION|ECON_GDP|ECON_TARIFF|WB_\d+_(?:PUBLIC_FINANCE|MACROECONOMIC_AND_STRUCTURAL_POLICIES|TRADE_POLICY|TRADE_AGREEMENTS|FISCAL_POLICY|ECONOMIC_GROWTH))/],
  ["Energy and commodities", /^(?:ECON_OILPRICE|ECON_COMMODITY|WB_\d+_(?:OIL_AND_GAS_POLICY|COMMODITY_MARKETS|COMMODITY_PRICES))/],
  ["Digital assets", /^(?:ECON_CRYPTO|CRYPTOCURRENCY|BITCOIN|WB_\d+_CRYPTOASSETS)/],
];

function gdeltLocation(text, enhanced = false) {
  // Locations are mentions in GDELT's input, not verified locations of events.
  for (const item of text.split(";")) {
    const f = item.split("#"), i = enhanced ? 5 : 4;
    if (!/^[1-5]$/.test(f[0]) || !f[i]?.trim() || !f[i + 1]?.trim()) continue;
    const lat = +f[i], lon = +f[i + 1], location = clean(f[1]).slice(0, 100);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !location) continue;
    const country = location.split(",").at(-1).trim();
    return { lat, lon, location, country, geoKind: "mention" };
  }
  return {};
}

function parseGkg(data, fallbackTime, maxItems = MAX_PER_BIN) {
  const byId = new Map();
  let count = 0, omitted = 0;
  for (let from = 0; from < data.length;) {
    const next = data.indexOf(10, from), end = next === -1 ? data.length : next;
    const row = data.subarray(from, end).toString("utf8");
    from = end + 1;
    if (!row.trim()) continue;
    count++;
    const f = row.split("\t");
    if (!/^\d{14}-T?\d+$/.test(f[0] || "") || f[2] !== "1" || !f[4]) continue;
    const keys = (f[7] || f[8] || "").split(";").map((t) => t.split(",", 1)[0]);
    const topics = TOPICS.filter(([, re]) => keys.some((k) => re.test(k))).map(([label]) => label);
    if (!topics.length) continue;
    const u = publicLink(f[4]);
    if (!u) continue;
    const id = entryId(u);
    if (byId.has(id)) continue;
    if (byId.size >= maxItems) { omitted++; continue; }
    const rawTitle = /<PAGE_TITLE>([\s\S]{1,600}?)<\/PAGE_TITLE>/i.exec(f[26] || "")?.[1];
    const articleTitle = clean(rawTitle).slice(0, 170);
    const geo = gdeltLocation(f[10] || "", true);
    const t = gkgDate(f[1]) ?? fallbackTime;
    byId.set(id, { id, t, kind: "news-metadata", category: "global",
      title: articleTitle || topics.join(" · "), titleKind: articleTitle ? "source" : "topics",
      url: u.href, source: u.hostname.replace(/^www\./, ""), provider: "GDELT",
      topics, ...(geo.location ? geo : gdeltLocation(f[9] || "")) });
  }
  return { entries: [...byId.values()], scanned: count, omitted };
}

const tag = (xml, name) => new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i").exec(xml)?.[1] || "";
function parseOfficial(text, feed, now) {
  const rows = text.match(/<(?:item|entry)\b[^>]*>[\s\S]*?<\/(?:item|entry)>/gi) || [], entries = [];
  for (const row of rows.slice(0, 100)) {
    const title = clean(tag(row, "title")).slice(0, 180);
    const rawLink = clean(tag(row, "link")) || (/<link\b[^>]*\bhref=(?:"([^"]+)"|'([^']+)')/i.exec(row) || []).slice(1).find(Boolean);
    const u = rawLink && publicLink(clean(rawLink), feed.url);
    const t = Date.parse(clean(tag(row, "pubDate") || tag(row, "published") || tag(row, "updated") || tag(row, "dc:date")));
    if (!title || !u || !feed.hosts.includes(u.hostname) || !Number.isFinite(t) || t > now + 2 * SLICE || t < now - 7 * DAY) continue;
    const category = feed.category === "news" && EARNINGS.test(title) ? "earnings" : feed.category || "macro";
    entries.push({ id: entryId(u), t, kind: feed.kind || "official", category,
      title, titleKind: "source", url: u.href, source: feed.label, provider: feed.label, topics: [feed.topic],
      ...(feed.kind === "feed" ? {} : { country: feed.country || "United States" }) });
  }
  return { entries, scanned: Math.min(rows.length, 100) };
}

async function readBounded(response, limit, signal) {
  if (!response.body) throw new Error("empty source response");
  const declared = +(response.headers.get("content-length") || 0);
  if (declared > limit) {
    await response.body.cancel().catch(() => {});
    throw new Error("source response exceeded size limit");
  }
  const reader = response.body.getReader(), chunks = [];
  let total = 0;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, total);
      total += value.length;
      if (total > limit) throw new Error("source response exceeded size limit");
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
    throw signal.reason;
  } finally { await reader.cancel().catch(() => {}); }
}

function createStreamSources({ fetchImpl = fetch, now = Date.now, userAgent = "MarketDeskResearch/1.0", secUserAgent = "" } = {}) {
  const secAgent = () => String(typeof secUserAgent === "function" ? secUserAgent() : secUserAgent); // may be set while running
  const budgets = new Map(), conditional = new Map(), due = new Map(), lastState = new Map();
  let latest = null, running = false;

  async function get(raw, { hosts, limit, accept, headers = userAgent, useConditional = false }) {
    let u = new URL(raw);
    const requestAt = now(), signal = AbortSignal.timeout(REQUEST_TIMEOUT);
    for (let hop = 0; hop <= 1; hop++) {
      if (!hosts.includes(u.hostname) || u.protocol !== "https:" || u.username || u.password || u.port) throw new Error("source redirect left approved host");
      const quota = budgets.get(u.hostname) || { started: requestAt, used: 0, next: 0 };
      if (requestAt - quota.started >= MINUTE) { quota.started = requestAt; quota.used = 0; }
      if (requestAt < quota.next || quota.used >= (u.hostname === "data.gdeltproject.org" ? 4 : 6)) throw new Error("source request deferred by rate limit");
      quota.used++; budgets.set(u.hostname, quota);
      const previous = useConditional ? conditional.get(u.href) || {} : {};
      const r = await fetchImpl(u.href, {
        redirect: "manual", credentials: "omit", signal,
        headers: { "User-Agent": headers, Accept: accept, ...(previous.etag ? { "If-None-Match": previous.etag } : {}),
          ...(previous.modified ? { "If-Modified-Since": previous.modified } : {}) },
      });
      if (r.status === 304) return { unchanged: true };
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
        await r.body?.cancel().catch(() => {});
        u = new URL(r.headers.get("location"), u);
        continue;
      }
      if (!r.ok) {
        await r.body?.cancel().catch(() => {});
        if ([403, 429, 503].includes(r.status)) {
          const retry = r.headers.get("retry-after"), seconds = Number(retry), date = Date.parse(retry);
          quota.next = Math.max(now() + 5 * MINUTE, seconds > 0 ? now() + seconds * 1000 : date || 0);
        }
        throw Object.assign(new Error("source HTTP " + r.status), { status: r.status });
      }
      const body = await readBounded(r, limit, signal);
      const confirm = () => {
        if (useConditional) conditional.set(u.href, { etag: r.headers.get("etag"), modified: r.headers.get("last-modified") });
      };
      return { body, confirm };
    }
    throw new Error("source redirect limit");
  }

  function status(source, status, at, count = 0, scanned = 0, note) {
    const s = { id: source.id, label: source.label, kind: source.kind || "official", status, count, scanned, at,
      intervalMs: source.intervalMs, nextAt: due.get(source.id) || at, ...(note ? { note } : {}) };
    lastState.set(source.id, s);
    return s;
  }

  async function readOfficial(feed, at) {
    if (at < (due.get(feed.id) || 0)) {
      const last = lastState.get(feed.id);
      return { entries: [], state: { ...last, count: 0, scanned: 0 } };
    }
    due.set(feed.id, at + feed.intervalMs);
    const out = (state, count = 0, scanned = 0, note, entries = []) => ({ entries, state: status(feed, state, at, count, scanned, note) });
    if (feed.id.startsWith("sec") && !/[^\s@]+@[^\s@]+\.[^\s@]+/.test(secAgent())) return out("idle", 0, 0, "EDGAR requires a contact address in the app's SEC user agent.");
    try {
      const response = await get(feed.url, { hosts: feed.hosts, limit: MAX_FEED, accept: "application/rss+xml, application/atom+xml, application/xml, text/xml", useConditional: true,
        ...(feed.id.startsWith("sec") ? { headers: secAgent() } : {}) });
      if (response.unchanged) return out("idle", 0, 0, "Published feed unchanged.");
      const text = response.body.toString("utf8");
      if (!/<(?:rss|feed|rdf:RDF)\b/i.test(text)) throw new Error("source did not return an RSS or Atom feed");
      const { entries, scanned } = parseOfficial(text, feed, at), unique = [...new Map(entries.map((e) => [e.id, e])).values()];
      response.confirm();
      return out("ok", unique.length, scanned, undefined, unique);
    } catch (error) { return out("error", 0, 0, error.message); }
  }

  async function readGdelt(previous, at) {
    let bin = binTime(previous) != null ? previous : null;
    const entries = new Map();
    let scanned = 0, skipped = 0, omitted = 0, complete = 0;
    const out = (state, note) => ({ entries: [...entries.values()], bin, state: status(GKG_SOURCE, state, at, entries.size, scanned, note) });
    try {
      if (!latest || at >= (due.get(GKG_SOURCE.id) || 0)) {
        due.set(GKG_SOURCE.id, at + INTERVAL);
        const index = await get(GDELT + "lastupdate.txt", { hosts: ["data.gdeltproject.org"], limit: 16 * 1024, accept: "text/plain", useConditional: true });
        if (!index.unchanged) {
          const next = latestGkg(index.body.toString("utf8"));
          if (!next || binTime(next.bin) > at + SLICE) throw new Error("invalid latest GKG index");
          latest = next;
          index.confirm();
        }
      }
      const newest = binTime(latest?.bin);
      if (newest == null) return out("idle", "The latest published GKG slice is unavailable.");
      const seen = binTime(bin);
      if (seen != null && seen >= newest) return out("idle", "Waiting for the next 15-minute GKG release.");
      const oldest = newest - DAY + SLICE;
      const first = seen == null ? newest - SLICE : Math.max(seen + SLICE, oldest);
      for (let t = first; t <= newest && t < first + 2 * SLICE; t += SLICE) {
        const id = binId(t), current = id === latest.bin;
        if (current && latest.bytes > MAX_ZIP) { bin = id; skipped++; continue; }
        let archive;
        try { archive = await get(GDELT + id + ".gkg.csv.zip", { hosts: ["data.gdeltproject.org"], limit: MAX_ZIP, accept: "application/zip, application/octet-stream" }); }
        catch (e) {
          if ((e.status === 404 && !current) || e.message.includes("size limit")) { bin = id; skipped++; continue; }
          throw e;
        }
        if (current && (archive.body.length !== latest.bytes || createHash("md5").update(archive.body).digest("hex") !== latest.digest)) throw new Error("latest GKG checksum mismatch");
        const result = parseGkg(await unzipGkg(archive.body, id), t);
        scanned += result.scanned; omitted += result.omitted; complete++; bin = id;
        for (const entry of result.entries) if (!entries.has(entry.id)) entries.set(entry.id, entry);
      }
      const gaps = skipped || (seen != null && seen + SLICE < first);
      return out(gaps || omitted ? "partial" : "ok", [gaps ? "A missing or oversized archive, or an older backlog, was skipped." : "", omitted ? "The finance metadata limit was reached." : "",
        complete ? "Indexed publisher metadata. Article bodies were not requested." : ""].filter(Boolean).join(" "));
    } catch (error) { return out(complete ? "partial" : "error", error.message); }
  }

  async function scan({ cursor = {} } = {}) {
    if (running) return { entries: [], cursor, sources: [] };
    running = true;
    try {
      const at = now();
      const [world, ...others] = await Promise.all([readGdelt(cursor?.gdeltBin, at), ...FEEDS.map((source) => readOfficial(source, at))]);
      const entries = [...new Map([...others.flatMap((x) => x.entries), ...world.entries].map((e) => [e.id, e])).values()]
        .sort((a, b) => b.t - a.t || a.id.localeCompare(b.id));
      return { entries, cursor: { gdeltBin: world.bin }, sources: [world.state, ...others.map((x) => x.state)] };
    } finally { running = false; }
  }

  return { scan, intervalMs: INTERVAL };
}

module.exports = { createStreamSources, latestGkg, unzipGkg, parseGkg, parseOfficial };
