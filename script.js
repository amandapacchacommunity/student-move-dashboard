/* Chicago Student Housing Trends: iridescent point heat map.
 * All data is synthetic (see tools/generate_data.py). */

const YEARS = ["2013", "2014", "2015", "2016", "2017"];
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const els = {
  status: document.getElementById("status"),
  top3: document.getElementById("top3"),
  statLabel: document.getElementById("stat-label"),
  statValue: document.getElementById("stat-value"),
  statChange: document.getElementById("stat-change"),
  legendBar: document.getElementById("legend-bar"),
  play: document.getElementById("play")
};

let currentYear = "2017";
let moveData = [];
let moveMap = {};
let pointsByYear = [];
let allPoints = [];
let geoLayer = null;
let heat = null;
let fadeFrame = null;
let playTimer = null;

/* ---------- Color ---------- */

// Density → color. Dim violet at the edges, through blue, cyan, green and
// amber, to a pearl-white core, like light split through a prism.
const GRADIENT_STOPS = [
  [0.0, "rgba(20, 6, 48, 0)"],
  [0.1, "#1d0b45"],
  [0.24, "#5b21b6"],
  [0.38, "#3b5bdb"],
  [0.5, "#0ec5e0"],
  [0.62, "#3ee6a0"],
  [0.74, "#fde047"],
  [0.85, "#ff7eb3"],
  [0.94, "#ffe6f4"],
  [1.0, "#ffffff"]
];

function buildLut() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 1;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  GRADIENT_STOPS.forEach(([stop, color]) => grad.addColorStop(stop, color));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 1);
  return ctx.getImageData(0, 0, 256, 1).data;
}

const LUT = buildLut();

function paintLegend() {
  const stops = GRADIENT_STOPS.slice(1)
    .map(([stop, color]) => `${color} ${Math.round(stop * 100)}%`)
    .join(", ");
  els.legendBar.style.background = `linear-gradient(90deg, ${stops})`;
}

/* ---------- Iridescent heat layer ---------- */

const BASE_ALPHA = 0.034;
const SHIMMER = 40; // how far (in LUT steps) the prism sheen can shift hues
const MAX_SPARKS = 26;

function radiusForZoom(zoom) {
  return Math.max(12, Math.min(70, 21 * Math.pow(2, (zoom - 11) * 0.7)));
}

