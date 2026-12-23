"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), C = require("../public/commands-core.js");
const t = (s, cur) => { const r = C.parse(s, cur); return r && [r.sym, r.code]; };
test("symbol and command in either order, with Bloomberg habits", () => { assert.deepEqual(t("aapl fa"), ["AAPL", "FA"]); assert.deepEqual(t("NVDA US Equity OMON <GO>"), ["NVDA", "OPT"]); assert.deepEqual(t("fa aapl"), ["AAPL", "FA"]); assert.deepEqual(t("BTC-USD GP"), ["BTC-USD", "GP"]); });
test("page commands need no symbol; symbol commands use the open one", () => { assert.deepEqual(t("eqs"), [null, "EQS"]); assert.equal(t("fa"), null); assert.deepEqual(t("fa", "MSFT"), ["MSFT", "FA"]); });
test("ordinary searches are left alone", () => { for (const s of ["apple", "AAPL", "bank of america", "", "home depot", "G"]) assert.equal(C.parse(s, "MSFT"), null, s); });
test("half-typed commands are suggested", () => assert.equal(C.suggest("AAPL O")[0].code, "OPT"));
