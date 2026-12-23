// Real messages captured from the public stream on 2026-12-22, after hours.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), Y = require("../yahoo-stream-core.js");
const wrap = (message) => JSON.stringify({ type: "pricing", message }), now = 1797986800000;
test("live messages decode to symbol, price, trade time and session", () => {
  assert.deepEqual(Y.parse(wrap("CgNTUFkVAEg2RBiQpuWF1GgqA1BDWDAUOAJFYuJuPWUAmNk+2AEE9QIAuBbA/QJJ1qS+"), now), { sym: "SPY", p: 729.13, t: 1797986757000, v: 0, h: "post" });
  const s = Y.parse(wrap("CgRTUENYFWMOGEMYwJPmhdRoKgNOTVMwCDgCRZFBkT9lgGTaP9gBBPUCAIiSPv0CsRhBPg=="), now); assert.equal(s.sym, "SPCX"); assert.equal(s.p, 152.06);
  const e = Y.parse(wrap("CghFVVJVU0Q9WBXD9Yg/GJCg54XUaCoDQ0NZMA44AUXjATg7ZQAA/DfYAQj1AgAA/Df9AuMBODs="), now); assert.equal(e.sym, "EURUSD=X"); assert.equal(e.p, 1.07); assert.equal(e.h, "regular");
});
test("broken, foreign or future messages are ignored", () => {
  for (const x of ["", "{}", "nope", wrap("AAAA"), wrap("CgNTUFkV"), JSON.stringify({ type: "x", message: "CgNTUFkVAEg2RA==" })]) assert.equal(Y.parse(x, now), null);
  assert.equal(Y.parse(wrap("CgNTUFkVAEg2RBiQpuWF1GgqA1BDWDAUOAJFYuJuPWUAmNk+2AEE9QIAuBbA/QJJ1qS+"), now - 1e6), null);
  assert.ok(Y.ok("^GSPC") && Y.ok("ES=F") && Y.ok("0700.HK")); assert.ok(!Y.ok("a b") && !Y.ok("^"));
});
