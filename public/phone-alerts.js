/* Alerts panel: turns on Web Push for this device, chooses what to be told about, and keeps the server's copy of the price
 * alerts, holdings and watchlist current so it can watch them with the site closed. Server side: /api/push. */
(function () {
  "use strict";
  if (window.__VISITOR || document.documentElement.classList.contains("viewonly")) return;
  const $ = (id) => document.getElementById(id), esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const post = async (body) => { const r = await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Couldn't reach the server."); return d; };
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1), installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const can = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  let D = null, sub = null, msg = "", busy = false, sentSig = "";
  const dlg = document.createElement("dialog"); dlg.className = "desk-tools pa"; dlg.setAttribute("aria-labelledby", "paT"); document.body.appendChild(dlg);

  const current = () => ({ alerts: S.alerts.map(({ id, symbol, dir, price, hit }) => ({ id, symbol, dir, price, hit: !!hit })), held: [...new Set(S.pfs.filter((p) => p.id !== "demo").flatMap((p) => p.holdings.map((h) => h.symbol)))], watch: S.wl });
  function hits() { let c = false; for (const a of S.alerts) if (!a.hit && D && D.hits[a.id]) { a.hit = D.hits[a.id]; c = true; } if (c) { store.set("alerts", S.alerts); if (S.tab === "portfolio") renderPortfolio(); } }
  async function sync() { if (!D || !D.devices.length) return; const body = current(), sig = JSON.stringify(body); if (sig === sentSig) return; try { D = await post({ action: "sync", ...body }); sentSig = sig; hits(); } catch { /* tried again shortly */ } }
  async function load() { const r = await fetch("/api/push"); if (!r.ok) throw new Error("Couldn't load alerts."); D = await r.json(); hits(); if (can()) { const reg = await navigator.serviceWorker.getRegistration(); sub = reg ? await reg.pushManager.getSubscription() : null; if (sub && !D.devices.some((x) => sub.endpoint.endsWith(x.id))) sub = null; } }

  async function turnOn() {
    if (await Notification.requestPermission() !== "granted") throw new Error("This browser is blocking notifications for the site. Allow them in the browser's site settings, then try again.");
    await navigator.serviceWorker.register("/sw.js"); const reg = await navigator.serviceWorker.ready, old = await reg.pushManager.getSubscription(); if (old) await old.unsubscribe();
    const key = Uint8Array.from(atob(D.publicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const name = ios ? (/iPad/.test(navigator.userAgent) ? "iPad" : "iPhone") : /Android/.test(navigator.userAgent) ? "Android phone" : /Windows/.test(navigator.userAgent) ? "Windows computer" : /Mac/.test(navigator.userAgent) ? "Mac" : "Computer";
    await post({ action: "subscribe", sub: sub.toJSON(), name }); sentSig = ""; D = await post({ action: "sync", ...current() }); await post({ action: "test" }); msg = "On. A test alert is on its way.";
  }
  async function turnOff() { const e = sub.endpoint; await sub.unsubscribe(); sub = null; D = await post({ action: "unsubscribe", endpoint: e }); msg = "Off on this device."; }
  function draw() {
    const need = ios && !installed ? '<p class="pa-n"><b>On an iPhone or iPad, install the site first:</b> open it in Safari, tap Share, tap "Add to Home Screen", then open it from the new icon and come back here.</p>' : !can() ? '<p class="pa-n">This browser can\'t receive alerts. Chrome, Edge, Firefox and Safari 16.4 or newer can.</p>' : "";
    const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
    dlg.innerHTML = `<div class="desk-tools-head"><h2 id="paT">Alerts</h2><button type="button" class="iconbtn" data-pa="close">Close</button></div>
      <p>Your server watches the market all day and sends alerts to this device, even with the site closed.</p>
      ${!D ? "<p>Loading…</p>" : `${need || `<button type="button" class="btn" data-pa="${sub ? "off" : "on"}" ${busy ? "disabled" : ""}>${busy ? "Working…" : sub ? "Turn off on this device" : "Turn on for this device"}</button> ${sub ? '<button type="button" class="btn ghost" data-pa="test">Send a test</button>' : ""}`}
      <p role="status">${esc(msg)}</p>
      <fieldset><legend>Tell me about</legend>${Object.entries(D.kinds).map(([k, n]) => `<label><input type="checkbox" data-kind="${k}" ${D.prefs[k] ? "checked" : ""}> ${esc(n)}</label>`).join("")}<label><input type="checkbox" data-kind="quiet" ${D.prefs.quiet ? "checked" : ""}> No moves or news between 10 PM and 7 AM ET</label></fieldset>
      <p class="disc">${D.devices.length ? `On for ${D.devices.map((x) => esc(x.name)).join(", ")}. Watching ${D.watching} symbol${D.watching === 1 ? "" : "s"} and ${D.waiting} price alert${D.waiting === 1 ? "" : "s"}.` : "No device is signed up yet."} A big move is 5% or more in a day. Your symbols are saved on your own server; the message itself is encrypted for this device. Alerts can arrive late or not at all, so don't use them in place of a stop.</p>
      ${D.log.length ? `<h3>Recent</h3><ul>${D.log.map((x) => `<li><b>${esc(x.title)}</b> ${esc(x.body)} <small>${ago(x.t)}</small></li>`).join("")}</ul>` : ""}`}
      <label class="pa-h"><input type="checkbox" data-pa="heads" ${S.notif ? "checked" : ""}> Also pop up headlines on my stocks while the site is open</label>`;
  }
  const act = async (fn) => { if (busy) return; busy = true; msg = ""; draw(); try { await fn(); } catch (e) { msg = e.message; } busy = false; draw(); };
  dlg.addEventListener("click", (e) => { const b = e.target.closest("[data-pa]"); if (e.target === dlg || (b && b.dataset.pa === "close")) return dlg.close(); if (!b) return; if (b.dataset.pa === "on") act(turnOn); if (b.dataset.pa === "off") act(turnOff); if (b.dataset.pa === "test") act(async () => { const r = await post({ action: "test" }); msg = r.sent ? "Sent." : "No device accepted it. Turn alerts off and on again."; }); });
  dlg.addEventListener("change", (e) => { const k = e.target.dataset.kind; if (k) act(async () => { D = await post({ action: "sync", prefs: { [k]: e.target.checked } }); }); if (e.target.dataset.pa === "heads") toggleHeadlines(); });
  window.openPhoneAlerts = () => { const t = $("deskTools"); if (t && t.open) t.close(); msg = ""; draw(); dlg.showModal(); load().then(draw, (e) => { msg = e.message; draw(); }); };
  document.addEventListener("click", (e) => { if (e.target.closest("[data-open-alerts]")) window.openPhoneAlerts(); });
  setTimeout(() => load().then(sync).catch(() => {}), 6000); setInterval(() => { if (!document.hidden) sync(); }, 10_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && D && D.devices.length) load().catch(() => {}); });
})();
