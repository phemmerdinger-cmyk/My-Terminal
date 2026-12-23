"use strict";
// Newest company headlines from free public feeds, for the Latest news panel and the news trader. No keys.
// Market feeds are asked every 30-60 seconds. Yahoo's per-company feed takes 25 symbols at once, so the whole S&P 500
// comes round about every two and a half minutes. Titles, links and times only; every item links to its publisher.
const FEEDS = [
  { id: "sa", source: "Seeking Alpha", url: "https://seekingalpha.com/market_currents.xml", every: 30_000 },
  { id: "prn", source: "PR Newswire", url: "https://www.prnewswire.com/rss/news-releases-list.rss", every: 30_000, company: true },
  { id: "gnw", source: "GlobeNewswire", url: "https://www.globenewswire.com/RssFeed/orgclass/1/feedTitle/GlobeNewswire%20-%20News%20about%20Public%20Companies", every: 30_000, company: true },
  { id: "cnbc", source: "CNBC", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", every: 60_000 },
  { id: "cnbc2", source: "CNBC", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839069", every: 60_000 },
];
const BATCH = 25, PER_PASS = 3, MAX_AGE = 24 * 3600_000;
const yahooUrl = (syms) => `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${syms.map(encodeURIComponent).join(",")}&region=US&lang=en-US`;
const key = (title) => String(title).toLowerCase().replace(/\W+/g, "").slice(0, 110);
// company: a press-release wire, where most items are about companies nobody here follows. The reader drops those.
const shape = (it, source, company, now) => ({ id: key(it.title), title: it.title, link: it.link, source, time: it.time && it.time <= now + 60_000 ? Math.min(it.time, now) : null, tag: it.summary || "", company: !!company });

// read(url) → [{ title, link, summary, time }]; symbols() → the index in Yahoo's spelling
function createHeadlines({ read, symbols, now = Date.now }) {
  const last = new Map(), status = new Map(); let turn = 0;
  const one = async (id, source, url, company) => {
    try { const items = (await read(url)).map((i) => shape(i, source, company, now())); status.set(id, { ok: now(), source }); return items; }
    catch (e) { status.set(id, { ...(status.get(id) || { source }), fail: now(), error: String(e.message || e).slice(0, 100) }); return null; }
  };
  return {
    async poll() {
      const t = now(), due = FEEDS.filter((f) => t - (last.get(f.id) || 0) >= f.every); due.forEach((f) => last.set(f.id, t));
      const all = symbols(), n = Math.ceil(all.length / BATCH), jobs = due.map((f) => one(f.id, f.source, f.url, f.company));
      for (let i = 0; i < Math.min(PER_PASS, n); i++) { const k = turn++ % n; jobs.push(one("yahoo", "Yahoo Finance", yahooUrl(all.slice(k * BATCH, (k + 1) * BATCH)), false)); }
      const got = await Promise.all(jobs); if (got.length && got.every((g) => !g)) throw new Error("no news feed answered");
      const by = new Map(); for (const i of got.flat()) if (i && i.id && i.link && /^https?:\/\//.test(i.link) && !(i.time && t - i.time > MAX_AGE)) by.set(i.id, i);
      return [...by.values()];
    },
    status: () => [...status.entries()].map(([id, s]) => ({ id, ...s })),
  };
}
module.exports = { createHeadlines, FEEDS, yahooUrl };
