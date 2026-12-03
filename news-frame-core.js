"use strict";

const PUBLISHER_DOMAINS = [
  "yahoo.com", "cnbc.com", "morningstar.com", "seekingalpha.com", "wsj.com", "reuters.com", "bloomberg.com",
  "marketwatch.com", "barrons.com", "ft.com", "nytimes.com", "apnews.com", "forbes.com", "fool.com",
  "investopedia.com", "businessinsider.com", "axios.com", "cnn.com", "bbc.co.uk", "bbc.com", "theverge.com",
  "techcrunch.com", "federalreserve.gov", "sec.gov",
];
const FRAME_SOURCES = PUBLISHER_DOMAINS.flatMap((domain) => [`https://${domain}`, `https://*.${domain}`]).join(" ");

function publisherURL(raw) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  return PUBLISHER_DOMAINS.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`)) ? url : null;
}

function publisherFrame(raw, headers) {
  const url = publisherURL(raw);
  if (!url) return {};
  const options = headers.get("x-frame-options");
  const policy = headers.get("content-security-policy") || "";
  const ancestors = [...policy.matchAll(/(?:^|[;,])\s*frame-ancestors\s+([^;,]*)/gi)];
  // The browser makes the final decision. Show the summary up front when the response already advertises a restriction.
  if (options || ancestors.some(([, sources]) => !sources.trim().split(/\s+/).some((source) => source === "*" || source === "https:"))) {
    return { frameBlocked: true };
  }
  return { frameUrl: url.href };
}

module.exports = { FRAME_SOURCES, publisherURL, publisherFrame };
