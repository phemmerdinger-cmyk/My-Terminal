"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), crypto = require("node:crypto"), P = require("../push-core.js");
const ua = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: ua };
test("matches the worked example in RFC 8291", () => {
  const out = P.encrypt("When I grow up, I want to be a watermelon", sub, { salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"), privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" });
  assert.equal(out.toString("base64url"), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});
test("the signature verifies and names only the push service", () => {
  const k = P.newKeys(), m = /^vapid t=([^,]+), k=(.+)$/.exec(P.vapid(sub.endpoint, k, "https://example.org", 1e12)), [h, b, s] = m[1].split("."), pub = Buffer.from(k.publicKey, "base64url");
  const key = crypto.createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") } });
  assert.ok(crypto.verify("sha256", Buffer.from(h + "." + b), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
  assert.deepEqual(JSON.parse(Buffer.from(b, "base64url")), { aud: "https://fcm.googleapis.com", exp: 1e9 + 43200, sub: "https://example.org" });
});
test("only browsers' push services are accepted", async () => {
  for (const e of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://fcm.googleapis.com.evil.com/x", "https://fcm.googleapis.com:8443/x", "https://169.254.169.254/x"]) assert.equal(P.validSub({ ...sub, endpoint: e }), null, e);
  for (const e of ["https://web.push.apple.com/Q", "https://updates.push.services.mozilla.com/wpush/v2/a", "https://wns2-by3p.notify.windows.com/w/?token=a"]) assert.ok(P.validSub({ ...sub, endpoint: e }), e);
  assert.equal(P.validSub({ ...sub, keys: { p256dh: "x", auth: "y" } }), null);
  const k = P.newKeys(), r = await P.send(sub, { title: "t" }, { keys: k, subject: "https://example.org", fetchImpl: async () => ({ ok: false, status: 410 }) }); assert.deepEqual(r, { ok: false, status: 410, gone: true });
});