const IridescentHeat = L.Layer.extend({
  initialize() {
    this._sets = [];
    this._sprites = {};
    this._sparks = [];
  },

  onAdd(map) {
    this._map = map;
    const pane = map.getPane("heat");
    this._canvas = L.DomUtil.create("canvas", "heat-canvas leaflet-layer", pane);
    this._sparkCanvas = L.DomUtil.create("canvas", "spark-canvas leaflet-layer", pane);
    this._gray = document.createElement("canvas");
    this._grayCtx = this._gray.getContext("2d", { willReadFrequently: true });

    const animated = map.options.zoomAnimation && L.Browser.any3d;
    [this._canvas, this._sparkCanvas].forEach((c) =>
      L.DomUtil.addClass(c, "leaflet-zoom-" + (animated ? "animated" : "hide"))
    );

    map.on("moveend resize", this._reset, this);
    if (animated) map.on("zoomanim", this._animateZoom, this);
    this._reset();
    this._startSparkLoop();
  },

  onRemove(map) {
    L.DomUtil.remove(this._canvas);
    L.DomUtil.remove(this._sparkCanvas);
    map.off("moveend resize", this._reset, this);
    map.off("zoomanim", this._animateZoom, this);
    cancelAnimationFrame(this._sparkFrame);
  },

  // sets: [{ points: [[lat, lng], ...], alpha }]
  setSets(sets, { sparks = true } = {}) {
    this._sets = sets;
    if (this._map) this._draw(sparks);
  },

  _animateZoom(e) {
    const map = this._map;
    const scale = map.getZoomScale(e.zoom);
    const offset = map
      ._getCenterOffset(e.center)
      ._multiplyBy(-scale)
      .subtract(map._getMapPanePos());
    [this._canvas, this._sparkCanvas].forEach((c) => L.DomUtil.setTransform(c, offset, scale));
  },

  _reset() {
    const map = this._map;
    const size = map.getSize();
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    L.DomUtil.setPosition(this._canvas, topLeft);
    L.DomUtil.setPosition(this._sparkCanvas, topLeft);

    this._canvas.width = this._gray.width = size.x;
    this._canvas.height = this._gray.height = size.y;
    this._sparkCanvas.width = size.x * dpr;
    this._sparkCanvas.height = size.y * dpr;
    [this._canvas, this._sparkCanvas].forEach((c) => {
      c.style.width = size.x + "px";
      c.style.height = size.y + "px";
    });
    this._dpr = dpr;
    this._draw(true);
  },

  _sprite(r) {
    const key = Math.round(r);
    if (this._sprites[key]) return this._sprites[key];
    const c = document.createElement("canvas");
    c.width = c.height = key * 2;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(key, key, 0, key, key, key);
    g.addColorStop(0, "rgba(0,0,0,1)");
    g.addColorStop(0.3, "rgba(0,0,0,0.6)");
    g.addColorStop(0.65, "rgba(0,0,0,0.18)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, key * 2, key * 2);
    this._sprites[key] = c;
    return c;
  },

  _draw(withSparks) {
    const map = this._map;
    const w = this._gray.width;
    const h = this._gray.height;
    if (!w || !h) return;

    const zoom = map.getZoom();
    const r = radiusForZoom(zoom);
    const sprite = this._sprite(r);
    const rs = sprite.width / 2;
    const zoomBoost = Math.min(3.2, Math.pow(1.32, zoom - 11));
    const g = this._grayCtx;

    // 1. Accumulate density as alpha on an offscreen canvas.
    g.clearRect(0, 0, w, h);
    for (const set of this._sets) {
      g.globalAlpha = Math.min(1, BASE_ALPHA * set.alpha * zoomBoost);
      if (g.globalAlpha <= 0.001) continue;
      for (const p of set.points) {
        const pt = map.latLngToContainerPoint(p);
        if (pt.x < -rs || pt.y < -rs || pt.x > w + rs || pt.y > h + rs) continue;
        g.drawImage(sprite, pt.x - rs, pt.y - rs);
      }
    }
    g.globalAlpha = 1;

    // 2. Colorize through the prism gradient, with a sheen anchored to the
    //    map so hues ripple across bright areas like a holographic film.
    const img = g.getImageData(0, 0, w, h);
    const d = img.data;
    const origin = map.getPixelBounds().min;
    const candidates = [];

    for (let y = 0; y < h; y++) {
      const ay = y + origin.y;
      const rowWave = Math.sin(ay * 0.017);
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const a = d[i + 3];
        if (a === 0) continue;
        const ax = x + origin.x;
        const sheen =
          SHIMMER *
          Math.sin(ax * 0.021 + rowWave * 2.4) *
          Math.sin(ay * 0.013 - ax * 0.007) *
          (a / 255);
        let idx = (a + sheen) | 0;
        idx = idx < 0 ? 0 : idx > 255 ? 255 : idx;
        const l = idx * 4;
        d[i] = LUT[l];
        d[i + 1] = LUT[l + 1];
        d[i + 2] = LUT[l + 2];
        d[i + 3] = a * 1.45 > 255 ? 255 : a * 1.45;
        if (withSparks && a > 236 && (x % 7 === 0) && (y % 7 === 0)) {
          candidates.push([x, y, ax, ay]);
        }
      }
    }
    this._canvas.getContext("2d").putImageData(img, 0, 0);

    // 3. Pick stable glint positions among the brightest pixels.
    if (withSparks) {
      const hash = (ax, ay) => {
        const s = Math.sin(ax * 12.9898 + ay * 78.233) * 43758.5453;
        return s - Math.floor(s);
      };
      const ordered = candidates
        .map(([x, y, ax, ay]) => ({ x, y, h: hash(ax, ay) }))
        .sort((p, q) => p.h - q.h);
      const chosen = [];
      for (const p of ordered) {
        if (chosen.length >= MAX_SPARKS) break;
        if (chosen.every((o) => Math.abs(o.x - p.x) + Math.abs(o.y - p.y) > 40)) chosen.push(p);
      }
      this._sparks = chosen.map((p) => ({
          x: p.x,
          y: p.y,
          phase: p.h * Math.PI * 2,
          speed: 0.6 + p.h * 0.9,
          size: 5 + p.h * 7,
          hue: p.h < 0.5 ? "255, 120, 200" : "190, 230, 255"
        }));
    }
    if (reduceMotion) this._drawSparks(0);
  },

  _drawSparks(t) {
    const c = this._sparkCanvas;
    const ctx = c.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(this._dpr, 0, 0, this._dpr, 0, 0);
    ctx.globalCompositeOperation = "lighter";

    for (const s of this._sparks) {
      const tw = reduceMotion ? 0.7 : 0.5 + 0.5 * Math.sin(t * 0.0012 * s.speed + s.phase);
      if (tw < 0.12) continue;
      const len = s.size * (0.6 + tw);
      ctx.globalAlpha = tw * 0.9;

      const glow = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, len * 0.7);
      glow.addColorStop(0, `rgba(${s.hue}, 0.9)`);
      glow.addColorStop(1, `rgba(${s.hue}, 0)`);
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(s.x, s.y, len * 0.7, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(s.x - len, s.y);
      ctx.lineTo(s.x + len, s.y);
      ctx.moveTo(s.x, s.y - len);
      ctx.lineTo(s.x, s.y + len);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  },

  _startSparkLoop() {
    if (reduceMotion) return;
    const loop = (t) => {
      this._drawSparks(t);
      this._sparkFrame = requestAnimationFrame(loop);
    };
    this._sparkFrame = requestAnimationFrame(loop);
  }
});

/* ---------- Helpers ---------- */

const fmt = new Intl.NumberFormat("en-US");
const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0
});

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function yearLabel(year) {
  return year === "all" ? "2013–2017" : year;
}

