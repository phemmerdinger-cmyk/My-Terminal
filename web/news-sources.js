"use strict";

const SOURCES = {
  yahoo: ["finance.yahoo.com", "www.yahoo.com", "yahoo.com", "uk.finance.yahoo.com"],
  cnbc: ["cnbc.com", "www.cnbc.com"],
  morningstar: ["morningstar.com", "www.morningstar.com"],
  seekingalpha: ["seekingalpha.com", "www.seekingalpha.com"],
  wsj: ["wsj.com", "www.wsj.com"],
  official: ["federalreserve.gov", "www.federalreserve.gov", "bls.gov", "www.bls.gov", "bea.gov", "www.bea.gov", "apps.bea.gov", "home.treasury.gov", "sec.gov", "www.sec.gov"],
};
const HOSTS = new Set(Object.values(SOURCES).flat());
const GOVERNMENT = new Set(SOURCES.official);
const GOOGLE = "news.google.com", BOT = "MarketDeskAnalyst";
const MAX_ATTEMPTS = 12, CONCURRENCY = 5, HTML_LIMIT = 384 * 1024, ROBOTS_LIMIT = 500 * 1024;
const MAX_BATCH_MS = 8_000, MAX_FETCH_MS = 4_000, MAX_REDIRECTS = 3, CACHE_LIMIT = 400;
const MINUTE = 60_000;
const ACCESS_PATH = /(?:\/|^)(?:login|signin|sign-in|subscribe|registration|register|captcha)(?:\/|$)/i;

function storyUrl(raw, base) {
  if (typeof raw !== "string" || !raw || raw.length > 2_500) return null;
  let u;
  try { u = new URL(raw, base); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  if (!HOSTS.has(u.hostname) && !(u.hostname === GOOGLE && /^\/(?:rss\/)?articles\/[\w-]+\/?$/.test(u.pathname))) return null;
  u.hash = "";
  for (const key of [...u.searchParams.keys()]) if (/^utm_|^(guccounter|guce_referrer|guce_referrer_sig)$/i.test(key)) u.searchParams.delete(key);
  return u;
}

function normalizeRobots(s) {
  return encodeURI(s).replace(/%25([0-9a-f]{2})/gi, (_, x) => {
    const c = String.fromCharCode(parseInt(x, 16));
    return /[A-Za-z0-9_.~-]/.test(c) ? c : "%" + x.toUpperCase();
  });
}

function matchesRobotPath(pattern, path) {
  const anchored = pattern.endsWith("$");
  if (anchored) pattern = pattern.slice(0, -1);
  const chunks = pattern.split("*");
  if (!path.startsWith(chunks[0])) return false;
  let offset = chunks[0].length;
  const last = chunks.length - 1;
  for (let i = 1; i <= last; i++) {
    const chunk = chunks[i];
    const at = anchored && i === last ? path.length - chunk.length : path.indexOf(chunk, offset);
    if (at < offset || !path.startsWith(chunk, at)) return false;
    offset = at + chunk.length;
  }
  return !anchored || offset === path.length;
}

function parseRobots(text) {
  const groups = [];
  let group = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.split("#", 1)[0].match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const [, rawName, value] = m, name = rawName.toLowerCase();
    if (name === "user-agent") {
      if (!/^(?:[a-z_-]+|\*)$/i.test(value)) continue;
      if (!group || group.rules.length) { group = { agents: [], rules: [] }; groups.push(group); }
      group.agents.push(value.toLowerCase());
    } else if (group) group.rules.push({ allow: name === "allow", pattern: value });
  }
  const exact = groups.filter((g) => g.agents.includes(BOT.toLowerCase()));
  return (exact.length ? exact : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules)
    .filter((r) => r.pattern.startsWith("/") && r.pattern.length <= 2_500)
    .map((r) => ({ ...r, pattern: normalizeRobots(r.pattern) }));
}

function robotsAllows(rules, u) {
  if (rules === null) return false;
  const path = normalizeRobots(u.pathname + u.search);
  let match = null;
  for (const rule of rules) {
    if (!matchesRobotPath(rule.pattern, path)) continue;
    if (!match || rule.pattern.length > match.pattern.length || (rule.pattern.length === match.pattern.length && rule.allow)) match = rule;
  }
  return !match || match.allow;
}

