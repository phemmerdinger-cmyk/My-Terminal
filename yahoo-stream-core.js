// Yahoo Finance's live price stream: what each message says. Free, no login; it covers stocks, ETFs, indexes, futures,
// currencies and crypto, including pre-market and after-hours. Each message is a small protobuf record. Pure; no network.
"use strict";
const URL = "wss://streamer.finance.yahoo.com/?version=2";
const SESSION = { 0: "pre", 1: "regular", 2: "post", 3: "extended" };
const ok = (s) => typeof s === "string" && /^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$/.test(s) && /[A-Z0-9]/.test(s);

// base64 protobuf → { fieldNumber: value }. Only the wire types this record uses; anything malformed returns null.
function fields(b64) {
  const b = Buffer.from(String(b64 || ""), "base64"), o = {}; let i = 0;
  const varint = () => { let r = 0n, s = 0n; for (;;) { if (i >= b.length || s > 63n) throw new Error("short"); const x = b[i++]; r |= BigInt(x & 127) << s; if (!(x & 128)) return r; s += 7n; } };
  try {
    while (i < b.length) {
      const key = Number(varint()), n = key >> 3, w = key & 7;
      if (w === 0) o[n] = varint();
      else if (w === 5) { o[n] = b.readFloatLE(i); i += 4; }
      else if (w === 1) { o[n] = b.readDoubleLE(i); i += 8; }
      else if (w === 2) { const l = Number(varint()); if (l > b.length - i) return null; o[n] = b.toString("utf8", i, i + l); i += l; }
      else return null;
    }
  } catch { return null; }
  return o;
}
const zig = (v) => Number((v >> 1n) ^ -(v & 1n));
// one socket message → { sym, p, t (ms), v (size, or 0), h (session) } or null
function parse(raw, now = Date.now()) {
  let m; try { m = JSON.parse(raw); } catch { return null; }
  if (!m || m.type !== "pricing") return null;
  const f = fields(m.message); if (!f || !ok(f[1]) || !(f[2] > 0) || typeof f[3] !== "bigint") return null;
  const t = zig(f[3]), hint = typeof f[27] === "bigint" ? zig(f[27]) : 2, d = Math.max(2, Math.min(8, hint)); // prices arrive as 32-bit floats: round to the instrument's own decimals
  if (!(t > 1e12) || t > now + 60_000) return null; // the vendor stamps whole seconds
  return { sym: f[1], p: +f[2].toFixed(d), t: Math.min(t, now), v: typeof f[22] === "bigint" ? Math.max(0, zig(f[22])) : 0, h: SESSION[typeof f[7] === "bigint" ? Number(f[7]) : 0] || "other" };
}
module.exports = { URL, ok, fields, parse };
