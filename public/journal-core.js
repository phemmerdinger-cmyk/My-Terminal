/* Decision journal: why a trade was made, what would prove it wrong, and how it turned out. Pure logic. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.MDJournalCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const MAX = 200, text = (s, n) => String(s == null ? "" : s).trim().slice(0, n);
  const pos = (x) => { const n = parseFloat(x); return Number.isFinite(n) && n > 0 ? n : null; };
  const OUT = { SELL: "long", COVER: "short" }, IN = { BUY: "long", SHORT: "short" };
  function make(f, now = Date.now()) {
    const symbol = text(f.symbol, 12).toUpperCase(), dir = f.dir === "short" ? "short" : "long", entry = pos(f.entry), stop = pos(f.stop), target = pos(f.target), why = text(f.why, 1200), wrong = text(f.wrong, 600);
    if (!/^[A-Z0-9^][A-Z0-9.\-=^]{0,11}$/.test(symbol)) return { error: "Enter a ticker, like AAPL." };
    if (why.length < 10) return { error: "Write your reason in a sentence." };
    if (!wrong && !stop) return { error: "Say what would prove you wrong, or set an exit price." };
    if (entry && stop && (dir === "long" ? stop >= entry : stop <= entry)) return { error: dir === "long" ? "For a buy, the exit price should be below your entry." : "For a short, the exit price should be above your entry." };
    const c = Math.round(+f.confidence);
    return { entry: { id: now.toString(36) + Math.random().toString(36).slice(2, 6), at: +f.at > 0 ? +f.at : now, symbol, dir, entry, stop, target, why, wrong, confidence: c >= 1 && c <= 5 ? c : 3, tradeId: f.tradeId ?? null, closed: null } };
  }
  function close(e, f, now = Date.now()) {
    const exit = pos(f.exit); if (!exit) return { error: "Enter the price you got out at." };
    if (!e.entry) return { error: "This entry has no entry price, so a result can't be worked out." };
    const ret = (e.dir === "short" ? 1 - exit / e.entry : exit / e.entry - 1) * 100;
    return { entry: { ...e, closed: { at: now, exit, ret: +ret.toFixed(2), followed: f.followed === true || f.followed === "yes", lesson: text(f.lesson, 800) } } };
  }
  const add = (list, e) => [e, ...(list || [])].slice(0, MAX);
  const planRatio = (e) => (e.entry && e.stop && e.target && e.entry !== e.stop ? +(Math.abs(e.target - e.entry) / Math.abs(e.entry - e.stop)).toFixed(1) : null);
  // My Trader fills not yet written up: opening fills only (sym, t, price come from the paper account as recorded)
  function unlogged(trades, list, n = 6) {
    const have = new Set((list || []).map((e) => e.tradeId).filter((x) => x != null));
    return (trades || []).filter((t) => IN[t.side] && !have.has(t.id)).slice(0, n).map((t) => ({ id: t.id, symbol: t.sym, dir: IN[t.side], entry: t.price, at: t.t }));
  }
  // the first closing fill after the entry, to prefill the exit price
  function exitFill(trades, e) {
    return (trades || []).filter((t) => t.sym === e.symbol && OUT[t.side] === e.dir && t.t > e.at && t.price > 0).sort((a, b) => a.t - b.t)[0] || null;
  }
  function stats(list) {
    const done = (list || []).filter((e) => e.closed), avg = (a) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null), rets = (l) => l.map((e) => e.closed.ret);
    const w = done.filter((e) => e.closed.ret > 0), group = (f) => { const g = done.filter(f); return { n: g.length, avg: avg(rets(g)) }; };
    return { open: (list || []).length - done.length, closed: done.length, winRate: done.length ? Math.round(w.length / done.length * 100) : null, avgWin: avg(rets(w)), avgLoss: avg(rets(done.filter((e) => e.closed.ret <= 0))),
      followed: group((e) => e.closed.followed), broke: group((e) => !e.closed.followed), sure: group((e) => e.confidence >= 4), unsure: group((e) => e.confidence <= 2), enough: done.length >= 20 };
  }
  return { make, close, add, planRatio, unlogged, exitFill, stats };
});
