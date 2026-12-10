/* Country boundaries: Natural Earth admin-0 map units, v5.1.2 (1:50m with 1:10m island supplements).
   Annual economic observations: World Bank WDI, with labeled Natural Earth population estimates where needed. */
(function () {
  "use strict";

  const globe = MDGlobalGlobeCore;
  const texture = new Image();
  const size = 360;
  const radius = size / 2 - 3;
  const pixels = [];
  const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  const gdp = new Intl.NumberFormat("en-US", { notation: "compact", style: "currency", currency: "USD", maximumFractionDigits: 2 });
  const metrics = [
    ["gdp", "GDP · current USD", (value) => gdp.format(value)],
    ["population", "Population", (value) => compact.format(value)],
    ["inflation", "Consumer inflation", (value) => fmt(value) + "%"],
    ["fx", "Official exchange rate · local per USD", (value) => value.toLocaleString("en-US", { maximumFractionDigits: 6 })],
  ];

  const quotes = new Map();
  const quoteStates = new Map();
  let countries, byCode, byId, catalogPromise, selection, localClock;
  let latitude = 22, longitude = -35, zoom = 1;
  let canvas, surface, buttons, context, frame, timer, payload, land, drag;

  function showClock() {
    if (!selection) return;
    $("globalLocalTime").textContent = localClock?.format(new Date()) || "—";
  }

  function renderMarket() {
    const market = selection.market;
    $("globalMarketQuote").hidden = !market;
    $("globalResearch").hidden = !market;
    $("globalNoMarket").hidden = !!market;
    if (!market) return;

    const quote = quotes.get(market.symbol);
    const price = quote?.error ? null : quote?.price;
    const hasPrice = Number.isFinite(price);
    $("globalMarketType").textContent = market.type === "etf" ? "Country ETF proxy · U.S.-listed" : "Local stock index";
    $("globalIndex").textContent = market.name;
    $("globalSymbol").textContent = market.symbol;
    $("globalPrice").textContent = hasPrice ? fmtP(market.symbol, price) : "—";
    $("globalMove").textContent = hasPrice ? pct(quote.changePct) : "—";
    $("globalMove").className = hasPrice ? cls(quote.changePct) : "";
    $("globalQuoteTime").textContent = hasPrice && quote.marketTime
      ? "Quote as of " + fmtExtendedTime(quote.marketTime)
      : hasPrice ? "Quote time unavailable" : quoteStates.get(market.symbol) || "Loading quote…";
    $("globalResearch").href = "#research/" + market.symbol;
  }

  function renderCountry() {
    $("globalCountry").textContent = selection.name;
    $("globalCountryMeta").textContent = [selection.region, selection.capital].filter(Boolean).join(" · ");
    $("globalZoneName").textContent = selection.zone ? selection.zone.split("/").at(-1).replace(/_/g, " ") : "";
    const available = metrics.filter(([key]) => selection.metrics?.[key]);
    $("globalEconomy").innerHTML = available.map(([key, label, format]) => {
      const [value, year, source] = selection.metrics[key];
      return `<div><dt>${esc(label)} <small>${year}${source ? " · " + esc(source) : ""}</small></dt><dd>${esc(format(value))}</dd></div>`;
    }).join("");
    $("globalNoEconomy").hidden = available.length > 0;
    $("globalEconomySource").hidden = !available.some(([key]) => !selection.metrics[key][2]);
    renderMarket();
    showClock();
  }

  async function refreshQuote() {
    if (S.tab !== "global" || document.hidden || !selection?.market) return;
    const symbol = selection.market.symbol;
    try {
      const data = await MD.cached("global:quote:" + symbol, 55_000, () => api("/api/quotes?symbols=" + encodeURIComponent(symbol)));
      const quote = data.quotes?.[symbol];
      if (quote && !quote.error && Number.isFinite(quote.price)) {
        quotes.set(symbol, quote);
        mergeQuotes({ [symbol]: quote });
      }
      quoteStates.set(symbol, "Quote unavailable from the provider");
    } catch {
      quoteStates.set(symbol, "Quote connection temporarily unavailable");
    }
    const button = buttons.find((item) => item.dataset.market === selection.code);
    if (button && selection.market?.symbol === symbol) {
      const move = quotes.get(symbol)?.changePct;
      button.dataset.direction = Number.isFinite(move) ? cls(move) || "flat" : "unknown";
    }
    if (S.tab === "global" && selection.market?.symbol === symbol) renderMarket();
  }

  function draw() {
    frame = 0;
    if (S.tab !== "global") return;
    const basis = globe.view(latitude, longitude);
    const rect = surface.getBoundingClientRect();
    const diameter = Math.min(rect.width, rect.height);
    const scale = radius / size * diameter * zoom;
    const active = buttons.find((button) => button.dataset.market === selection.code);
    const placed = [];
    for (const button of active ? [active, ...buttons.filter((item) => item !== active)] : buttons) {
      const market = byCode.get(button.dataset.market);
      const p = globe.project(market.lat, market.lon, basis);
      const x = rect.width / 2 + p.x * scale, y = rect.height / 2 + p.y * scale;
      const outside = p.z < 0.12 || x < 12 || y < 12 || x > rect.width - 12 || y > rect.height - 12;
      button.hidden = outside || placed.some((pin) => Math.abs(pin.x - x) < 24 && Math.abs(pin.y - y) < 24);
      if (!button.hidden) placed.push({ x, y });
      button.style.left = x + "px";
      button.style.top = y + "px";
      button.setAttribute("aria-pressed", String(market === selection));
    }
    const pin = $("globalSelection");
    const chosen = globe.project(selection.lat, selection.lon, basis);
    const x = rect.width / 2 + chosen.x * scale, y = rect.height / 2 + chosen.y * scale;
    pin.hidden = !!selection.market || chosen.z <= 0 || x < 0 || y < 0 || x > rect.width || y > rect.height;
    pin.style.left = x + "px";
    pin.style.top = y + "px";
    canvas.style.transform = "scale(" + zoom + ")";
    if (!land) return;
    const { width, height, data } = land;
    const coordinates = [];
    for (let i = 0; i < pixels.length; i += 4) {
      const z = pixels[i + 2], index = pixels[i + 3];
      const [lat, lon] = globe.coordinates(pixels[i], pixels[i + 1], z, basis, coordinates);
      const offset = globe.rasterOffset(lat, lon, width, height);
      const id = data[offset];
      const isLand = id !== 0;
      const boundary = isLand && (data[offset + 4] !== id || data[offset + width * 4] !== id);
      const selected = id === selection.id;
      const grid = Math.abs(lat / 15 - Math.round(lat / 15)) < .022
        || Math.abs(lon / 30 - Math.round(lon / 30)) < .016;
      const light = .68 + .32 * z;
      const line = (grid ? 10 : 0) + (boundary ? 20 : 0);
      payload.data[index] = ((selected ? 137 : isLand ? 53 : 19) + line) * light;
      payload.data[index + 1] = ((selected ? 105 : isLand ? 70 : 27) + line) * light;
      payload.data[index + 2] = ((selected ? 62 : isLand ? 76 : 38) + line) * light;
      payload.data[index + 3] = 255;
    }
    context.putImageData(payload, 0, 0);
  }

  function scheduleDraw() {
    if (!frame && S.tab === "global") frame = requestAnimationFrame(draw);
  }

  function rotate(dLat, dLon) {
    [latitude, longitude] = globe.pan(latitude, longitude, dLat, dLon);
    scheduleDraw();
  }

  function filterCountries() {
    const query = $("globalSearch").value;
    const matches = countries.filter((country) => globe.countryMatches(country, query));
    const groups = new Map();
    for (const country of matches) {
      if (!groups.has(country.region)) groups.set(country.region, []);
      groups.get(country.region).push(country);
    }
    $("globalPick").innerHTML = matches.length ? [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([region, list]) =>
      `<optgroup label="${esc(region)}">${list.map((country) =>
        `<option value="${country.code}">${esc(country.name)}${country.market ? " · " + esc(country.market.name) : ""}</option>`).join("")}</optgroup>`
    ).join("") : '<option value="">No matching country</option>';
    // Keep the current selection only if visible in the filter. Arrow keys can still browse the matches.
    $("globalPick").value = matches.includes(selection) ? selection.code : "";
    $("globalCount").textContent = `${matches.length} of ${countries.length} countries and territories`;
    return matches;
  }

  function pick(country, center = true) {
    selection = country;
    localClock = country.zone ? new Intl.DateTimeFormat("en-GB", {
      timeZone: country.zone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }) : null;
    if (center) {
      latitude = country.lat;
      longitude = country.lon;
    }
    $("globalSearch").value = "";
    filterCountries();
    renderCountry();
    scheduleDraw();
    refreshQuote();
  }

  function pickAt(point) {
    const rect = surface.getBoundingClientRect();
    const scale = radius / size * Math.min(rect.width, rect.height) * zoom;
    const x = (point.clientX - rect.left - rect.width / 2) / scale;
    const y = (point.clientY - rect.top - rect.height / 2) / scale;
    const country = byId.get(globe.countryAt(x, y, globe.view(latitude, longitude), land));
    if (country) pick(country, false);
  }

  function setupTexture() {
    if (!context) return;
    payload = context.createImageData(size, size);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const x = (i + .5 - size / 2) / radius, y = (j + .5 - size / 2) / radius;
      const z = 1 - x * x - y * y;
      if (z >= 0) pixels.push(x, y, Math.sqrt(z), (j * size + i) * 4);
    }
    texture.onload = () => {
      const buffer = document.createElement("canvas");
      buffer.width = texture.naturalWidth;
      buffer.height = texture.naturalHeight;
      const painter = buffer.getContext("2d");
      painter.drawImage(texture, 0, 0);
      land = painter.getImageData(0, 0, buffer.width, buffer.height);
      scheduleDraw();
    };
    texture.onerror = () => { $("globalMapHelp").textContent = "Country boundaries unavailable. You can still use the country picker."; };
    texture.src = "/global-countries.png?v=1";
  }

  function setup() {
    canvas = $("globalCanvas");
    surface = $("globalSurface");
    context = canvas.getContext("2d");
    $("globalPins").innerHTML = countries.filter((country) => country.market).map((country) =>
      `<button type="button" class="global-pin" data-market="${country.code}" title="${esc(country.name)} · ${esc(country.market.name)}" aria-label="${esc(country.name)} · ${esc(country.market.name)}" hidden></button>`
    ).join("");
    buttons = [...$("globalPins").querySelectorAll("button")];
    $("globalSearch").addEventListener("input", filterCountries);
    $("globalSearch").addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      const matches = filterCountries();
      if (matches.length === 1) pick(matches[0]);
      else $("globalPick").focus();
    });
    $("globalPick").onchange = (event) => { if (byCode.has(event.target.value)) pick(byCode.get(event.target.value)); };
    $("globalPins").onclick = (event) => {
      const pin = event.target.closest("[data-market]");
      if (pin) pick(byCode.get(pin.dataset.market));
    };
    $("globalZoomIn").onclick = () => { zoom = Math.min(1.65, zoom + .2); scheduleDraw(); };
    $("globalZoomOut").onclick = () => { zoom = Math.max(.8, zoom - .2); scheduleDraw(); };
    $("globalReset").onclick = () => { latitude = 22; longitude = -35; zoom = 1; scheduleDraw(); };
    surface.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button") || !event.isPrimary || event.button !== 0) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      surface.setPointerCapture(event.pointerId);
    });
    surface.addEventListener("pointermove", (event) => {
      if (event.pointerId !== drag?.id) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
      drag.moved = true;
      rotate((event.clientY - drag.y) * .33, (drag.x - event.clientX) * .33);
      drag.x = event.clientX;
      drag.y = event.clientY;
    });
    surface.addEventListener("pointerup", (event) => {
      if (event.pointerId === drag?.id && !drag.moved) pickAt(event);
      drag = null;
    });
    surface.addEventListener("lostpointercapture", () => { drag = null; });
    surface.addEventListener("keydown", (event) => {
      const nudge = { ArrowLeft: [0, -15], ArrowRight: [0, 15], ArrowUp: [10, 0], ArrowDown: [-10, 0] }[event.key];
      if (!nudge || event.target !== surface) return;
      event.preventDefault();
      rotate(...nudge);
    });
    new ResizeObserver(scheduleDraw).observe(surface);
    setupTexture();
  }

  async function open() {
    if (!catalogPromise) catalogPromise = api("/global-countries.json?v=1").catch((error) => {
      catalogPromise = null;
      throw error;
    });
    try {
      const dataset = await catalogPromise;
      if (S.tab !== "global") return;
      if (!countries) {
        countries = dataset.countries.sort((a, b) => a.name.localeCompare(b.name));
        byCode = new Map(countries.map((country) => [country.code, country]));
        byId = new Map(countries.map((country) => [country.id, country]));
        $("globalEconomySource").title = "World Bank release updated " + dataset.worldBankUpdated;
        setup();
        pick(byCode.get("US"), false);
      } else {
        renderCountry();
        scheduleDraw();
        refreshQuote();
      }
      if (!timer) timer = setInterval(() => { if (!document.hidden) showClock(); }, 1000);
    } catch {
      $("globalCount").textContent = "Country directory unavailable. Reopen Global Markets to retry.";
    }
  }

  function close() {
    clearInterval(timer);
    timer = 0;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  setInterval(refreshQuote, 60_000);
  window.MDGlobalGlobe = { open, close };
})();