async function boundedText(response, limit) {
  if (!response.body) return "";
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let out = "", left = limit;
  try {
    while (left > 0) {
      const { done, value } = await reader.read();
      if (done) return out + decoder.decode();
      out += decoder.decode(value.subarray(0, left), { stream: true });
      left -= value.length;
    }
    return out + decoder.decode();
  } finally { await reader.cancel().catch(() => {}); }
}

const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…" };
function plain(raw) {
  return String(raw || "").replace(/<[^>]+>/g, " ").replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== "#") return entities[entity.toLowerCase()] || match;
    const hex = entity[1].toLowerCase() === "x", n = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ";
  }).replace(/\s+/g, " ").trim();
}

function excerpt(value, maxWords = 24) {
  const text = plain(value);
  if (!text) return null;
  const words = text.split(/\s+/);
  if (words.length <= maxWords && text.length <= 280) return text;
  return words.slice(0, maxWords).join(" ").slice(0, 277).trimEnd().replace(/[.…]$/, "") + "…";
}

function meta(html, keys) {
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = Object.fromEntries([...tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map((m) => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4]]));
    if (keys.includes((attrs.property || attrs.name || "").toLowerCase()) && attrs.content) return plain(attrs.content);
  }
  return null;
}

const FIGURE = /(?:[$€£]\s*\d[\d,.]*(?:\s+(?:million|billion|trillion)\b)?|\b\d[\d,.]*\s*(?:%|percent\b|basis points\b))/gi;
const DATE = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:,\s*\d{4})?\b|\b20\d{2}-\d{2}-\d{2}\b/gi;
const NEWS_KEY = /\b(?:reported|announced|said|confirmed|expected|plans?|forecast|estimate[sd]?|effective|delayed|approved|raised|cut|since|because)\b/gi;

function keyDetails(paragraphs) {
  const text = paragraphs.join(" ");
  const numbers = (re, limit) => [...new Set([...text.matchAll(re)].map(([value]) => value.trim()))].slice(0, limit);
  const figures = numbers(FIGURE, 4), dates = numbers(DATE, 3);
  const sentences = [...new Set(paragraphs.flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z“])/)))].filter((s) => s.split(/\s+/).length >= 8);
  if (!sentences.length) sentences.push(paragraphs[0]);
  const score = (s) => [...s.matchAll(FIGURE)].length * 3 + [...s.matchAll(DATE)].length * 2 + Math.min([...s.matchAll(NEWS_KEY)].length, 3);
  const ranked = sentences.slice(1).map((s, i) => ({ s, i, score: score(s) })).sort((a, b) => b.score - a.score || a.i - b.i);
  const chosen = [{ s: sentences[0], i: -1 }];
  for (const candidate of ranked) {
    if (chosen.length >= 3) break;
    const summary = excerpt(candidate.s, 8);
    if (chosen.some((point) => excerpt(point.s, 8) === summary)) continue;
    chosen.push(candidate);
  }
  const wordsPerPoint = Math.floor(24 / chosen.length);
  const points = chosen.sort((a, b) => a.i - b.i).map(({ s }) => {
    const words = s.split(/\s+/), index = s.search(FIGURE);
    if (index < 0 || words.length <= wordsPerPoint) return excerpt(s, wordsPerPoint);
    const position = s.slice(0, index).trim().split(/\s+/).filter(Boolean).length;
    const offset = Math.min(words.length - wordsPerPoint, Math.max(0, position - Math.floor(wordsPerPoint / 2)));
    return (offset ? "…" : "") + excerpt(words.slice(offset).join(" "), wordsPerPoint);
  });
  return { detail: points[0], points, figures, dates };
}

