/* Market Terminal: compact views of the shared market, SEC, macro, and news feeds. */
(function () {
  "use strict";

  const marketSymbols = ["^GSPC", "^IXIC", "^DJI", "^RUT", "^VIX", "^TNX", "CL=F", "GC=F", "BTC-USD", "ETH-USD"];
  const macroSeries = [
    ["FEDFUNDS", "Fed funds rate"],
    ["CPIAUCSL", "CPI inflation (YoY)"],
    ["UNRATE", "Unemployment"],
    ["DGS10", "10-year Treasury"],
  ];
  const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const fullDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

  let symbol = marketSymbols[0];
  const intervals = {
    "1d": ["5m", "5-minute"], "5d": ["15m", "15-minute"],
    "1mo": ["1d", "Daily", 30], "3mo": ["1d", "Daily", 90],
    "6mo": ["1d", "Daily", 182], ytd: ["1d", "Daily"], "1y": ["1d", "Daily", 365],
    "5y": ["1wk", "Weekly"], max: ["1mo", "Monthly"],
  };
  const intradayDate = new Intl.DateTimeFormat("en-US", {
    month:"short", day:"numeric", hour:"numeric", minute:"2-digit", timeZone:"America/New_York",
  });
  const monthDate = new Intl.DateTimeFormat("en-US", { month:"short", year:"numeric", timeZone:"UTC" });
  let range = "1mo";
  let chartStyle = "line";
  let list = "market";
  let chartRequest = 0;
  let fundamentalsRequest = 0;
  let company = "";
  let wired = false;

  function getQuote(symbol) {
    const q = S.quotes[symbol];
    return q && !q.error && Number.isFinite(q.price) ? q : null;
  }

  function renderQuotes() {
    const quote = getQuote(symbol);
    $("termInstrument").textContent = IDX_NAME[symbol] || quote?.name || symbol;
    const time = quote?.marketTime ? fmtExtendedTime(quote.marketTime) : "";
    put("termQuote", quote
      ? `<strong>${esc(fmtP(symbol, quote.price))}</strong><span class="${cls(quote.changePct)}">${pct(quote.changePct)}</span>${time ? `<small>Last quote · ${esc(time)}</small>` : ""}`
      : '<span class="term-muted">Quote unavailable</span>');

    const symbols = list === "watchlist" ? S.wl : marketSymbols;
    const rows = symbols.map((sym) => [sym, getQuote(sym)]);
    const up = rows.filter(([, quote]) => quote?.changePct > 0).length;
    const down = rows.filter(([, quote]) => quote?.changePct < 0).length;
    put("termBreadth", up + down ? `<span class="up">${up} up</span><div class="term-breadth-bar" aria-hidden="true">
      <i style="flex-grow:${up}"></i><i style="flex-grow:${down}"></i>
    </div><span class="down">${down} down</span>` : "");
    put("termQuotes", rows.map(([sym, q]) => {
      const trend = Array.isArray(q?.spark) ? q.spark.filter(Number.isFinite) : [];
      const previous = Number.isFinite(q?.prevClose) ? q.prevClose : undefined;
      return `<tr class="${sym === symbol ? "is-current" : ""}">
        <th scope="row"><button type="button" data-term-symbol="${esc(sym)}" aria-pressed="${sym === symbol}">
          <span>${esc(sym)}</span><small>${esc(IDX_NAME[sym] || q?.name || "")}</small>
        </button></th>
        <td>${q ? esc(fmtP(sym, q.price)) : "—"}</td>
        <td class="term-net ${cls(q?.change)}">${fmtChg(sym, q?.change, q?.price)}</td>
        <td class="${cls(q?.changePct)}">${pct(q?.changePct)}</td>
        <td class="term-trend">${trend?.length > 1 ? `<span aria-hidden="true">${spark(trend, 40, 15, previous)}</span>` : "—"}</td>
      </tr>`;
    }).join("") || '<tr><td colspan="5">Your watchlist is empty. Add symbols from Stock Research.</td></tr>');
  }

  function hasOHLC(bar) {
    return [bar.open, bar.high, bar.low, bar.close].every(Number.isFinite)
      && bar.low <= Math.min(bar.open, bar.close) && bar.high >= Math.max(bar.open, bar.close);
  }

  async function historyBars(sym, period) {
    const [interval,,days] = intervals[period];
    const result = await MD.cached(`overview:bars:${sym}:${period}`, 60_000, async () => {
      try {
        const data = await api(`/api/history?symbol=${encodeURIComponent(sym)}&range=${period}&interval=${interval}${period==="1d"||period==="5d"?"&ext=1":""}`);
        return data.candles.filter((bar) => Number.isFinite(bar.time) && Number.isFinite(bar.close));
      } catch {
        return [];
      }
    });
    if (result.length >= 2) return result;
    if (!days) return result;
    const history = await MD.histDays(sym, days);
    return history.t.map((time, i) => ({ time, close: history.close[i] }))
      .filter((bar) => Number.isFinite(bar.time) && Number.isFinite(bar.close));
  }

  async function renderChart() {
    const id = ++chartRequest;
    const selected = symbol;
    const period = range;
    const style = chartStyle;
    $("termResearch").href = "#research/" + encodeURIComponent(selected).replace(/%5E/gi, "^").replace(/%3D/gi, "=");
    $("termChartSource").textContent = "";
    $("termChart").innerHTML = '<p role="status">Loading price history…</p>';

    try {
      const bars = await historyBars(selected, period);
      if (id !== chartRequest) return;
      if (bars.length < 2) throw new Error("Insufficient price history");

      const candles = style === "candles" && bars.filter(hasOHLC).length >= 2;
      const values = bars.flatMap((bar) => candles && hasOHLC(bar) ? [bar.low, bar.high] : [bar.close]);
      const min = Math.min(...values);
      const max = Math.max(...values);
      const pad = (max - min || Math.abs(max) * 0.01 || 1) * 0.08;
      const lower = min - pad;
      const upper = max + pad;
      const width = 700;
      const height = 220;
      const step = width / bars.length;
      const x = (i) => step * (i + 0.5);
      const y = (value) => height * (upper - value) / (upper - lower);
      const levels = Array.from({ length: 5 }, (_, i) => upper - (upper - lower) * i / 4);
      const tickIndexes = [...new Set([0, Math.floor((bars.length - 1) / 2), bars.length - 1])];
      const [interval, frequency] = intervals[period];
      const tickDate = interval === "1mo" || interval === "1wk" ? monthDate : interval === "1d" ? shortDate : intradayDate;
      const inspectedDate = interval === "1mo" ? monthDate : interval.endsWith("m") ? intradayDate : fullDate;
      const start = tickDate.format(bars[0].time * 1000);
      const end = tickDate.format(bars.at(-1).time * 1000);
      $("termChartSource").textContent = (candles ? "" : "Green = above the start of this period, red = below · ") + frequency + " bars · Yahoo Finance" + (interval.endsWith("m") ? " · ET" : "");
      const name = IDX_NAME[selected] || selected;
      const candleWidth = Math.min(step * 0.68, 17);
      const plot = candles
        ? bars.map((bar, i) => {
          if (!hasOHLC(bar)) return "";
          const center = x(i);
          const bodyTop = Math.min(y(bar.open), y(bar.close));
          const bodyHeight = Math.max(1, Math.abs(y(bar.open) - y(bar.close)));
          const color = bar.close >= bar.open ? "var(--up)" : "var(--down)";
          return `<g class="term-candle"><line x1="${center}" x2="${center}" y1="${y(bar.high)}" y2="${y(bar.low)}" stroke="${color}" vector-effect="non-scaling-stroke"/>
            <rect x="${center - candleWidth / 2}" y="${bodyTop}" width="${candleWidth}" height="${bodyHeight}" fill="${color}"/></g>`;
        }).join("")
        : (() => { // green while above the period's first close, red while below it
          const base = y(bars[0].close), line = bars.map((bar, i) => `${x(i)},${y(bar.close)}`).join(" ");
          const part = (key, top, tall, color) => `<clipPath id="term-${key}"><rect x="0" y="${top}" width="${width}" height="${Math.max(0, tall)}"/></clipPath>
            <g clip-path="url(#term-${key})"><polygon points="${x(0)},${base} ${line} ${x(bars.length - 1)},${base}" fill="${color}" fill-opacity=".14"/>
            <polyline points="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></g>`;
          return part("above", 0, base, "var(--up)") + part("below", base, height - base, "var(--down)")
            + `<line x1="0" x2="${width}" y1="${base}" y2="${base}" stroke="var(--muted)" stroke-opacity=".6" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>`;
        })();

      const chart = $("termChart");
      chart.innerHTML = `<div class="term-bar-strip">
        <span id="termBarValue"></span>
        <dl id="termOHLC"></dl>
      </div>
      <div class="term-plot">
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(name)} ${frequency.toLowerCase()} ${candles ? "candlesticks" : "closing prices"}, ${start} to ${end}. Last bar close ${esc(fmtP(selected, bars.at(-1).close))}.">
          ${plot}
          <line class="term-guide" y1="0" y2="${height}" stroke="var(--muted)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
        </svg>
        <div class="term-axis" aria-hidden="true">${levels.map((level) => `<span>${esc(fmtP(selected, level))}</span>`).join("")}</div>
        <div class="term-dates" aria-hidden="true">${tickIndexes.map((i) => `<span>${tickDate.format(bars[i].time * 1000)}</span>`).join("")}</div>
      </div>
      ${style === "candles" && !candles ? '<p class="term-source">Only closing prices are available for this period.</p>' : ""}
      <div class="term-scrub">
        <label for="termBar">Inspect bars</label>
        <input type="range" id="termBar" min="0" max="${bars.length - 1}" value="${bars.length - 1}">
      </div>`;
      const slider = $("termBar");
      const svg = chart.querySelector("svg");
      const guide = svg.querySelector(".term-guide");
      function inspect(index) {
        const bar = bars[index];
        const date = inspectedDate.format(bar.time * 1000);
        const fields = hasOHLC(bar)
          ? [["Open", bar.open], ["High", bar.high], ["Low", bar.low], ["Close", bar.close]]
          : [["Close", bar.close]];
        slider.value = index;
        slider.setAttribute("aria-valuetext", `${date}. ${fields.map(([key, value]) => `${key} ${fmtP(selected, value)}`).join(", ")}`);
        $("termBarValue").textContent = date;
        $("termOHLC").innerHTML = fields.map(([key, value]) => `<div><dt>${key}</dt><dd>${esc(fmtP(selected, value))}</dd></div>`).join("");
        guide.setAttribute("x1", x(index));
        guide.setAttribute("x2", x(index));
      }
      slider.addEventListener("input", () => inspect(Number(slider.value)));
      svg.addEventListener("pointermove", (event) => {
        if (event.pointerType !== "mouse") return;
        const bounds = svg.getBoundingClientRect();
        const fraction = (event.clientX - bounds.left) / bounds.width;
        const index = Math.max(0, Math.min(bars.length - 1, Math.floor(fraction * bars.length)));
        if (index !== Number(slider.value)) inspect(index);
      });
      inspect(bars.length - 1);
    } catch {
      if (id === chartRequest) $("termChart").innerHTML = '<p role="status">Price history is unavailable for this instrument and period.</p>';
    }
  }

  async function renderFundamentals() {
    const ticker = $("termTicker").value.trim().toUpperCase();
    const id = ++fundamentalsRequest;
    const out = $("termFundamentals");
    company = "";
    if (!/^[A-Z0-9.\-]{1,12}$/.test(ticker)) {
      out.textContent = "Enter a company ticker, such as AAPL or BRK-B.";
      return;
    }

    out.textContent = `Reading ${ticker}’s SEC filings…`;
    try {
      const data = await fxSec(ticker);
      if (id !== fundamentalsRequest) return;
      const year = data.years?.at(-1);
      if (!data.available || !year) {
        out.textContent = data.reason || "Annual filings are unavailable for this ticker.";
        return;
      }
      company = ticker;
      const fields = [["Revenue", "revenue"], ["Operating income", "operatingIncome"], ["Net income", "netIncome"], ["Free cash flow", "fcf"]];
      out.innerHTML = `<p class="term-company"><strong>${esc(data.name || ticker)}</strong><span>FY ended ${esc(year.end)}</span></p>
        <dl class="term-metrics">${fields.map(([label, key]) => `<div><dt>${label}</dt><dd>${fxM(year[key], esc(data.currency))}</dd></div>`).join("")}</dl>
        <p class="term-source">SEC EDGAR · latest available annual filing</p>`;
    } catch {
      if (id === fundamentalsRequest) out.textContent = "SEC filings are unavailable right now. Try the lookup again.";
    }
  }

  async function renderMacro() {
    const out = $("termMacro");
    if (!out.firstChild) out.textContent = "Loading economic indicators…";
    try {
      const data = await MD.macro();
      const series = new Map(data.series.map((item) => [item.id, item]));
      put(out, `<ul class="term-macro-list">${macroSeries.map(([id, label]) => {
        const item = series.get(id);
        const latest = item?.data?.at(-1);
        const date = latest && Date.parse(latest[0]);
        return `<li><div><strong>${label}</strong><small>${Number.isFinite(date) ? fullDate.format(date) : "No recent observation"}</small></div>
          <span>${Number.isFinite(latest?.[1]) ? fmt(latest[1]) + "%" : "—"}</span></li>`;
      }).join("")}</ul><p class="term-source">FRED and official agency feeds · observation dates shown</p>`);
    } catch {
      out.textContent = "Economic indicators are unavailable right now.";
    }
  }

  function renderNews() {
    const articles = (S.news?.items || []).filter((item) => /^https?:\/\//i.test(item.link)).slice(0, 5);
    put("termNews", articles.length ? `<ul class="term-news-list">${articles.map((item) => {
      const source = item.agency || SRC[item.source]?.short || item.source;
      const date = Number.isFinite(item.time) ? shortDate.format(item.time) : "";
      return `<li><div class="term-news-meta"><small>${esc(date)}</small><small>${esc(source)}</small></div>
        <a href="${esc(item.link)}" data-story="${esc(item.id)}">${esc(item.title)}</a></li>`;
    }).join("")}</ul>` : '<p class="term-muted">No headlines available.</p>');
  }

  function open() {
    if (!wired) {
      wired = true;
      $("termFundForm").addEventListener("submit", (event) => {
        event.preventDefault();
        renderFundamentals();
      });
      $("tab-data").addEventListener("click", (event) => {
        const button = event.target.closest("button");
        const financialLink = event.target.closest('a[href="#fin"]');
        if (financialLink && company && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          $("finSym").value = company;
          setTab("fin");
          finLoad();
        }
        if (!button) return;
        const { termSymbol, termRange, termStyle, termList } = button.dataset;
        if (termSymbol && termSymbol !== symbol) {
          symbol = termSymbol;
          renderQuotes();
          renderChart();
        }
        if ((termRange && termRange !== range) || (termStyle && termStyle !== chartStyle)) {
          if (termRange) range = termRange;
          if (termStyle) chartStyle = termStyle;
          button.parentElement.querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
          button.setAttribute("aria-pressed", "true");
          renderChart();
        }
        if (termList && termList !== list) {
          list = termList;
          button.parentElement.querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
          button.setAttribute("aria-pressed", "true");
          renderQuotes();
        }
      });
      renderFundamentals();
    }
    renderQuotes();
    renderChart();
    renderMacro();
    renderNews();
  }

  window.MDTerminal = { open, quotes: renderQuotes, news: renderNews };
})();
