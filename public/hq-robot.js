/* Bot HQ's robots. Each was modelled in 3D and rendered once, at high quality, by tools/robots/bake.js; public/robots/ holds the
 * pictures: one strip per robot with its head at seven angles, then body, upper arm and forearm. Every frame this file only
 * places those pictures and draws the live parts (eyes, chest screen, glow, movement), so 25 robots are cheap on any device. */
(function (root) {
  "use strict";
  const PITCH = 0.15, SP = Math.sin(PITCH), CP = Math.cos(PITCH), YAWS = [0, 0.17, -0.17, 0.34, -0.34, 0.5, -0.5], CELL = 224;
  // each part's picture: the middle of the view and half its size, in head-widths
  const PART = { head: { cx: 0, cy: 0.24, hs: 1.52 }, body: { cx: 0, cy: -1.72, hs: 1.12 }, upper: { cx: 0, cy: -0.2, hs: 0.46 }, fore: { cx: 0, cy: -0.3, hs: 0.58 } };
  // shell: 0 pearl ceramic, 1 titanium, 2 orange. shape: 0 soft square, 1 round, 2 wide. ears: 0 discs, 1 fins, 2 studs.
  // top: 0 antenna, 1 twin antennas, 2 crest, 3 cap, 4 hard hat, 5 dish, 6 halo, 7 top hat, 8 explorer hat. extra: 1 monocle, 2 glasses, 3 shoulder armour
  const M = (shell, shape, ears, top, extra = 0) => ({ shell, shape, ears, top, extra });
  const MODELS = { swing: M(0, 0, 0, 0), day: M(0, 2, 1, 1), quant: M(0, 1, 2, 1, 2), "news-wire": M(0, 0, 0, 5), "pf-aggressive": M(0, 2, 1, 2, 3), "pf-average": M(0, 1, 0, 0), "pf-safety": M(0, 1, 2, 6),
    hof: M(2, 0, 0, 7), risk: M(2, 2, 1, 2, 3), coach: M(2, 1, 0, 3), spider: M(2, 1, 0, 0, 1), brief: M(2, 0, 2, 0), premarket: M(2, 2, 0, 1), scout: M(2, 1, 2, 8), research: M(2, 0, 0, 0, 2), fixer: M(2, 2, 2, 4) };
  const DESK = [M(1, 0, 2, 0), M(1, 1, 0, 1), M(1, 2, 1, 0), M(1, 0, 1, 2), M(1, 1, 2, 0), M(1, 2, 0, 1), M(1, 0, 0, 1), M(1, 1, 1, 2), M(1, 2, 2, 0)];
  const modelOf = (id, n = 0) => MODELS[id] || DESK[n % DESK.length];

  // ---- pictures: loaded once each, when a robot first appears
  const strips = new Map(); let failed = 0;
  function strip(id, n) { const f = MODELS[id] ? id : "desk" + (n % DESK.length); let s = strips.get(f); if (!s) { s = { img: new Image(), ok: false, bad: false }; strips.set(f, s); s.img.onload = () => { s.ok = true; }; s.img.onerror = () => { s.bad = true; failed++; }; s.img.src = "/robots/" + f + ".webp?v=1"; } return s; }

  // ask for every picture as the page opens, ahead of the data requests, so the robots are there when the globe is clicked
  if (typeof document !== "undefined") { for (const id of Object.keys(MODELS)) strip(id, 0); DESK.forEach((_, i) => strip("desk", i)); }

  // ---- live parts
  const GLOW = new Map(); // soft glows are pictures too: canvas shadows are slow
  function glow(c, x, y, r, rgb, a) { let g = GLOW.get(rgb); if (!g) { g = document.createElement("canvas"); g.width = g.height = 64; const k = g.getContext("2d"), q = k.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, `rgba(${rgb},1)`); q.addColorStop(0.35, `rgba(${rgb},.38)`); q.addColorStop(1, `rgba(${rgb},0)`); k.fillStyle = q; k.fillRect(0, 0, 64, 64); GLOW.set(rgb, g); } const old = c.globalAlpha; c.globalAlpha = old * a; c.globalCompositeOperation = "lighter"; c.drawImage(g, x - r, y - r, r * 2, r * 2); c.globalCompositeOperation = "source-over"; c.globalAlpha = old; }
  const ICON = { hof: [[-.7, -.15, .7, -.15, .7, .65, -.7, .65, -.7, -.15], [-.28, -.15, -.28, -.5, .28, -.5, .28, -.15], [-.7, .2, .7, .2]], risk: [[0, -.75, .62, -.48, .55, .2, 0, .75, -.55, .2, -.62, -.48, 0, -.75], [-.25, 0, -.05, .2, .3, -.22]], coach: [[-.7, .6, -.7, -.6, .7, -.6, .7, .6, -.7, .6], [-.4, .25, -.1, -.1, .1, .1, .42, -.3], [.18, -.3, .42, -.3, .42, -.06]],
    spider: [[.2, .2, .7, .7], "o-.15,-.15,.48"], brief: [[-.55, -.35, .35, -.35, .35, .35, .15, .6, -.35, .6, -.55, .35, -.55, -.35], [.35, -.2, .65, -.2, .65, .2, .35, .2], [-.3, -.75, -.3, -.52], [.05, -.75, .05, -.52]], premarket: [[-.8, .4, .8, .4], [-.45, .4, -.4, .1, -.2, -.1, 0, -.16, .2, -.1, .4, .1, .45, .4], [0, -.7, 0, -.45], [-.6, -.4, -.45, -.22], [.6, -.4, .45, -.22]],
    scout: ["o0,0,.68", [0, -.4, .16, 0, 0, .4, -.16, 0, 0, -.4]], research: [[0, -.35, 0, .6], [0, -.35, -.3, -.5, -.75, -.5, -.75, .45, -.3, .45, 0, .6, .3, .45, .75, .45, .75, -.5, .3, -.5, 0, -.35]], fixer: [[-.6, .6, .15, -.15], [.15, -.15, .1, -.5, .4, -.72], [.15, -.15, .5, -.1, .72, -.4]] };
  function chest(c, o, r, rgb) { // trading bots show their own account's real line; the heads show what they do
    const w = r * 0.56, h2 = r * 0.33; c.strokeStyle = `rgb(${rgb})`; c.lineWidth = Math.max(1, r * 0.045); c.lineJoin = c.lineCap = "round";
    const ic = ICON[o.id]; if (ic) { const s = r * 0.2; for (const p of ic) { c.beginPath(); if (typeof p === "string") { const [x, y, q] = p.slice(1).split(",").map(Number); c.arc(x * s, y * s, q * s, 0, 7); } else for (let i = 0; i < p.length; i += 2) i ? c.lineTo(p[i] * s, p[i + 1] * s) : c.moveTo(p[i] * s, p[i + 1] * s); c.stroke(); } }
    else { const v = (o.line || []).filter(Number.isFinite), n = v.length; let mn = Infinity, mx = -Infinity; for (const q of v) { if (q < mn) mn = q; if (q > mx) mx = q; } const flat = n < 2 || mx === mn;
      c.beginPath(); if (flat) { c.moveTo(-w / 2, 0); c.lineTo(w / 2, 0); } else v.forEach((q, i) => { const X = -w / 2 + (i / (n - 1)) * w, Y = h2 / 2 - ((q - mn) / (mx - mn)) * h2; i ? c.lineTo(X, Y) : c.moveTo(X, Y); }); c.stroke();
      const f = (o.t * 0.45 + o.seed * 0.31) % 1, i = flat ? 0 : f * (n - 1), a = Math.floor(i), y = flat ? 0 : h2 / 2 - (((v[a] + ((v[a + 1] ?? v[a]) - v[a]) * (i - a)) - mn) / (mx - mn)) * h2; glow(c, -w / 2 + f * w, y, r * 0.15, rgb, 0.95); }
    c.lineJoin = "miter"; c.lineCap = "butt"; }
  function eyes(c, o, m, yaw, r, rgb) {
    const vb = m.shape === 0 ? [0.90, 0.74] : m.shape === 1 ? [0.86, 0.80] : [1.0, 0.72], q = (o.t * 0.31 + o.seed * 0.377) % 1, blink = q < 0.022 ? 1 - Math.sin((q / 0.022) * Math.PI) * 0.93 : 1, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const at = (x, y) => { const z = (vb[1] + 0.055) * Math.sqrt(Math.max(0, 1 - (x / 1.32) ** 2 - (y / 1.22) ** 2)) - 0.10; return [(x * cy + z * sy) * r, -(y * CP - (z * cy - x * sy) * SP) * r, Math.max(0.35, Math.cos(yaw + x * 0.5))]; };
    const sx = Math.max(-0.05, Math.min(0.05, o.look * 0.06)), happy = o.mood > 0;
    for (const d of [-1, 1]) { const [X, Y, f] = at(d * 0.33 + sx, 0.02), w = r * 0.125 * f, h = r * (o.talking ? 0.20 : 0.185) * blink; glow(c, X, Y, r * 0.42, rgb, 0.50); c.fillStyle = `rgb(${rgb})`;
      if (happy && blink > 0.5) { c.strokeStyle = c.fillStyle; c.lineWidth = r * 0.095; c.lineCap = "round"; c.beginPath(); c.ellipse(X, Y + r * 0.07, w * 1.15, r * 0.16, 0, Math.PI * 1.08, Math.PI * 1.92); c.stroke(); c.lineCap = "butt"; }
      else { c.beginPath(); c.roundRect(X - w, Y - h, w * 2, h * 2, Math.min(w, h)); c.fill(); c.fillStyle = "rgba(255,255,255,.55)"; c.beginPath(); c.roundRect(X - w * 0.6, Y - h * 0.72, w * 1.2, h * 0.62, Math.min(w, h) * 0.5); c.fill(); } }
    if (o.talking) { c.strokeStyle = `rgba(${rgb},.95)`; c.lineWidth = Math.max(1, r * 0.04); for (let i = -4; i <= 4; i++) { const [X, Y] = at(i * 0.062 + sx, -0.29), k = r * (0.02 + 0.075 * Math.abs(Math.sin(o.t * 13 + i * 1.7)) * (1 - Math.abs(i) / 6)); c.beginPath(); c.moveTo(X, Y - k); c.lineTo(X, Y + k); c.stroke(); } }
  }
  const S = new Map(); // where each robot's head and arms are now, eased towards where they should be
  /* o: { id, n, x, y (middle of the head), r (half the head's width), t (seconds), seed, talking, listening, look (−1 left … 1 right), mood (1, −1, 0), tone (rgb text), line } */
  function draw(c, o) {
    const m = modelOf(o.id, o.n), r = o.r, s = S.get(o.id) || { yaw: 0, a: [0, 0], t: o.t }; S.set(o.id, s); const dt = Math.min(0.1, Math.max(0, o.t - s.t)); s.t = o.t;
    const idle = Math.sin(Math.floor(o.t * 0.24 + o.seed * 0.61) * 12.9898 + o.seed * 4.1), want = o.look || idle * 0.55; s.yaw += (want * 0.52 - s.yaw) * Math.min(1, dt * 7);
    for (const i of [0, 1]) s.a[i] += ((o.talking ? (i === o.hand ? 1 : 0.35) : o.listening ? 0.22 : 0) - s.a[i]) * Math.min(1, dt * 6);
    let yi = 0; YAWS.forEach((v, i) => { if (Math.abs(v - s.yaw) < Math.abs(YAWS[yi] - s.yaw)) yi = i; }); const float = Math.sin(o.t * 1.5 + o.seed * 1.9) * r * 0.045, pic = strip(o.id, o.n);
    const x = o.x, y = o.y + float, rgb = o.tone;
    // hover light on the floor
    c.save(); c.translate(x, o.y + r * 2.74); c.scale(1, 0.26); glow(c, 0, 0, r * 1.15, "255,140,30", 0.34 - (float / r) * 1.6); c.strokeStyle = o.talking ? "rgba(255,153,31,.9)" : "rgba(255,153,31,.34)"; c.lineWidth = 1.4; c.beginPath(); c.arc(0, 0, r * 0.66, 0, 7); c.stroke(); if (o.talking) { const k = (o.t * 1.3) % 1; c.strokeStyle = `rgba(255,153,31,${0.7 * (1 - k)})`; c.beginPath(); c.arc(0, 0, r * (0.66 + k * 0.6), 0, 7); c.stroke(); } c.restore();
    if (!pic.ok) { if (pic.bad) plain(c, o, x, y, r); else { c.strokeStyle = "rgba(255,153,31,.35)"; c.lineWidth = 2; c.beginPath(); c.arc(x, y, r * 0.5, o.t * 5, o.t * 5 + 4); c.stroke(); } return; }
    const put = (i, P, X, Y) => { const k = P.hs * r; c.drawImage(pic.img, i * CELL, 0, CELL, CELL, X + P.cx * r - k, Y - P.cy * r - k, k * 2, k * 2); };
    const arm = (d, i) => { const k = s.a[i], sway = Math.sin(o.t * 1.5 + o.seed + i) * 0.04, a1 = 0.30 + k * 0.62 + sway, a2 = a1 + 0.10 + k * (1.45 + Math.sin(o.t * 7 + i) * 0.26); c.save(); c.translate(x + d * r * 0.80, y + r * 1.27); c.scale(d, 1); c.rotate(-a1); put(8, PART.upper, 0, 0); c.translate(0, r * 0.42 * CP); c.rotate(a1 - a2); put(9, PART.fore, 0, 0); c.restore(); };
    arm(-1, 0); arm(1, 1); put(7, PART.body, x, y + float * 0.25);
    c.save(); c.translate(x, y + float * 0.25 + r * 1.575); glow(c, 0, 0, r * 0.5, rgb, 0.16); chest(c, o, r, rgb); c.restore();
    const nod = o.talking ? Math.sin(o.t * 6.2 + o.seed) * 0.035 : Math.sin(o.t * 0.8 + o.seed) * 0.018; c.save(); c.translate(x, y + r * 0.8); c.rotate(nod); c.translate(0, -r * 0.8); put(yi, PART.head, 0, 0); eyes(c, o, m, YAWS[yi], r, rgb);
    if (o.talking && (m.top === 0 || m.top === 6)) glow(c, Math.sin(YAWS[yi]) * -0.05 * r, -r * (m.top ? 1.1 : 1.24), r * (0.45 + 0.12 * Math.sin(o.t * 14)), "255,160,50", 0.8); c.restore();
  }
  function plain(c, o, x, y, r) { const m = modelOf(o.id, o.n), col = ["#d9d4cb", "#77726b", "#e88420"][m.shell]; c.fillStyle = col; c.beginPath(); c.roundRect(x - r * 0.55, y + r * 0.95, r * 1.1, r * 1.3, r * 0.45); c.fill(); c.beginPath(); c.roundRect(x - r, y - r * 0.75, r * 2, r * 1.5, r * 0.5); c.fill(); c.fillStyle = "#0b0a09"; c.beginPath(); c.roundRect(x - r * 0.76, y - r * 0.5, r * 1.52, r, r * 0.32); c.fill(); c.beginPath(); c.roundRect(x - r * 0.4, y + r * 1.3, r * 0.8, r * 0.55, r * 0.12); c.fill(); c.save(); c.translate(x, y); eyes(c, o, m, 0, r, o.tone); c.translate(0, r * 1.575); chest(c, o, r, o.tone); c.restore(); }
  const api = { draw, glow, modelOf, MODELS, DESK, YAWS, PART, CELL, ready: () => [...strips.values()].filter((x) => x.ok).length, failed: () => failed };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.MDRobot = api;
})(typeof window !== "undefined" ? window : globalThis);
