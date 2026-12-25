"use strict";
// The FK button's route on a real server, with FRED faked: owner-only, checked, stored encrypted, used, never returned.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path"), os = require("node:os"), fs = require("node:fs");
const PORT = 4700 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`, TMP = fs.mkdtempSync(path.join(os.tmpdir(), "fredkey-"));
const GOOD = "ab12".repeat(8), BAD = "0".repeat(32), DOWN = "d".repeat(32), PW = "fred-test-pw-123";
let srv, cookie, out = "";
const FAKE = `globalThis.fetch = async (u) => { const s = String(u && u.url || u);
  if (s.includes("api.stlouisfed.org")) { if (s.includes("${BAD}")) return new Response("{}", { status: 400 }); if (s.includes("${DOWN}")) throw new Error("timeout");
    return new Response(JSON.stringify({ observations: [{ date: "2026-12-22", value: "4.14" }] })); }
  throw new Error("offline test"); };`;
async function start() {
  srv = spawn(process.execPath, ["-r", path.join(TMP, "fake.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), MODE: "", SITE_PASSWORD: PW, FRED_API_KEY: "", FINNHUB_API_KEY: "", ANTHROPIC_API_KEY: "", GEMINI_API_KEY: "", GITHUB_TOKEN: "", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "", SPIDER: "off", TMPDIR: TMP, TEMP: TMP, TMP } });
  for (const s of [srv.stdout, srv.stderr]) s.on("data", (d) => { out += d; });
  for (let i = 0; i < 75; i++) { try { await fetch(BASE + "/api/health"); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  const r = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PW }) });
  cookie = (r.headers.get("set-cookie") || "").split(";")[0];
}
const stop = () => new Promise((ok) => { srv.once("exit", ok); srv.kill(); });
before(async () => { fs.writeFileSync(path.join(TMP, "fake.js"), FAKE); await start(); });
after(async () => { await stop(); fs.rmSync(TMP, { recursive: true, force: true }); });
const post = (key, h = {}) => fetch(BASE + "/api/fred-key", { method: "POST", headers: { "content-type": "application/json", cookie, ...h }, body: JSON.stringify({ key }) });
const health = async () => (await fetch(BASE + "/api/system/health", { headers: { cookie } })).text();
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));

test("only the owner, on this site, can save a key; it can't be read", async () => {
  assert.equal((await post(GOOD, { cookie: "" })).status, 401);
  assert.equal((await post(GOOD, { "sec-fetch-site": "cross-site" })).status, 405);
  assert.equal((await fetch(BASE + "/api/fred-key", { headers: { cookie } })).status, 405);
});
test("a malformed or refused key changes nothing", async () => {
  assert.equal((await post("not a key")).status, 400); assert.equal((await post(BAD)).status, 400);
  assert.equal(JSON.parse(await health()).config.fredKey, false);
});
test("a good key is used at once, stored encrypted, never returned or logged, and survives a restart", async () => {
  const r = await post(" " + GOOD + "\n"), body = await r.text();
  assert.equal(r.status, 200); assert.deepEqual(JSON.parse(body), { ok: true, works: true, durable: false });
  const h = await health(); assert.equal(JSON.parse(h).config.fredKey, true); assert.ok(!(body + h).includes(GOOD));
  for (const f of files(TMP)) assert.ok(!fs.readFileSync(f, "utf8").includes(GOOD), f);
  await stop(); await start();
  assert.equal(JSON.parse(await health()).config.fredKey, true); assert.ok(!out.includes(GOOD));
});
test("when FRED doesn't answer, the key is kept but not called confirmed", async () => {
  assert.deepEqual(await (await post(DOWN)).json(), { ok: true, works: false, durable: false });
});
