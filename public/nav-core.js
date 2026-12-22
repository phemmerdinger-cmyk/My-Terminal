/* Menu grouping: related pages share one menu entry and a row of tabs. Every page keeps its own address (#dcf, #backtest…). */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.MDNavCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  // [menu label, [page, tab label]…]; the first page available is the one the menu opens
  const SETS = [
    ["Heatmap & Analysis", ["nyse", "Heatmap"], ["analysis", "Analysis"]],
    ["Settings & Health", ["health", "Data Health"], ["studio-settings", "Appearance"]],
    ["Financials & DCF", ["fin", "Financials"], ["dcf", "DCF Valuation"]],
    ["Market Intelligence", ["studio-research", "Findings"], ["studio-graph", "Market Charts"], ["studio-ask", "Research Assistant"]],
    ["Quant & Backtests", ["quant", "Quant Lab"], ["backtest", "Backtest Lab"], ["studio-strategies", "Strategies"], ["studio-quant", "Quant Audit"]],
    ["Risk & Stress", ["risk", "Risk & Stress"], ["studio-scenario", "Shock Simulator"]],
  ];
  const setOf = (page) => SETS.find((s) => s.slice(1).some(([k]) => k === page)) || null;
  // items: [[page, label]…] the group offers → the same list with each set folded into its first available page
  function menu(items) {
    const seen = new Set(), out = [];
    for (const [key, label] of items) {
      const s = setOf(key);
      if (!s) { out.push({ key, label, pages: [key] }); continue; }
      if (seen.has(s)) continue; seen.add(s);
      const pages = s.slice(1).map(([k]) => k).filter((k) => items.some(([i]) => i === k));
      out.push({ key: pages[0], label: s[0], pages });
    }
    return out;
  }
  // the row of tabs for a page, or [] when it stands alone
  function tabs(page, items) {
    const s = setOf(page); if (!s) return [];
    const t = s.slice(1).filter(([k]) => items.some(([i]) => i === k)).map(([key, label]) => ({ key, label, on: key === page }));
    return t.length > 1 ? t : [];
  }
  return { SETS, menu, tabs };
});
