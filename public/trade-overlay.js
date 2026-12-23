/* What the Trade Desk draws on top of the price chart: support / resistance zones, volume by price, waiting crypto orders,
 * and the entry, stop loss, take profit and waiting-order lines you can drag. It only draws what trade.js hands it. */
(function () {
  "use strict";
  window.MDTradeOverlay = function ({ chart, host, onDrag, fmt }) {
    const cv = document.createElement("canvas"); cv.className = "ov-canvas"; host.appendChild(cv);
    const layer = document.createElement("div"); layer.className = "ov-lines"; host.appendChild(layer);
    let series = null, D = { zones: null, profile: null, depth: null, show: {} }, lines = [], drag = null, sig = "", force = true;
    const y = (p) => { try { return series ? series.priceToCoordinate(p) : null; } catch { return null; } };
    const plotW = () => host.clientWidth - (chart.priceScale("right").width() || 0), plotH = () => host.clientHeight - (chart.timeScale().height() || 0);

    function paint() {
      const w = plotW(), h = plotH(), r = devicePixelRatio || 1; if (w <= 0 || h <= 0) return;
      if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); cv.style.width = w + "px"; cv.style.height = h + "px"; }
      const c = cv.getContext("2d"); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, h);
      const P = D.profile;
      if (P && D.show.profile) for (const row of P.rows) { const a = y(row.to), b = y(row.from); if (a == null || b == null || b < 0 || a > h) continue; c.fillStyle = `rgba(190,190,190,${0.05 + 0.1 * row.share})`; c.fillRect(0, a + 0.5, w * 0.16 * row.share, Math.max(1, b - a - 1)); }
      const B = D.depth;
      if (B && D.show.depth) { const max = Math.max(...B.bids.map((x) => x.usd), ...B.asks.map((x) => x.usd), 1), step = Math.abs(B.asks[1].price - B.asks[0].price);
        for (const [list, col] of [[B.bids, "33,195,122"], [B.asks, "255,92,92"]]) for (const x of list) { const a = y(x.price + step / 2), b = y(x.price - step / 2); if (a == null || b == null) continue; const len = w * 0.2 * (x.usd / max); c.fillStyle = `rgba(${col},.28)`; c.fillRect(w - len, a + 0.5, len, Math.max(1, b - a - 1)); } }
      if (D.zones && D.show.zones) {
        const tags = [], small = w < 420, chips = small ? lines.map((l) => y(l.price)).filter((v) => v != null) : []; // a phone has no room for the detail
        for (const [list, col, word] of [[D.zones.above, "255,92,92", "RESISTANCE"], [D.zones.below, "33,195,122", "SUPPORT"]]) list.forEach((z, i) => {
          const a = y(z.hi), b = y(z.lo); if (a == null || b == null || b < -20 || a > h + 20) return;
          const top = Math.min(a, b), ht = Math.max(4, Math.abs(b - a)), k = [0, 0.09, 0.15, 0.22][z.strength];
          c.fillStyle = `rgba(${col},${k})`; c.fillRect(0, top, w, ht); c.strokeStyle = `rgba(${col},${k + 0.35})`; c.lineWidth = 1; c.beginPath(); c.moveTo(0, Math.round(y(z.price)) + 0.5); c.lineTo(w, Math.round(y(z.price)) + 0.5); c.stroke();
          tags.push({ y: y(z.price), col, near: i === 0, up: word === "RESISTANCE", text: `${word} ${fmt(z.price)}`, sub: [z.touches ? `turned here ${z.touches}×` : "", ...z.names.slice(0, 1)].filter(Boolean).join(" · ") });
        });
        // labels never sit on top of each other: they are pushed apart, away from the price
        for (const up of [true, false]) { let edge = null; for (const t of tags.filter((x) => x.up === up).sort((a, b) => (up ? b.y - a.y : a.y - b.y))) { let ty = t.y; if (edge != null && (up ? ty > edge - 17 : ty < edge + 17)) ty = up ? edge - 17 : edge + 17; edge = ty; if (chips.some((v) => Math.abs(v - ty) < 16) || ty < 58 || ty > h - 6) continue;
          c.font = "700 10.5px system-ui,sans-serif"; const a = c.measureText(t.text).width; c.font = "10.5px system-ui,sans-serif"; const b = t.sub && !small ? c.measureText(t.sub).width + 7 : 0, x = w - a - b - 14 - (D.show.depth && B && !small ? w * 0.2 : 0);
          c.fillStyle = "rgba(10,10,10,.86)"; c.fillRect(x, ty - 8, a + b + 10, 16); c.fillStyle = `rgb(${t.col})`; c.fillRect(x, ty - 8, 2, 16); c.textBaseline = "middle"; c.font = "700 10.5px system-ui,sans-serif"; c.fillText(t.text, x + 6, ty + 0.5); if (b) { c.fillStyle = "#b9b5af"; c.font = "10.5px system-ui,sans-serif"; c.fillText(t.sub, x + 13 + a, ty + 0.5); } } }
      }
      // money at risk and money aimed for, shaded between the entry and each level
      const by = Object.fromEntries(lines.map((l) => [l.kind, l])), e = by.entry || by.plan;
      if (e) for (const [k, col] of [["stop", "255,92,92"], ["target", "33,195,122"]]) if (by[k]) { const a = y(e.price), b = y(by[k].price); if (a != null && b != null) { c.fillStyle = `rgba(${col},.07)`; c.fillRect(w * 0.55, Math.min(a, b), w * 0.45, Math.abs(a - b)); } }
      // lines: off-screen ones wait at the edge with an arrow, so a stop is never invisible
      const placed = [];
      for (const l of lines) { const el = l.el, v = y(l.price); if (v == null) { el.style.display = "none"; continue; } const off = v < 8 ? "up" : v > h - 8 ? "down" : ""; let t = off === "up" ? 66 : off === "down" ? h - 10 : v;
        while (placed.some((p) => Math.abs(p - t) < 19)) t += off === "down" ? -19 : 19; placed.push(t);
        el.style.display = ""; el.style.width = w + "px"; el.style.top = v < 8 || v > h - 8 ? t + "px" : v + "px"; el.firstChild.style.transform = off ? "" : `translateY(${t - v}px)`; el.dataset.off = off; }
    }
    function frame() {
      requestAnimationFrame(frame); if (document.hidden || !series) return;
      const s = `${y(D.ref || 1)}|${y((D.ref || 1) * 1.01)}|${host.clientWidth}|${host.clientHeight}|${chart.priceScale("right").width()}`;
      if (force || s !== sig) { sig = s; force = false; paint(); }
    }
    requestAnimationFrame(frame);

    function setLines(next) {
      if (drag) return; // never move a line out from under the hand
      const old = new Map(lines.map((l) => [l.id, l]));
      lines = next.map((n) => {
        let el = old.get(n.id)?.el; old.delete(n.id);
        if (!el) { el = document.createElement("div"); el.innerHTML = '<div class="ov-chip"><b></b><span></span></div>'; layer.appendChild(el); el.dataset.id = n.id;
          el.addEventListener("pointerdown", (ev) => { const l = lines.find((x) => x.id === n.id); if (ev.target.closest("[data-x]") || !l || !l.drag) return; ev.preventDefault(); ev.stopPropagation(); drag = { l, id: ev.pointerId }; el.setPointerCapture(ev.pointerId); el.classList.add("moving"); });
          el.addEventListener("pointermove", (ev) => { if (!drag || drag.l.id !== n.id) return; const b = host.getBoundingClientRect(), p = series.coordinateToPrice(Math.max(2, Math.min(plotH() - 2, ev.clientY - b.top))); if (!(p > 0)) return; drag.l.price = p; drag.moved = true; force = true; const t = onDrag(drag.l, p, false); if (t) drag.l.el.querySelector("span").textContent = t; });
          const end = () => { if (!drag || drag.l.id !== n.id) return; const d = drag; drag = null; el.classList.remove("moving"); if (d.moved) onDrag(d.l, d.l.price, true); };
          el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end); }
        el.className = `ov-line k-${n.kind}${n.drag ? " drag" : ""}${n.dashed ? " dashed" : ""}`; el.title = n.drag ? "Drag to move" : "";
        el.querySelector("b").textContent = n.label; el.querySelector("span").textContent = n.text || "";
        return { ...n, el };
      });
      for (const l of old.values()) l.el.remove();
      force = true;
    }
    return { setSeries(s) { series = s; force = true; }, set(d) { D = { ...D, ...d }; force = true; }, setLines, redraw() { force = true; }, get dragging() { return !!drag; }, prices: () => lines.map((l) => l.price) };
  };
})();