function studentsFor(row, year) {
  if (!row) return 0;
  if (year === "all") return Object.values(row.years).reduce((a, b) => a + b, 0);
  return row.years[year] || 0;
}

function changeFor(row, year) {
  const i = YEARS.indexOf(year);
  if (!row || i < 1) return null;
  return row.years[year] - row.years[YEARS[i - 1]];
}

function peakYear(row) {
  return Object.entries(row.years).sort((a, b) => b[1] - a[1])[0][0];
}

function changeHtml(delta, base) {
  if (delta === null) return "";
  const cls = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  const arrow = delta > 0 ? "▲" : delta < 0 ? "▼" : "•";
  const pct = base ? ` (${delta > 0 ? "+" : ""}${Math.round((delta / base) * 100)}%)` : "";
  return `<span class="${cls}">${arrow} ${delta > 0 ? "+" : ""}${fmt.format(delta)}${pct}</span>`;
}

const TREND_ARROWS = { up: "↗ rising", down: "↘ falling", steady: "→ steady" };

function sparkline(row, year, w = 84, h = 26) {
  const vals = YEARS.map((y) => row.years[y]);
  const max = Math.max(...vals);
  const min = Math.min(...vals);
  const span = max - min || 1;
  const xs = vals.map((_, i) => 3 + (i * (w - 6)) / (vals.length - 1));
  const ys = vals.map((v) => h - 4 - ((v - min) / span) * (h - 8));
  const d = xs.map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)},${ys[i].toFixed(1)}`).join(" ");
  const sel = YEARS.indexOf(year);
  const id = "sg" + Math.random().toString(36).slice(2, 8);
  const at = sel >= 0 ? sel : vals.length - 1;
  const dot = `<circle class="spark-dot" data-xs="${xs.map((x) => x.toFixed(1)).join(",")}"
    data-ys="${ys.map((y) => y.toFixed(1)).join(",")}"
    cx="${xs[at].toFixed(1)}" cy="${ys[at].toFixed(1)}" r="2.8" fill="#fff"
    ${sel >= 0 ? "" : 'opacity="0"'}/>`;
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" x2="1">
      <stop offset="0" stop-color="#b26eff"/><stop offset=".5" stop-color="#6ec8ff"/><stop offset="1" stop-color="#ff6ec4"/>
    </linearGradient></defs>
    <path d="${d}" fill="none" stroke="url(#${id})" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    ${dot}
  </svg>`;
}

