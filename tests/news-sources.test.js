"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createNewsReader, robotsAllows, parseRobots } = require("../web/news-sources.js");

const PAGE = '<article><h1>Shipping forecast</h1><p>Shipping volumes rose in the third quarter as several retailers increased orders, while port operators forecast a slower pace during the final months of the year compared with the equivalent period a year earlier.</p><p>The company said its business plan now reflects weaker demand, higher operating expenses, and shifting delivery patterns. Management attributed a rise in fuel spending to rerouted shipments and said it would monitor costs.</p></article>';
const html = (s, status = 200, headers = {}) => new Response(s, { status, headers: { "content-type": "text/html", ...headers } });
const robots = (s = "User-agent: *\nAllow: /") => new Response(s, { headers: { "content-type": "text/plain" } });
const story = (url, summary = "") => ({ link: url, summary, title: "Shipping forecast" });

test("robots applies agent-specific groups and selects the longest allow/disallow", () => {
  const all = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: MarketDeskAnalyst\nDisallow: /news/\nAllow: /news/special$\nDisallow: /*?token=*");
  assert.equal(robotsAllows(all, new URL("https://finance.yahoo.com/news/story")), false);
  assert.equal(robotsAllows(all, new URL("https://finance.yahoo.com/news/special")), true);
  assert.equal(robotsAllows(all, new URL("https://finance.yahoo.com/news/special-extra")), false);
  assert.equal(robotsAllows(all, new URL("https://finance.yahoo.com/about?token=xyz")), false);
  assert.equal(robotsAllows(all, new URL("https://finance.yahoo.com/elsewhere")), true);
});

test("reads a public source once and returns an attributed excerpt capped at 24 words", async () => {
  const requests = [];
  const read = createNewsReader({ fetchImpl: async (url, opts) => {
    requests.push(url);
    assert.equal(opts.redirect, "manual");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.headers["User-Agent"], "MarketDeskAnalyst/1.0");
    return url.endsWith("/robots.txt") ? robots() : html(PAGE);
  } });
  const link = "https://www.cnbc.com/2026/01/01/shipping.html";
  const results = await read([story(link + "?utm_source=feed"), story(link)]);
  assert.equal(results[0].access, "article");
  assert.equal(results[0].url, link);
  assert.match(results[0].detail, /^Shipping volumes rose/);
  assert.ok(results[0].detail.split(/\s+/).length <= 24);
  assert.ok(results[0].points.length >= 2 && results[0].points.length <= 3);
  assert.equal(results[0].detail, results[0].points[0]);
  assert.ok(results[0].points.join(" ").split(/\s+/).length <= 24);
  assert.deepEqual(results[0], results[1]);
  await read([story(link)]);
  assert.deepEqual(requests, ["https://www.cnbc.com/robots.txt", link]);
});

test("reports exact figures and dates from the public article and rejects a visible access prompt", async () => {
  const read = createNewsReader({ fetchImpl: async (url) => {
    if (url.endsWith("/robots.txt")) return robots();
    const page = PAGE.replace("</article>", "<p>The company expects to spend $4.2 billion in April, up 11.5%, and scheduled its next update for January 12, 2027.</p></article>");
    return html(url.endsWith("/gated") ? page.replace("</article>", "<p>Subscribe to continue reading</p></article>") : page);
  } });
  const out = await read([story("https://www.cnbc.com/public"), story("https://www.cnbc.com/gated")]);
  assert.deepEqual(out[0].figures, ["$4.2 billion", "11.5%"]);
  assert.deepEqual(out[0].dates, ["January 12, 2027"]);
  assert.equal(out[1].access, "headline");
  assert.match(out[1].reason, /requires access/);
});

test("follows an allowed Google RSS redirect and rejects all untrusted or credentialed destinations", async () => {
  const requests = [];
  const read = createNewsReader({ fetchImpl: async (url) => {
    requests.push(url);
    if (url.endsWith("/robots.txt")) return robots();
    if (url.includes("CBMiSafe")) return new Response(null, { status: 302, headers: { location: "https://www.cnbc.com/story" } });
    if (url.includes("CBMiBlocked")) return new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest/" } });
    return html(PAGE);
  } });
  const results = await read([
    story("https://news.google.com/rss/articles/CBMiSafe?oc=5"),
    story("https://news.google.com/rss/articles/CBMiBlocked"),
    story("https://finance.yahoo.com.evil.invalid/story"),
    story("https://owner:pw@finance.yahoo.com/news/story"),
    story("https://finance.yahoo.com:8443/news/story"),
  ]);
  assert.deepEqual(results.map((x) => x.access), ["article", "headline", "headline", "headline", "headline"]);
  assert.equal(results[0].url, "https://www.cnbc.com/story");
  assert.ok(requests.every((url) => /^https:\/\/(?:news\.google\.com|www\.cnbc\.com)\//.test(url)));
});

test("keeps site restrictions as explicit fallbacks without returning hidden article paragraphs", async () => {
  const requests = [];
  const read = createNewsReader({ fetchImpl: async (url) => {
    requests.push(url);
    if (url.endsWith("/robots.txt")) return robots("User-agent: *\nDisallow: /robots-blocked");
    if (url.endsWith("/paywalled")) return html('<meta property="og:description" content="Retail and shipping volumes shifted."><script type="application/ld+json">{"isAccessibleForFree":false}</script>' + PAGE);
    if (url.endsWith("/teaser")) return html('<article><p>Read the access-only article.</p></article>');
    if (url.endsWith("/nosnippet")) return html(PAGE, 200, { "x-robots-tag": "nosnippet" });
    if (url.endsWith("/account")) return new Response(null, { status: 302, headers: { location: "/login" } });
    return html("", 403);
  } });
  const src = "https://www.wsj.com";
  const out = await read([story(src + "/paywalled"), story(src + "/robots-blocked"), story(src + "/teaser", "Public summary from the RSS feed."), story(src + "/nosnippet"), story(src + "/account"), story(src + "/access-denied")]);
  assert.deepEqual(out.map((x) => x.access), ["publisher-summary", "headline", "publisher-summary", "headline", "headline", "headline"]);
  assert.equal(out[0].detail, "Retail and shipping volumes shifted.");
  assert.match(out[0].reason, /requires access/);
  assert.match(out[1].reason, /automated read/);
  assert.equal(out[2].detail, "Public summary from the RSS feed.");
  assert.match(out[3].reason, /not to extract/);
  assert.match(out[4].reason, /sign-in or subscription/);
  assert.ok(!requests.includes(src + "/robots-blocked"));
  assert.ok(!requests.includes(src + "/login"));
});

test("bounds a batch, preserves result order and cancels oversized source streams", async () => {
  const requests = [];
  let parallel = 0, peak = 0, cancelled = 0;
  const read = createNewsReader({ fetchImpl: async (url) => {
    if (url.endsWith("/robots.txt")) return robots();
    requests.push(url);
    peak = Math.max(++parallel, peak);
    await new Promise((resolve) => setTimeout(resolve, 10));
    parallel--;
    if (url.endsWith("item-0")) {
      const stream = new ReadableStream({
        pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024).fill(97)); },
        cancel() { cancelled++; },
      });
      return new Response(stream, { headers: { "content-type": "text/html" } });
    }
    return html(PAGE);
  } });
  const out = await read(Array.from({ length: 18 }, (_, i) => story("https://finance.yahoo.com/news/item-" + i)));
  assert.equal(requests.length, 12);
  assert.equal(peak, 5);
  assert.equal(cancelled, 1);
  assert.equal(out[0].access, "headline");
  assert.equal(out[1].access, "article");
  assert.equal(out[12].access, "headline");
  assert.match(out[12].reason, /budget/);
});
