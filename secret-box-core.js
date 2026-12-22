// Encrypts a small secret (the Robinhood login) before it is stored, so a copy of the database alone can't use it.
// AES-256-GCM; the key is derived from an environment secret that is never stored beside the data.
"use strict";
const crypto = require("node:crypto");
const MARK = "box1:";
const keyOf = (secret, salt) => crypto.scryptSync(secret, salt, 32, { N: 16384, r: 8, p: 1 });

function seal(text, secret) {
  if (!secret) throw new Error("No encryption secret is set");
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", keyOf(secret, salt), iv);
  const body = Buffer.concat([c.update(String(text), "utf8"), c.final()]);
  return MARK + Buffer.concat([salt, iv, c.getAuthTag(), body]).toString("base64");
}
function open(box, secret) {
  if (!isSealed(box)) throw new Error("Not an encrypted value");
  if (!secret) throw new Error("No encryption secret is set");
  const b = Buffer.from(box.slice(MARK.length), "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", keyOf(secret, b.subarray(0, 16)), b.subarray(16, 28));
  d.setAuthTag(b.subarray(28, 44));
  return Buffer.concat([d.update(b.subarray(44)), d.final()]).toString("utf8");
}
const isSealed = (x) => typeof x === "string" && x.startsWith(MARK);
module.exports = { seal, open, isSealed };