/* ---------- Map ---------- */

const map = L.map("map", {
  zoomControl: true,
  minZoom: 10,
  maxZoom: 16
}).setView([41.88, -87.66], 11);

map.createPane("heat").style.zIndex = 350;
map.getPane("heat").classList.add("leaflet-heat-pane");

/* ---------- Area labels ---------- */

// Large, faint labels for Chicago's main sides, drawn above the glow and the
// neighborhood lines. They never take the mouse, so hover still reaches the
// neighborhoods underneath, and they fade out once street labels take over.
const AREA_LABELS = [
  { name: "Far North Side", at: [41.992, -87.725] },
  { name: "North Side", at: [41.938, -87.672] },
  { name: "Northwest Side", at: [41.947, -87.775] },
  { name: "West Side", at: [41.873, -87.728] },
  { name: "The Loop", at: [41.8815, -87.6295], cls: "area-label--loop" },
  { name: "South Side", at: [41.798, -87.628] },
  { name: "Southwest Side", at: [41.792, -87.725] },
  { name: "Far South Side", at: [41.700, -87.625] },
  { name: "Lake Michigan", at: [41.905, -87.545], cls: "area-label--water" }
];

map.createPane("areas").style.zIndex = 450;
map.getPane("areas").style.pointerEvents = "none";

AREA_LABELS.forEach(({ name, at, cls }) =>
  L.marker(at, {
    pane: "areas",
    interactive: false,
    keyboard: false,
    icon: L.divIcon({
      className: "area-label " + (cls || ""),
      html: `<span>${name}</span>`,
      iconSize: null
    })
  }).addTo(map)
);

function syncLabelZoom() {
  map.getContainer().dataset.zoom = Math.round(map.getZoom());
}
map.on("zoomend", syncLabelZoom);
syncLabelZoom();
// Standard OpenStreetMap tiles, darkened with a CSS filter (see style.css),
// so the dashboard needs no API key.
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

function neighborhoodName(feature) {
  const p = feature.properties || {};
  return p.pri_neigh || p.community || p.name || p.sec_neigh || "Unknown neighborhood";
}

function boundaryStyle(feature) {
  const tracked = Boolean(moveMap[neighborhoodName(feature)]);
  return {
    color: tracked ? "#d9d2ff" : "#a9a3c9",
    weight: tracked ? 1 : 0.8,
    opacity: tracked ? 0.5 : 0.28,
    fill: true,
    fillColor: "#000000",
    fillOpacity: 0
  };
}

function tooltipHtml(feature) {
  const name = neighborhoodName(feature);
  const row = moveMap[name];
  if (!row) {
    return `<div class="tip-name">${escapeHtml(name)}</div><div class="tip-sub">Not tracked in this dataset</div>`;
  }
  const n = studentsFor(row, currentYear);
  const delta = changeFor(row, currentYear);
  const prev = delta === null ? 0 : n - delta;
  const partOf =
    row.neighborhood !== name ? `<div class="tip-sub">Part of ${escapeHtml(row.neighborhood)}</div>` : "";
  return `<div class="tip-name">${escapeHtml(name)}</div>${partOf}
    <div>${fmt.format(n)} students · ${escapeHtml(yearLabel(currentYear))} ${changeHtml(delta, prev)}</div>`;
}

