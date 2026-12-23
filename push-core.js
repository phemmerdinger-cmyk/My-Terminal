// Web Push without a library or a paid service: RFC 8291 message encryption and RFC 8292 (VAPID) signing with node:crypto.
// Messages are encrypted for the owner's own browser; Apple, Google, Mozilla or Microsoft only pass them on.
"use strict";
const crypto = require("node:crypto");
const b64 = (b) => Buffer.from(b).toString("base64url"), un = (s) => Buffer.from(String(s), "base64url");
const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
const hkdf = (salt, ikm, info, n) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, n);
// Only the browsers' own push services: a stored address can never point this server anywhere else.
const HOSTS = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;

function newKeys() { const e = crypto.createECDH("prime256v1"); e.generateKeys(); return { publicKey: b64(e.getPublicKey()), privateKey: b64(e.getPrivateKey()) }; }
function validSub(s) {
  try {
    if (!s || typeof s.endpoint !== "string" || s.endpoint.length > 1000) return null;
    const u = new URL(s.endpoint); if (u.protocol !== "https:" || u.port || u.username || !HOSTS.test(u.hostname)) return null;
    const p = un(s.keys.p256dh), a = un(s.keys.auth); if (p.length !== 65 || p[0] !== 4 || a.length !== 16) return null;
    return { endpoint: u.href, keys: { p256dh: b64(p), auth: b64(a) } };
  } catch { return null; }
}
function encrypt(text, sub, { salt = crypto.randomBytes(16), privateKey } = {}) {
  const as = crypto.createECDH("prime256v1"); if (privateKey) as.setPrivateKey(un(privateKey)); else as.generateKeys();
  const ua = un(sub.keys.p256dh), pub = as.getPublicKey(), ikm = hkdf(un(sub.keys.auth), as.computeSecret(ua), Buffer.concat([Buffer.from("WebPush: info\0"), ua, pub]), 32);
  const key = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16), nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const c = crypto.createCipheriv("aes-128-gcm", key, nonce), body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096); return Buffer.concat([salt, rs, Buffer.from([pub.length]), pub, body]);
}
function vapid(endpoint, keys, subject, now = Date.now()) {
  const pub = un(keys.publicKey), jwk = { kty: "EC", crv: "P-256", x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)), d: keys.privateKey };
  const head = b64(JSON.stringify({ typ: "JWT", alg: "ES256" })) + "." + b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign("sha256", Buffer.from(head), { key: crypto.createPrivateKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${b64(sig)}, k=${keys.publicKey}`;
}
// → { ok, gone }: gone means the browser removed the subscription, so it should be forgotten
async function send(sub, message, { keys, subject, urgent = true, fetchImpl = fetch }) {
  const good = validSub(sub); if (!good) return { ok: false, gone: true };
  const r = await fetchImpl(good.endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), body: encrypt(JSON.stringify(message), good),
    headers: { Authorization: vapid(good.endpoint, keys, subject), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "3600", Urgency: urgent ? "high" : "normal" } });
  return { ok: r.ok, status: r.status, gone: r.status === 404 || r.status === 410 };
}
module.exports = { newKeys, validSub, encrypt, vapid, send };
