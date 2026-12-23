/* What a trade costs beyond the price on screen: half the gap between buyers and sellers, plus pushing the price with your own
 * order. The real bid and ask are used when a feed has them (half), otherwise the gap is estimated. Shared by the server's fills and the ticket. tests/realism-core.test.js. */
(function (root, factory) { const api = factory(); if (typeof module === "object" && module.exports) module.exports = api; else root.MDCost = api; })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const DEFAULT = 0.00075, MAX_SHARE = 0.02, WIDER = { pre: 3, post: 3, night: 5 }, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  // adv: median dollars traded a day; vol: normal daily move (0.02 = 2%); dollars: size of the order
  function rate({ cls = "stock", sym = "", price = null, adv = null, vol = null, session = "regular", dollars = 0, half: real = null } = {}) {
    if (real != null && real >= 0) return Math.min(0.1, real + (dollars > 0 && adv > 0 ? (vol > 0 ? vol : 0.02) * 0.5 * Math.sqrt(dollars / adv) : 0));
    if (cls === "forex") return 0.0001; if (cls === "future") return 0.0001; if (cls === "option") return 0.02;
    if (cls === "crypto") return /^(BTC|ETH)-/.test(sym) ? 0.001 : 0.003;
    if (!(adv > 0)) return DEFAULT * (WIDER[session] || 1);
    const half = Math.max(clamp(0.0002 * Math.pow(5e8 / adv, 0.35), 0.00005, 0.03), price > 0 ? 0.005 / price : 0), push = dollars > 0 ? (vol > 0 ? vol : 0.02) * 0.5 * Math.sqrt(dollars / adv) : 0;
    return Math.min(0.1, (half + 0.00005) * (WIDER[session] || 1) + push);
  }
  // Yearly fee to borrow shares for a short. Free feeds don't publish the real one, so it goes by how much the stock trades.
  const borrowYr = (adv) => (!(adv > 0) ? 0.03 : adv >= 2e8 ? 0.005 : adv >= 2e7 ? 0.03 : adv >= 2e6 ? 0.1 : 0.3), canShort = (adv) => !(adv > 0) || adv >= 5e5;
  // an order bigger than 2% of a normal day's trading can't be filled at anything like the price shown
  const tooBig = (dollars, adv) => adv > 0 && dollars > adv * MAX_SHARE;
  return { SESSIONS: ["regular", "pre", "post", "night"], rate, tooBig, borrowYr, canShort, DEFAULT, MAX_SHARE };
});
