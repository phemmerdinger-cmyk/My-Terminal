"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { FRAME_SOURCES, publisherURL, publisherFrame } = require("../news-frame-core.js");

test("publisher frames require plain HTTPS and a matching publisher hostname", () => {
  const story = "https://www.cnbc.com/markets/story";
  assert.equal(publisherURL(story).href, story);
  assert.match(FRAME_SOURCES, /https:\/\/\*\.cnbc\.com/);
  assert.deepEqual(publisherFrame(story, new Headers()), { frameUrl: story });
  for (const url of ["http://cnbc.com/a", "https://cnbc.com.example.org/a", "https://notcnbc.com/a", "https://user@cnbc.com/a", "https://cnbc.com:8443/a", "javascript:alert(1)"]) {
    assert.equal(publisherURL(url), null, url);
    assert.deepEqual(publisherFrame(url, new Headers()), {});
  }
});

test("publisher framing restrictions select the summary even when other policies allow a frame", () => {
  const story = "https://www.cnbc.com/markets/story";
  for (const headers of [
    { "X-Frame-Options": "SAMEORIGIN" },
    { "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'" },
    { "Content-Security-Policy": "frame-ancestors https://cnbc.com" },
    { "Content-Security-Policy": "frame-ancestors *, frame-ancestors 'self'" },
  ]) {
    assert.deepEqual(publisherFrame(story, new Headers(headers)), { frameBlocked: true });
  }
  for (const headers of [{ "Content-Security-Policy": "default-src 'none'; frame-ancestors https:" }, { "Content-Security-Policy-Report-Only": "frame-ancestors 'none'" }]) {
    assert.deepEqual(publisherFrame(story, new Headers(headers)), { frameUrl: story });
  }
});