function extract(html, u) {
  const noSnippet = [...html.matchAll(/<meta\b[^>]+>/gi)].some(([tag]) => /\b(?:robots|marketdeskanalyst)\b/i.test(tag) && /\b(?:nosnippet|noai)\b|max-snippet\s*:\s*0/i.test(tag));
  if (noSnippet) return { reason: "The publisher asks automated readers not to extract excerpts." };
  const description = meta(html, ["og:description", "description", "twitter:description"]);
  // Public article text is taken from rendered HTML only. Structured data can flag a paywall but never supplies text.
  const restricted = /["']isAccessibleForFree["']\s*:\s*(?:false\b|["']false["'])/i.test(html)
    || /\b(?:data-paywall|data-requires-subscription)\s*=\s*["'](?:true|metered|hard)["']/i.test(html)
    || /<(?:div|section)\b[^>]+\b(?:class|id)\s*=\s*(?:"[^"]*\b(?:paywall|subscription-wall|registration-wall)\b[^"]*"|'[^']*\b(?:paywall|subscription-wall|registration-wall)\b[^']*')/i.test(html)
    || /<title[^>]*>\s*(?:Access Denied|Just a moment|Attention Required|Verify you are human|Robot or human)[^<]*<\/title>/i.test(html);
  if (restricted) return { description, reason: "The site requires access before the full article can be read." };
  const visible = html.replace(/<!--[\s\S]*?-->|<(script|style|noscript|template|nav|aside|footer|header|form|svg|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const article = visible.match(/<article\b([^>]*)>([\s\S]*?)<\/article>/i);
  const approvedMain = GOVERNMENT.has(u.hostname) || /"@type"\s*:\s*(?:"(?:News|ReportageNews|AnalysisNews|BlogPosting)?Article"|"BlogPosting")/i.test(html) || meta(html, ["og:type"]) === "article";
  const main = approvedMain && visible.match(/<main\b([^>]*)>([\s\S]*?)<\/main>/i);
  const region = article || main || (GOVERNMENT.has(u.hostname) && visible.match(/<body\b([^>]*)>([\s\S]*?)<\/body>/i));
  if (!region || /(?:\shidden\b|aria-hidden\s*=\s*["']true["']|\bdata-nosnippet\b)/i.test(region[1])) return { description, reason: "The publisher did not expose a readable article body." };
  if (/<\w+\b[^>]*\bdata-nosnippet\b/i.test(region[2])) return { reason: "The publisher marks parts of the article as excluded from excerpts." };
  const visibleParagraphs = [...region[2].matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)]
    .filter((m) => !/(?:\shidden\b|aria-hidden\s*=\s*["']true["']|\bdata-nosnippet\b)/i.test(m[1]))
    .map((m) => plain(m[2]));
  const gate = visibleParagraphs.some((p) => /\b(?:subscribe|register|sign in|log in) (?:to continue reading|to read (?:this|the full) article|for full access)\b/i.test(p));
  if (gate) return { description, reason: "The site requires access before the full article can be read." };
  const paragraphs = visibleParagraphs.filter((p) => p.length >= 65 && !/^(?:copyright|all rights reserved|advertisement|click here|subscribe|sign in|this site uses cookies|you can also|read more)/i.test(p));
  if (paragraphs.length < 2 || paragraphs.join(" ").split(/\s+/).length < 65) return { description, reason: "Only a preview or a short page was available." };
  return { description, ...keyDetails(paragraphs) };
}

function createNewsReader({ fetchImpl = fetch, now = Date.now, userAgent = "MarketDeskAnalyst/1.0" } = {}) {
  const articles = new Map(), robots = new Map();

  const fetchPage = (u, signal, accept) => fetchImpl(u.href, {
    headers: { "User-Agent": userAgent, Accept: accept }, credentials: "omit", redirect: "manual",
    signal: AbortSignal.any([signal, AbortSignal.timeout(MAX_FETCH_MS)]),
  });

  function remember(cache, key, ttl, operation) {
    const old = cache.get(key);
    if (old && old.until > now()) return old.pending;
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    const entry = { until: now() + ttl, pending: null };
    entry.pending = Promise.resolve().then(operation).catch((e) => { cache.delete(key); throw e; });
    cache.set(key, entry);
    return entry.pending;
  }

  function readRobots(u, signal) {
    return remember(robots, u.origin, 4 * 60 * MINUTE, async () => {
      let target = new URL("/robots.txt", u.origin);
      for (let i = 0; i <= MAX_REDIRECTS; i++) {
        const r = await fetchPage(target, signal, "text/plain");
        if (r.ok) {
          const body = await boundedText(r, ROBOTS_LIMIT);
          if (body.trimStart().startsWith("<")) throw new Error("robots unavailable");
          return parseRobots(body);
        }
        await r.body?.cancel().catch(() => {});
        if (r.status === 404 || r.status === 410) return [];
        const next = r.headers.get("location");
        if (r.status < 300 || r.status >= 400 || !next) throw new Error("robots unavailable");
        target = new URL(next, target);
        if (target.origin !== u.origin || target.username || target.password) throw new Error("robots redirect");
      }
      throw new Error("robots redirect limit");
    }).catch(() => null);
  }

  function readArticle(start, signal) {
    return remember(articles, start.href, 20 * MINUTE, async () => {
      let u = start;
      const seen = new Set();
      for (let i = 0; i <= MAX_REDIRECTS; i++) {
        if (seen.has(u.href)) return { url: u.href, reason: "The article link kept redirecting." };
        seen.add(u.href);
        if (ACCESS_PATH.test(u.pathname)) return { url: start.href, reason: "The site redirected to a sign-in or subscription page." };
        if (!robotsAllows(await readRobots(u, signal), u)) return { url: u.href, reason: "The site does not allow an automated read here, or its rules were unavailable." };
        const r = await fetchPage(u, signal, "text/html,application/xhtml+xml");
        const location = r.headers.get("location");
        if (r.status >= 300 && r.status < 400 && location) {
          await r.body?.cancel().catch(() => {});
          const target = storyUrl(location, u);
          if (!target) return { url: u.href, reason: "The link redirects outside the supported publishers." };
          u = target;
          continue;
        }
        if (r.status !== 200 || !/text\/html|application\/xhtml\+xml/i.test(r.headers.get("content-type") || "")) {
          await r.body?.cancel().catch(() => {});
          return { url: u.href, reason: "The publisher did not return a public article page." };
        }
        if (u.hostname === GOOGLE) {
          await r.body?.cancel().catch(() => {});
          return { url: u.href, reason: "Google News supplied a headline link without a direct publisher redirect." };
        }
        const robotTag = r.headers.get("x-robots-tag") || "";
        if (/(?:^|[\s:,])(?:nosnippet|noai)\b|max-snippet\s*:\s*0/i.test(robotTag)) {
          await r.body?.cancel().catch(() => {});
          return { url: u.href, reason: "The publisher asks automated readers not to extract excerpts." };
        }
        return { url: u.href, ...extract(await boundedText(r, HTML_LIMIT), u) };
      }
      return { url: start.href, reason: "The article link exceeded the redirect limit." };
    }).catch(() => ({ url: start.href, reason: "The publisher did not respond in time or could not be reached." }));
  }

  return async function readNewsSources(items) {
    const starts = items.map((i) => storyUrl(i.link));
    const unique = [...new Map(starts.filter(Boolean).map((u) => [u.href, u])).values()].slice(0, MAX_ATTEMPTS);
    const signal = AbortSignal.timeout(MAX_BATCH_MS), results = new Map();
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, unique.length) }, async () => {
      while (cursor < unique.length && !signal.aborted) {
        const u = unique[cursor++];
        results.set(u.href, await readArticle(u, signal));
      }
    }));
    return items.map((item, i) => {
      const start = starts[i], result = start && results.get(start.href);
      const url = result?.url || start?.href || null;
      if (result?.detail) return { access: "article", url, detail: result.detail, points: result.points, figures: result.figures, dates: result.dates, reason: "Key details excerpted from the public article." };
      const description = result?.description || item.summary;
      const detail = plain(description).toLowerCase() === plain(item.title).toLowerCase() ? null : excerpt(description);
      const reason = result?.reason || (start ? "This article was outside the source-read budget." : "This link is outside the supported publishers.");
      return { access: detail ? "publisher-summary" : "headline", url, detail: detail || null, reason };
    });
  };
}

module.exports = { createNewsReader, robotsAllows, parseRobots };
