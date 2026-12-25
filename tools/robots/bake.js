/* Renders the Bot HQ robots (robot.glsl) into public/robots/*.webp. Run only after changing the models:
 *   node tools/robots/bake.js                 every robot, final quality
 *   node tools/robots/bake.js sheet out.png   one quick picture of all of them, to judge a design
 * It uses Microsoft Edge or Chrome without a window, drawing on the processor, and sends nothing outside this computer. */
"use strict";
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), os = require("node:os"), { spawn } = require("node:child_process");
const R = require("../../public/hq-robot.js"), sheet = process.argv[2] === "sheet" ? process.argv[3] || "sheet.png" : null, only = sheet ? null : process.argv[2];
const EXE = [process.env.BROWSER_EXE, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((f) => f && fs.existsSync(f));
if (!EXE) throw new Error("Needs Microsoft Edge or Chrome (or set BROWSER_EXE)");
const jobs = [...Object.entries(R.MODELS), ...R.DESK.map((m, i) => ["desk" + i, m])].filter(([id]) => !only || only.split(",").includes(id)), OUT = path.join(__dirname, "../../public/robots");
const cfg = { jobs, yaws: R.YAWS, part: R.PART, cell: R.CELL, sheet: !!sheet, frag: fs.readFileSync(path.join(__dirname, "robot.glsl"), "utf8") };
function page() { // runs in the browser
  const log = (m) => fetch("/log", { method: "POST", body: String(m) });
  (async () => {
    const cv = document.createElement("canvas"), gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false }); if (!gl) throw new Error("no WebGL");
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }, pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}")); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, CFG.frag)); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr)); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); const a = gl.getAttribLocation(pr, "a"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    const U = Object.fromEntries(["res", "view", "part", "yaw", "shape", "ears", "topk", "extra", "shell"].map((k) => [k, gl.getUniformLocation(pr, k)])), SHELL = [[0.66, 0.635, 0.60], [0.095, 0.090, 0.086], [0.80, 0.165, 0.004]], NAMES = ["head", "body", "upper", "fore"];
    await log("shader ready");
    const shot = (m, part, yaw, px) => { const P = CFG.part[part]; if (cv.width !== px) cv.width = cv.height = px; gl.viewport(0, 0, px, px); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform2f(U.res, px, px); gl.uniform4f(U.view, P.cx, P.cy, P.hs, 0); gl.uniform1f(U.part, NAMES.indexOf(part)); gl.uniform1f(U.yaw, yaw); gl.uniform1f(U.shape, m.shape); gl.uniform1f(U.ears, m.ears); gl.uniform1f(U.topk, m.top); gl.uniform1f(U.extra, m.extra); gl.uniform3fv(U.shell, SHELL[m.shell]); gl.drawArrays(gl.TRIANGLES, 0, 3); return cv; };
    const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const k = c.getContext("2d"); k.imageSmoothingQuality = "high"; return [c, k]; }, send = async (c, name, type) => { const b = await new Promise((r) => c.toBlob(r, type, 0.9)); await fetch("/save?name=" + name, { method: "POST", body: b }); };
    if (CFG.sheet) { const cols = 9, r = 62, W = 178, H = 290, [c, k] = canvas(cols * W, Math.ceil(CFG.jobs.length / cols) * H); k.fillStyle = "#0b0a08"; k.fillRect(0, 0, c.width, c.height);
      for (let i = 0; i < CFG.jobs.length; i++) { const [id, m] = CFG.jobs[i], x = (i % cols) * W + W / 2, y = Math.floor(i / cols) * H + 104, put = (part, X, Y, yaw = 0) => { const P = CFG.part[part], q = P.hs * r; k.drawImage(shot(m, part, yaw, Math.round(q * 2)), X + P.cx * r - q, Y - P.cy * r - q, q * 2, q * 2); };
        for (const d of [-1, 1]) { k.save(); k.translate(x + d * r * 0.80, y + r * 1.27); k.scale(d, 1); k.rotate(-0.3); put("upper", 0, 0); k.translate(0, r * 0.415); k.rotate(-0.1); put("fore", 0, 0); k.restore(); }
        put("body", x, y); put("head", x, y, [0, 0.34, -0.34][i % 3]); k.fillStyle = "#999"; k.font = "11px monospace"; k.textAlign = "center"; k.fillText(id, x, y + 180); }
      await send(c, "sheet", "image/png"); }
    else for (const [id, m] of CFG.jobs) { const n = CFG.yaws.length + 3, [c, k] = canvas(CFG.cell * n, CFG.cell); for (let i = 0; i < n; i++) { const part = i < CFG.yaws.length ? "head" : NAMES[i - CFG.yaws.length + 1]; k.drawImage(shot(m, part, part === "head" ? CFG.yaws[i] : 0, Math.round(CFG.cell * 1.5)), i * CFG.cell, 0, CFG.cell, CFG.cell); gl.finish(); } await send(c, id, "image/webp"); }
    await fetch("/done", { method: "POST" });
  })().catch(async (e) => { await log("FAILED " + (e.stack || e)); await fetch("/done?bad=1", { method: "POST" }); });
}
let child, code = 0; const t0 = Date.now(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "robot-bake-")), left = setTimeout(() => finish(1, "timed out"), 10 * 60e3);
function finish(c, why) { clearTimeout(left); if (why) console.error(why); code = c; child.kill(); srv.close(); srv.closeAllConnections(); console.log(`${c ? "failed" : "done"} in ${Math.round((Date.now() - t0) / 1000)}s`); process.exitCode = code; }
const srv = http.createServer((q, r) => { const u = new URL(q.url, "http://x"), parts = []; q.on("data", (b) => parts.push(b)); q.on("end", () => { const b = Buffer.concat(parts);
  if (u.pathname === "/") { r.setHeader("content-type", "text/html"); return r.end("<!doctype html><script>const CFG=" + JSON.stringify(cfg).replace(/</g, "\\u003c") + ";(" + page + ")()</script>"); }
  r.end("ok"); if (u.pathname === "/log") console.log(b.toString().slice(0, 2000)); if (u.pathname === "/done") finish(u.searchParams.has("bad") ? 1 : 0);
  if (u.pathname === "/save") { const name = u.searchParams.get("name"); if (sheet) fs.writeFileSync(sheet, b); else if (/^[a-z0-9-]+$/.test(name)) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name + ".webp"), b); console.log(name, Math.round(b.length / 1024) + " KB"); } } }); });
srv.listen(0, "127.0.0.1", () => { child = spawn(EXE, ["--headless=new", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-gpu-watchdog", "--no-first-run", "--disable-extensions", "--user-data-dir=" + dir, `http://127.0.0.1:${srv.address().port}/`], { stdio: "ignore" }); });
