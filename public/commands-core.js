/* Typed commands, Bloomberg style: "AAPL FA", "NVDA OPT", "EQS". Pure; tests/commands-core.test.js. */
(function (root, factory) { const api = factory(); if (typeof module === "object" && module.exports) module.exports = api; else root.MDCommands = api; })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // [codes, what it opens, needs a symbol]
  const LIST = [
    ["DES", "Company summary", 1], ["GP", "Live chart on the Trade Desk", 1], ["FA", "Financial statements", 1], ["DCF", "What it could be worth (DCF)", 1], ["OPT", "Options and expected move", 1], ["CN", "Company news", 1], ["ANR", "Analyst estimates", 1], ["HDS", "Who owns it", 1],
    ["CF", "What changed in the last quarterly report", 1], ["PLAN", "One-page trade plan", 1], ["BUY", "Practice buying it", 1], ["SHORT", "Practice shorting it", 1], ["ALRT", "Set a price alert", 1], ["WORK", "Workspace following it", 1],
    ["EQS", "Stock screener", 0], ["ECO", "Calendar: earnings, dividends, economy, Fed", 0], ["PORT", "My Portfolio", 0], ["RISK", "Risk and stress testing", 0], ["BOTS", "Bots against the S&P 500", 0], ["MAP", "S&P 500 heatmap", 0], ["TOP", "News", 0], ["WEI", "World markets", 0], ["MACRO", "Economic data", 0], ["TRADE", "Trade Desk", 0], ["PAST", "Practice a past day", 0], ["JRNL", "Decision journal", 0], ["HELP", "Every command", 0],
  ].map(([code, name, sym]) => ({ code, name, sym: !!sym }));
  const ALIAS = { OMON: "OPT", OPTIONS: "OPT", NEWS: "CN", CHART: "GP", G: "GP", FIN: "FA", SCREEN: "EQS", SCREENER: "EQS", CAL: "ECO", CALENDAR: "ECO", EVTS: "ECO", ALERT: "ALRT", PORTFOLIO: "PORT", HEATMAP: "MAP", WORKSPACE: "WORK", SELL: "SHORT", HELP: "HELP", "?": "HELP", FILINGS: "CF" };
  const find = (w) => LIST.find((c) => c.code === (ALIAS[w] || w)) || null, SYM = /^[A-Z0-9^][A-Z0-9.\-^=]{0,14}$/;
  // current: the symbol already open, used when a command that needs one is typed alone
  function parse(text, current = null) {
    const w = String(text || "").trim().toUpperCase().replace(/\s*<?GO>?$/, "").replace(/\s+(US|EQUITY|US EQUITY)(?=\s|$)/g, "").split(/\s+/).filter(Boolean); if (!w.length || w.length > 2) return null;
    if (w.length === 2) { let [s, c] = w, f = find(c); if (!f) { f = find(s); if (f) s = c; } if (!f || !SYM.test(s)) return null; if (f.sym) return { sym: s, ...pick(f) }; if (f.code === "NEWS" || f.code === "TOP") return { sym: s, ...pick(find("CN")) }; return null; }
    const f = LIST.find((c) => c.code === w[0]) || (ALIAS[w[0]] && w[0].length > 1 ? find(w[0]) : null) || (w[0] === "?" ? find("HELP") : null); if (!f) return null; if (f.sym) return current ? { sym: current, ...pick(f) } : null; return { sym: null, ...pick(f) };
  }
  const pick = (f) => ({ code: f.code, name: f.name });
  const suggest = (text) => { const w = String(text || "").trim().toUpperCase().split(/\s+/); if (w.length !== 2 || !SYM.test(w[0])) return []; const hit = (c) => (c.code.startsWith(w[1]) ? 2 : new RegExp("\\b" + w[1].replace(/[^A-Z0-9]/g, "")).test(c.name.toUpperCase()) ? 1 : 0);
    return LIST.filter((c) => c.sym && hit(c)).sort((a, b) => hit(b) - hit(a)).map((c) => ({ sym: w[0], ...pick(c) })); };
  return { LIST, parse, suggest };
});
