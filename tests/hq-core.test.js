const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../public/hq-core.js");

const swing = { startValue: 30000, value: 31500, spx0: 6000, spxNow: 6300, marketOpen: false, status: "Market closed",
  equity: [{ d: "2026-09-30", v: 30000, spx: 6000 }, { d: "2026-10-31", v: 30900, spx: 6100 }, { d: "2026-11-20", v: 31500, spx: 6300 }],
  trades: [{ t: Date.parse("2026-11-17T15:00:00Z"), side: "SELL", sym: "AAA", pnl: 120, why: "Trailing stop" }, { t: Date.parse("2026-11-18T19:30:00Z"), side: "SELL", sym: "BBB", pnl: -60, why: "Stop-loss" }, { t: Date.parse("2026-11-16T15:00:00Z"), side: "BUY", sym: "AAA", why: "Ranked #1" }],
  plan: { orders: [{ side: "BUY", sym: "CCC", amount: 3000, why: "Ranked #2" }] }, positions: [{ sym: "AAA", value: 3100, pnl: 100 }], lastScan: { riskOff: true } };

test("main bots map to one shape with benchmark and plans", () => {
  const b = C.fromMain("swing", swing);
  assert.equal(b.name, "Swing bot"); assert.equal(+b.ret.toFixed(3), 0.05); assert.equal(+b.benchRet.toFixed(3), 0.05);
  assert.equal(b.plans[0].sym, "CCC"); assert.match(b.detail, /200-day/);
  assert.equal(C.fromMain("swing", null), null);
});

test("monthly grid, drawdowns and when-it-works come from recorded data only", () => {
  const b = C.fromMain("swing", swing);
  assert.deepEqual(C.monthly(b.equity).map((m) => m.m), ["2026-09", "2026-10", "2026-11"]);
  assert.equal(+C.monthly(b.equity)[1].ret.toFixed(3), 0.03);
  assert.equal(+C.drawdowns([{ d: 1, v: 100 }, { d: 2, v: 90 }, { d: 3, v: 95 }])[1].dd.toFixed(4), -0.1);
  const w = C.whenItWorks(b.trades);
  assert.equal(w.weekday.find((x) => x.key === "Tue").pnl, 120);
  assert.equal(w.weekday.find((x) => x.key === "Wed").pnl, -60);
  assert.equal(w.hour.find((x) => x.key === 14).n, 1);
  const s = C.stats(b.trades); assert.equal(s.closed, 2); assert.equal(s.winRate, 0.5); assert.equal(s.profitFactor, 2);
});

test("lab experiments and the activity feed", () => {
  const lab = C.fromLab({ experiments: [{ id: "extra-insider", label: "Swing · insider buying", value: 30300, positions: 2, pending: 1, closed: 0, notice: "x", toughness: { status: "fail" } }] });
  assert.equal(lab[0].group, "lab"); assert.equal(+lab[0].ret.toFixed(3), 0.01); assert.equal(lab[0].toughness.status, "fail");
  const f = C.feed({ spider: { recent: [{ started: 5, label: "Researching NVDA", status: "done" }] }, bots: [C.fromMain("swing", swing)], checks: [{ t: 9, sym: "TGT", verdict: "veto", note: "Spider veto" }] });
  assert.equal(f[0].who, "Swing bot"); assert.ok(f.some((x) => x.kind === "veto")); assert.ok(f.some((x) => x.who === "Analyst"));
  const p = C.pipeline({ spider: { stats: { total: 40, memory: 300 } }, signals: { items: [1, 2] }, swing: { trades: swing.trades, lastScan: { top: [1, 2, 3] }, teamwork: { checks: [1] } } }, Date.parse("2026-11-20T00:00:00Z"));
  assert.deepEqual(p.map((x) => x.value), [40, 300, 2, 3, 1, 3]);
});

test("sparkline buckets, source counts, reshuffle fan and check dots", () => {
  const now = 10 * 3600e3;
  assert.deepEqual(C.buckets([now - 1, now - 31 * 60e3, now - 99 * 3600e3], { now, n: 3 }), [0, 1, 1]);
  const s = C.sourceCounts([{ cat: "insider", u: now - 1 }, { cat: "mover", u: now - 1 }, { cat: "mover", u: now - 1 }], now);
  assert.deepEqual(s.map((x) => x.n), [1, 2, 0, 0]);
  const f = C.fan([{ pnl: 100 }, { pnl: -50 }, { pnl: 30 }, { pnl: 20 }, { pnl: -10 }], { paths: 20 });
  assert.equal(f.paths.length, 20); assert.equal(f.actual.at(-1), 30090); assert.ok(f.p05 <= f.p50 && f.p50 <= f.p95);
  assert.equal(C.fan([{ pnl: 1 }]), null);
  assert.deepEqual(C.dots({ checks: [{ ok: true }, { ok: false }] }), [true, false]);
});

test("scoreboard: all twelve bots, best lead first, untouched accounts last and never counted as winning", () => {
  const now = Date.parse("2026-12-22T20:00:00Z"), t = (id, ret, spx, log = [{ t: now - 3600e3, side: "BUY", sym: "QQQ" }]) => ({ id, name: id, value: 30000 * (1 + ret), start: 30000, ret, spxRet: spx, trades: log.length, log, curve: [{ d: "2026-12-21", r: 0, s: 0 }, { d: "2026-12-22", r: ret, s: spx }], positions: [], pending: [] });
  const desk = C.fromDesk("day", { traders: [{ id: "day", main: true }, t("a", 0.01, 0.02), t("b", -0.01, -0.03), t("c", 0, -0.02, [])] });
  assert.deepEqual(desk.map((x) => x.id), ["a", "b", "c"], "the original trader isn't listed twice"); assert.equal(desk[0].equity[1].v, 30300); assert.equal(desk[0].equity[1].b, 1.02);
  const b = C.board([C.fromMain("swing", swing), ...desk], now);
  assert.deepEqual(b.rows.map((x) => x.id), ["b", "swing", "a", "c"]); assert.equal(b.ahead, 1); assert.equal(b.judged, 3); assert.equal(b.started, 3); assert.equal(b.today, 2); assert.equal(b.rows[3].lead, null);
});
test("needs attention: an expired login shows, a working one doesn't", () => {
  const now = Date.now(), rh = { connected: true, expiresAt: now - 864e5, lastOk: null, lastError: null, overnightNow: false }, titles = (x) => C.attention(x, now).map((a) => a.title).join("|");
  assert.match(titles({ rh }), /expired/); assert.match(titles({ rh: { ...rh, lastError: "HTTP 401" } }), /isn't working/); assert.match(titles({ rh: { ...rh, overnightNow: true } }), /No overnight prices/);
  assert.equal(titles({ rh: { ...rh, lastOk: now - 1000, overnightNow: true } }), ""); assert.match(titles({ rh: { connected: false } }), /off/); assert.equal(titles({}), "");
  const a = C.attention({ my: { value: 30000, positions: [{ sym: "TSLA", value: 6000, stop: null }] }, failed: ["day desk"], bots: [{ id: "x", name: "X", guard: 0.5, stoppedToday: true }] }, now);
  assert.equal(a[0].level, "high"); assert.ok(a.some((x) => /TSLA, 20%/.test(x.text))); assert.ok(a.some((x) => /50% size/.test(x.title)));
});