function popupHtml(feature) {
  const name = neighborhoodName(feature);
  const row = moveMap[name];
  const n = studentsFor(row, currentYear);
  const delta = changeFor(row, currentYear);
  const partOf =
    row.neighborhood !== name ? `<div class="tip-sub">Part of ${escapeHtml(row.neighborhood)}</div>` : "";
  return `
    <div class="popup-title">${escapeHtml(row.neighborhood)}</div>${partOf}
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:6px">
      <div>
        <div class="popup-big">${fmt.format(n)}</div>
        <div class="tip-sub">students · ${escapeHtml(yearLabel(currentYear))} ${changeHtml(delta, n - (delta || 0))}</div>
      </div>
      ${sparkline(row, currentYear, 110, 34)}
    </div>
    <dl class="popup-grid">
      <dt>Peak year</dt><dd>${escapeHtml(peakYear(row))}</dd>
      <dt>ZIP</dt><dd>${escapeHtml(row.zip || "N/A")}</dd>
      <dt>Avg rent</dt><dd>${row.avg_rent ? money.format(row.avg_rent) + "/mo" : "N/A"}</dd>
      <dt>Rent trend</dt><dd>${escapeHtml(TREND_ARROWS[row.rent_trend] || row.rent_trend || "N/A")}</dd>
      <dt>Transit</dt><dd>${escapeHtml(row.transit || "N/A")}</dd>
    </dl>
    <div class="popup-summary">${escapeHtml(row.summary || "")}</div>`;
}

function createBoundaries(geo) {
  geoLayer = L.geoJSON(geo, {
    style: boundaryStyle,
    onEachFeature(feature, layer) {
      const tracked = Boolean(moveMap[neighborhoodName(feature)]);
      layer.bindTooltip(() => tooltipHtml(feature), {
        sticky: true,
        direction: "top",
        offset: [0, -10],
        className: "glass-tip"
      });
      if (tracked) layer.bindPopup(() => popupHtml(feature), { maxWidth: 300 });
      layer.on({
        mouseover: (e) =>
          e.target.setStyle({
            color: tracked ? "#ffe6f4" : "#ffffff",
            weight: tracked ? 1.6 : 1,
            opacity: tracked ? 0.85 : 0.35
          }),
        mouseout: (e) => geoLayer.resetStyle(e.target)
      });
    }
  }).addTo(map);
}

/* ---------- Year changes ---------- */

function setsFor(year) {
  if (year === "all") return [{ points: allPoints, alpha: 0.24 }];
  return [{ points: pointsByYear[YEARS.indexOf(year)], alpha: 1 }];
}

function fadeHeat(fromYear, toYear) {
  cancelAnimationFrame(fadeFrame);
  const to = setsFor(toYear);
  if (reduceMotion || fromYear === toYear) {
    heat.setSets(to);
    return;
  }
  const from = setsFor(fromYear);
  const start = performance.now();
  const duration = 650;
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    if (t < 1) {
      heat.setSets(
        [
          ...from.map((s) => ({ ...s, alpha: s.alpha * (1 - e) })),
          ...to.map((s) => ({ ...s, alpha: s.alpha * e }))
        ],
        { sparks: false }
      );
      fadeFrame = requestAnimationFrame(step);
    } else {
      heat.setSets(to);
    }
  };
  fadeFrame = requestAnimationFrame(step);
}

