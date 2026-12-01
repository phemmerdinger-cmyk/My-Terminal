// Strategy scout: reads free research feeds (arXiv quantitative finance, Quantocracy, Alpha Architect, Quantpedia)
// and keeps the posts that describe a trading strategy, tagged by family and matched to the Backtest lab strategy that
// comes closest. Rules only (no AI, $0). Pure functions; the Spider job in web/spider.js does the fetching.
"use strict";

const FEEDS = Object.freeze([
  { key: "arxiv", name: "arXiv · Quantitative Finance", url: "https://export.arxiv.org/api/query?search_query=cat:q-fin.TR+OR+cat:q-fin.PM&sortBy=submittedDate&sortOrder=descending&max_results=40", academic: true },
  { key: "quantocracy", name: "Quantocracy", url: "https://quantocracy.com/feed/" },
  { key: "alphaarchitect", name: "Alpha Architect", url: "https://alphaarchitect.com/feed/" },
  { key: "quantpedia", name: "Quantpedia", url: "https://quantpedia.com/feed/" },
]);

// family → words that signal it, and the Backtest lab strategy (public/quant.js) that approximates it
const FAMILIES = [
  ["Time-series momentum / trend following", /\b(time[- ]series momentum|trend[- ]follow\w*|tsmom|managed futures|cta\b)/i, "tsmom"],
  ["Cross-sectional momentum", /\b(cross[- ]sectional momentum|momentum (factor|strateg\w*|portfolio\w*|effect)|winners? (minus|and) losers?|relative strength)/i, "momentum"],
  ["Mean reversion", /\b(mean[- ]revers\w*|short[- ]term reversal|reversal (effect|strateg\w*)|overreaction)/i, "meanrev"],
  ["Pairs / statistical arbitrage", /\b(pairs? trading|statistical arbitrage|stat[- ]arb|cointegrat\w*)/i, null],
  ["Value", /\b(value (factor|investing|premium|strateg\w*)|book[- ]to[- ]market|earnings yield|cheap stocks)/i, "multifactor"],
  ["Quality / profitability", /\b(quality (factor|minus junk|investing)|gross profitab\w*|piotroski|f-score)/i, "multifactor"],
  ["Low volatility / betting against beta", /\b(low[- ]vol(atility)?( anomaly| factor| stocks)?|betting against beta|low[- ]beta|minimum variance)/i, "riskparity"],
  ["Risk parity / allocation", /\b(risk parity|asset allocation|tactical (asset )?allocation|volatility target\w*|vol[- ]target\w*)/i, "riskparity"],
  ["Carry", /\b(carry (trade|strateg\w*|factor)|term premium|roll yield)/i, null],
  ["Volatility / options", /\b(volatility risk premium|vix|variance swap|option[- ]selling|covered call|put[- ]writ\w*|straddle)/i, null],
  ["Seasonality / calendar", /\b(seasonalit\w*|calendar (effect|anomal\w*)|turn[- ]of[- ]the[- ]month|day[- ]of[- ]the[- ]week|overnight (return|effect)|january effect)/i, null],
  ["Technical rule", /\b(moving[- ]average (crossover|rule|strateg\w*)|rsi\b|bollinger|breakout strateg\w*|technical (trading )?rule)/i, "smacross"],
  ["Machine learning", /\b(machine learning|deep learning|neural network|reinforcement learning|random forest|gradient boost\w*|transformer)/i, null],
  ["Sentiment / alternative data", /\b(sentiment|news[- ]based|text(ual)? analysis|alternative data|social media)/i, null],
];
// must look like a strategy, not news, a book review or a podcast
const STRATEGY_WORD = /\b(strateg\w*|portfolio\w*|trading (rule|system|signal)|anomal\w*|factor\w*|premium|alpha|backtest\w*|returns?|predict\w*)\b/i;
const NOISE = /\b(podcast|webinar|interview|job (opening|posting)|hiring|conference|book review|newsletter|sponsored|giveaway|weekly (roundup|digest)|links? (of the|for the) week)\b/i;

function classify(item) {
  const text = `${item.title || ""} ${item.summary || ""}`;
  if (NOISE.test(item.title || "")) return null;
  const fam = FAMILIES.filter(([, re]) => re.test(text));
  if (!fam.length || !STRATEGY_WORD.test(text)) return null;
  const backtest = (fam.find((f) => f[2]) || [])[2] || null;
  return { families: fam.map((f) => f[0]), backtest, score: fam.length + (backtest ? 1 : 0) + (/\bbacktest\w*|out[- ]of[- ]sample|sharpe/i.test(text) ? 1 : 0) };
}

// feeds: [{ feed: FEEDS[i], items: [{title, link, summary, time}] }] → best-first strategy ideas, one per link
function scout(feeds, { now = Date.now(), maxAgeDays = 21, seen = {}, limit = 6 } = {}) {
  const out = [], links = new Set();
  for (const { feed, items } of feeds || []) for (const it of items || []) {
    const link = String(it.link || "").replace(/^http:\/\//, "https://");
    if (!/^https:\/\//.test(link) || links.has(link) || seen[link]) continue;
    if (it.time && now - it.time > maxAgeDays * 864e5) continue;
    const c = classify(it); if (!c) continue;
    links.add(link);
    out.push({ title: String(it.title).replace(/\s+/g, " ").trim().slice(0, 200), link, summary: String(it.summary || "").slice(0, 400), time: it.time || null,
      source: feed.name, academic: !!feed.academic, ...c, score: c.score + (feed.academic ? 0.5 : 0) });
  }
  return out.sort((a, b) => b.score - a.score || (b.time || 0) - (a.time || 0)).slice(0, limit);
}

const LAB_NAMES = { tsmom: "Time-series momentum (Moskowitz–Ooi–Pedersen)", momentum: "Momentum", meanrev: "Mean reversion", multifactor: "Multi-factor", riskparity: "Risk parity", smacross: "Moving-average crossover" };
module.exports = { FEEDS, FAMILIES, classify, scout, LAB_NAMES };
