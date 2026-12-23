/* "What you'd really keep": every paper account after estimated taxes, and the same trades with 1.5× the money. Owner only.
 * Figures come from /api/after-tax (real-terms-core.js). */
(function () {
  "use strict";
  const box = document.getElementById("afterTax"); if (!box || window.__VISITOR) return;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const pct = (x) => (Number.isFinite(x) ? `${x < 0 ? "−" : "+"}${Math.abs(x * 100).toFixed(2)}%` : "—");
  const usd = (x) => `${x < 0 ? "−" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const tone = (x) => (x > 0.00005 ? "up" : x < -0.00005 ? "down" : "");
  let busy = false, data = null, at = 0;
  function row(x) {
    const L = x.lev, t = x.tax, tip = `Tax owed on sales so far ${usd(t.owed)}; if everything were sold today ${usd(t.ifSold)}${t.washed > 0.5 ? `. ${usd(t.washed)} of losses can't be deducted yet (wash sales)` : ""}`;
    return `<tr><td class="n"><b>${esc(x.name)}</b></td><td class="${tone(x.ret)}">${pct(x.ret)}</td><td class="${tone(t.ret)}" title="${esc(tip)}">${pct(t.ret)}</td><td>${pct(t.spxRet)}</td>
      <td class="${L ? tone(L.ret) : ""}">${L ? pct(L.ret) : "—"}</td><td>${L ? pct(L.plainWorst) : "—"}</td><td>${L ? pct(L.worst) : "—"}</td><td>${L ? usd(L.interest) : "—"}</td><td>${usd(x.interest)}</td></tr>`;
  }
  function draw() {
    const d = data; if (!d) return; const r = d.rates, days = d.rows.length ? Math.round((Date.now() - Math.min(...d.rows.map((x) => x.since))) / 864e5) : 0;
    const best = d.rows.filter((x) => x.lev && x.lev.ret > x.ret).length, borrow = d.ffr ? `${((d.ffr + 0.015) * 100).toFixed(2)}% a year` : "interest";
    const heads = ["Account", "Return", "After taxes", "S&amp;P after taxes", "At 1.5×", "Worst drop", "Worst at 1.5×", "Borrowing cost", "Cash interest"].map((h) => `<th>${h}</th>`).join("");
    box.innerHTML = `<div class="bt-card"><h4>What you'd really keep <em>after taxes, and with 1.5× the money</em></h4>
      <p class="dt4-f"><label>Your federal tax bracket <select id="atFed">${d.brackets.map((b) => `<option value="${b}"${b === r.fed ? " selected" : ""}>${b}%</option>`).join("")}</select></label> plus Massachusetts. Gains held a year or less are taxed ${(r.short * 100).toFixed(1)}%, longer ones ${(r.long * 100).toFixed(1)}%.</p>
      ${d.rows.length ? `<div class="dt4-w"><table class="ap-tbl"><thead><tr>${heads}</tr></thead><tbody>${d.rows.map(row).join("")}</tbody></table></div>
      <p class="dt4-f">${days < 120 ? `Only ${days} days of trading so far, too short to say whether leverage suits any of these. ` : ""}${best} of ${d.rows.length} would be ahead with 1.5×. That column repeats each account's own daily results at 1.5 times the size and pays ${borrow} on the borrowed half every day. The accounts themselves don't borrow.</p>
      <p class="dt4-f">"After taxes" is what would be left if everything were sold today, for the accounts and the S&amp;P 500 alike. Losses offset gains, and a loss on a stock bought again within 30 days waits (the wash-sale rule). An estimate, not tax advice.</p>` : '<p class="dt4-f">This fills in after the first trade.</p>'}</div>`;
    document.getElementById("atFed").onchange = (e) => load(e.target.value);
  }
  async function load(fed) {
    if (busy) return; busy = true;
    try {
      const r = await fetch("/api/after-tax" + (fed ? "?fed=" + encodeURIComponent(fed) : "")), j = await r.json();
      if (!r.ok || !j.rows) throw new Error(j.error || "unavailable"); data = j; draw();
    } catch { if (!data) box.innerHTML = '<div class="bt-card"><h4>What you\'d really keep</h4><p class="dt4-f">These figures couldn\'t be loaded. Trying again in a minute.</p></div>'; }
    finally { busy = false; at = Date.now(); }
  }
  const look = () => { if (!document.hidden && box.offsetParent !== null && Date.now() - at > 60_000) load(); };
  setInterval(look, 3000); look();
})();