function setYear(year) {
  const previous = currentYear;
  currentYear = year;
  document.querySelectorAll("#controls button").forEach((btn) => {
    const active = btn.dataset.year === year;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  if (heat) fadeHeat(previous, year);
  updateStats();
  updateTop3();
  map.closePopup();
}

function updateStats() {
  const total = moveData.reduce((sum, row) => sum + studentsFor(row, currentYear), 0);
  els.statLabel.textContent =
    currentYear === "all"
      ? "Students moving off campus, 2013–2017"
      : `Students moving off campus in ${currentYear}`;
  els.statValue.textContent = fmt.format(total);

  const i = YEARS.indexOf(currentYear);
  if (i > 0) {
    const prev = moveData.reduce((sum, row) => sum + row.years[YEARS[i - 1]], 0);
    els.statChange.innerHTML = `${changeHtml(total - prev, prev)} vs ${YEARS[i - 1]}`;
  } else if (currentYear === "all") {
    els.statChange.textContent = "Five years combined";
  } else {
    els.statChange.textContent = "First year of data";
  }
  els.status.textContent = `${moveData.length} neighborhoods tracked · synthetic data`;
}

function updateTop3() {
  const ranked = moveData
    .map((row) => ({ row, n: studentsFor(row, currentYear) }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 3);

  els.top3.innerHTML = ranked
    .map(({ row, n }, index) => {
      const delta = changeFor(row, currentYear);
      return `
      <article class="card">
        <div class="card-head">
          <span class="rank">${index + 1}</span>
          <h3>${escapeHtml(row.neighborhood)}</h3>
          <span class="count">${fmt.format(n)}</span>
        </div>
        <div class="card-body">
          <figure class="mini">
            <canvas class="mini-canvas" data-n="${escapeHtml(row.neighborhood)}"
              role="img" aria-label="Time-lapse of student moves in ${escapeHtml(row.neighborhood)}, 2013 to 2017"></canvas>
            <figcaption>Time-lapse</figcaption>
          </figure>
          <div class="card-side">
            <div class="meta">${delta === null ? "Peak: " + escapeHtml(peakYear(row)) : changeHtml(delta, n - delta) + " vs prior year"}</div>
            <div class="meta">${row.avg_rent ? money.format(row.avg_rent) + "/mo" : ""} · ${escapeHtml(TREND_ARROWS[row.rent_trend] || "")}</div>
            ${sparkline(row, "timelapse", 120, 30)}
          </div>
        </div>
        <div class="summary">${escapeHtml(row.summary || "")}</div>
      </article>`;
    })
    .join("");
  setupMinis();
}

/* ---------- Mini time-lapses (Top 3 cards) ---------- */

const MINI_W = 120;
const MINI_H = 104;
const MINI_SEGMENTS = [1.4, 1.4, 1.4, 1.4, 2.6]; // seconds per year; last one holds before looping
const MINI_FADE = 0.55;
let geoByName = {};
let pointsByNeighborhood = {};
let minis = [];
let miniFrame = null;

function makeMini(canvas, row) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = MINI_W * dpr;
  canvas.height = MINI_H * dpr;
  canvas.style.width = MINI_W + "px";
  canvas.style.height = MINI_H + "px";

  const polys = (row.map_areas || [row.neighborhood]).flatMap((n) => geoByName[n] || []);
  const ring = polys.flatMap((poly) => poly[0]);
  const lats = ring.map((c) => c[1]);
  const lngs = ring.map((c) => c[0]);
  const lat0 = Math.min(...lats);
  const lat1 = Math.max(...lats);
  const lng0 = Math.min(...lngs);
  const k = Math.cos(((lat0 + lat1) / 2) * (Math.PI / 180));
  const spanX = (Math.max(...lngs) - lng0) * k;
  const spanY = lat1 - lat0;
  const pad = 10 * dpr;
  const scale = Math.min((canvas.width - pad * 2) / spanX, (canvas.height - pad * 2 - 10 * dpr) / spanY);
  const offX = (canvas.width - spanX * scale) / 2;
  const offY = (canvas.height - 10 * dpr - spanY * scale) / 2;
  const project = (lat, lng) => [offX + (lng - lng0) * k * scale, offY + (lat1 - lat) * scale];

  const outline = new Path2D();
  polys.forEach((poly) =>
    poly.forEach((r) =>
      r.forEach(([lng, lat], i) => {
        const [x, y] = project(lat, lng);
        i ? outline.lineTo(x, y) : outline.moveTo(x, y);
      })
    )
  );

  const years = (pointsByNeighborhood[row.neighborhood] || YEARS.map(() => [])).map((pts) =>
    pts.map(([lat, lng]) => project(lat, lng))
  );
  const maxCount = Math.max(1, ...years.map((y) => y.length));

  const gray = document.createElement("canvas");
  gray.width = canvas.width;
  gray.height = canvas.height;

  const r = Math.round(8 * dpr);
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = r * 2;
  const sctx = sprite.getContext("2d");
  const g = sctx.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, "rgba(0,0,0,1)");
  g.addColorStop(0.4, "rgba(0,0,0,0.45)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  sctx.fillStyle = g;
  sctx.fillRect(0, 0, r * 2, r * 2);

  const card = canvas.closest(".card");
  const dot = card && card.querySelector(".spark-dot");
  return {
    canvas,
    ctx: canvas.getContext("2d"),
    gray,
    gctx: gray.getContext("2d", { willReadFrequently: true }),
    sprite,
    r,
    dpr,
    outline,
    years,
    alpha: Math.min(0.55, 11 / maxCount),
    dot,
    dotXs: dot ? dot.dataset.xs.split(",").map(Number) : [],
    dotYs: dot ? dot.dataset.ys.split(",").map(Number) : [],
    key: ""
  };
}

function drawMini(m, a, b, e) {
  const key = `${a}-${b}-${e.toFixed(3)}`;
  if (key === m.key) return;
  m.key = key;
  const { canvas, ctx, gray, gctx, sprite, r } = m;

  gctx.clearRect(0, 0, gray.width, gray.height);
  [[a, 1 - e], [b, e]].forEach(([yi, w]) => {
    if (w <= 0.001) return;
    gctx.globalAlpha = m.alpha * w;
    for (const [x, y] of m.years[yi]) gctx.drawImage(sprite, x - r, y - r);
  });
  gctx.globalAlpha = 1;

  const img = gctx.getImageData(0, 0, gray.width, gray.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const al = d[i + 3];
    if (!al) continue;
    const l = al * 4;
    d[i] = LUT[l];
    d[i + 1] = LUT[l + 1];
    d[i + 2] = LUT[l + 2];
    d[i + 3] = al * 1.45 > 255 ? 255 : al * 1.45;
  }
  ctx.putImageData(img, 0, 0);

  ctx.save();
  ctx.lineWidth = 1 * m.dpr;
  ctx.strokeStyle = "rgba(217, 210, 255, 0.55)";
  ctx.stroke(m.outline);
  ctx.restore();

  const shown = e < 0.5 ? a : b;
  ctx.font = `600 ${10 * m.dpr}px system-ui, sans-serif`;
  ctx.fillStyle = "rgba(236, 233, 245, 0.85)";
  ctx.textBaseline = "bottom";
  ctx.fillText(YEARS[shown], 6 * m.dpr, canvas.height - 4 * m.dpr);
  const count = Math.round(m.years[a].length * (1 - e) + m.years[b].length * e);
  const label = fmt.format(count);
  ctx.fillStyle = "rgba(155, 151, 173, 0.95)";
  ctx.fillText(label, canvas.width - ctx.measureText(label).width - 6 * m.dpr, canvas.height - 4 * m.dpr);

  if (m.dot) {
    const x = m.dotXs[a] + (m.dotXs[b] - m.dotXs[a]) * e;
    const y = m.dotYs[a] + (m.dotYs[b] - m.dotYs[a]) * e;
    m.dot.setAttribute("cx", x.toFixed(1));
    m.dot.setAttribute("cy", y.toFixed(1));
    m.dot.removeAttribute("opacity");
  }
}

function miniPhase(seconds) {
  const total = MINI_SEGMENTS.reduce((s, v) => s + v, 0);
  let t = seconds % total;
  for (let i = 0; i < MINI_SEGMENTS.length; i++) {
    if (t < MINI_SEGMENTS[i]) {
      const hold = MINI_SEGMENTS[i] - MINI_FADE;
      const f = t < hold ? 0 : (t - hold) / MINI_FADE;
      const e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
      return [i, (i + 1) % YEARS.length, e];
    }
    t -= MINI_SEGMENTS[i];
  }
  return [0, 0, 0];
}

function setupMinis() {
  cancelAnimationFrame(miniFrame);
  if (!Object.keys(geoByName).length) return;
  minis = [...els.top3.querySelectorAll("canvas.mini-canvas")].map((c) =>
    makeMini(c, moveData.find((row) => row.neighborhood === c.dataset.n))
  );
  if (reduceMotion) {
    const yi = YEARS.indexOf(currentYear) >= 0 ? YEARS.indexOf(currentYear) : YEARS.length - 1;
    minis.forEach((m) => drawMini(m, yi, yi, 0));
    return;
  }
  const start = performance.now();
  const loop = (now) => {
    const [a, b, e] = miniPhase((now - start) / 1000);
    minis.forEach((m) => drawMini(m, a, b, e));
    miniFrame = requestAnimationFrame(loop);
  };
  miniFrame = requestAnimationFrame(loop);
}

/* ---------- Play ---------- */

function stopPlay() {
  clearInterval(playTimer);
  playTimer = null;
  els.play.setAttribute("aria-pressed", "false");
  els.play.querySelector(".play-icon").textContent = "▶";
  els.play.querySelector(".play-label").textContent = "Play 2013 → 2017";
}

function startPlay() {
  let i = 0;
  setYear(YEARS[i]);
  els.play.setAttribute("aria-pressed", "true");
  els.play.querySelector(".play-icon").textContent = "❚❚";
  els.play.querySelector(".play-label").textContent = "Pause";
  playTimer = setInterval(() => {
    i += 1;
    if (i >= YEARS.length) {
      stopPlay();
      return;
    }
    setYear(YEARS[i]);
  }, 1500);
}

els.play.addEventListener("click", () => (playTimer ? stopPlay() : startPlay()));

document.querySelectorAll("#controls button").forEach((btn) =>
  btn.addEventListener("click", () => {
    stopPlay();
    setYear(btn.dataset.year);
  })
);

/* ---------- Load ---------- */

function loadJson(path) {
  return fetch(path).then((response) => {
    if (!response.ok) throw new Error(`Could not load ${path}`);
    return response.json();
  });
}

paintLegend();

Promise.all([
  loadJson("./data/neighborhoods.geojson"),
  loadJson("./data/student_moves.json"),
  loadJson("./data/student_points.json")
])
  .then(([geo, moves, pts]) => {
    moveData = moves;
    moves.forEach((row) => {
      (row.map_areas || [row.neighborhood]).forEach((name) => (moveMap[name] = row));
    });

    const polygonNames = new Set(geo.features.map(neighborhoodName));
    Object.keys(moveMap)
      .filter((name) => !polygonNames.has(name))
      .forEach((name) => console.warn(`No map boundary named "${name}" in neighborhoods.geojson.`));

    geo.features.forEach((f) => {
      const g = f.geometry;
      const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
      (geoByName[neighborhoodName(f)] ||= []).push(...polys);
    });

    pointsByYear = pts.years.map(() => []);
    pts.neighborhoods.forEach((name) => (pointsByNeighborhood[name] = pts.years.map(() => [])));
    for (const [lat, lng, y, n] of pts.points) {
      pointsByYear[y].push([lat, lng]);
      pointsByNeighborhood[pts.neighborhoods[n]][y].push([lat, lng]);
    }
    allPoints = pointsByYear.flat();

    createBoundaries(geo);
    heat = new IridescentHeat().addTo(map);
    map.fitBounds(L.latLngBounds(allPoints), { padding: [24, 24] });

    setYear(currentYear);
  })
  .catch((error) => {
    console.error(error);
    els.status.textContent = "Error loading dashboard data: " + error.message;
    els.top3.innerHTML = `<div class="card">Could not load dashboard data.</div>`;
  });

window.setYear = setYear;
