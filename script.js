const statusEl = document.getElementById("status");
const top3El = document.getElementById("top3");
const legendEl = document.getElementById("legend");
const legendTitleEl = document.getElementById("legend-title");

let currentYear = "2017";
let geoData = null;
let moveData = null;
let moveMap = {};
let geoLayer = null;

// Single-hue sequential palette (light → dark = fewer → more students).
const PALETTE = ["#dadaeb", "#bcbddc", "#9e9ac8", "#756bb1", "#54278f"];
const NO_DATA_COLOR = "#e5e7eb";

// Some records use official community-area names that the boundary file
// splits into smaller neighborhoods. Map each record name to its polygons.
const NAME_ALIASES = {
  "Near North Side": [
    "River North",
    "Streeterville",
    "Gold Coast",
    "Magnificent Mile",
    "Old Town",
    "Rush & Division"
  ]
};

let bins = [];

const mapObj = L.map("map").setView([41.8781, -87.6298], 11);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: "© OpenStreetMap contributors"
}).addTo(mapObj);

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setYear(year) {
  currentYear = year;
  highlightActiveButton();
  updateBins();
  updateLegend();
  updateMap();
  updateTop3();
  updateStatus();
}

function highlightActiveButton() {
  const buttons = document.querySelectorAll("#controls button");
  buttons.forEach((btn) => {
    const active = btn.dataset.year === currentYear;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

function getNeighborhoodName(feature) {
  return (
    feature?.properties?.pri_neigh ||
    feature?.properties?.community ||
    feature?.properties?.name ||
    feature?.properties?.sec_neigh ||
    "Unknown Neighborhood"
  );
}

function getStudentsForYear(row, year) {
  if (!row || !row.years) return 0;
  if (year === "all") {
    return Object.values(row.years).reduce((sum, value) => sum + value, 0);
  }
  return row.years[year] || 0;
}

function getPeakYear(row) {
  if (!row || !row.years) return "N/A";
  let bestYear = null;
  let bestValue = -1;

  for (const [year, value] of Object.entries(row.years)) {
    if (value > bestValue) {
      bestValue = value;
      bestYear = year;
    }
  }
  return bestYear;
}

// Five equal-width bins sized to the selected view, so "All Time" totals
// spread across the palette instead of all landing in the top color.
function updateBins() {
  const max = Math.max(
    1,
    ...moveData.map((row) => getStudentsForYear(row, currentYear))
  );
  const step = Math.ceil(max / PALETTE.length / 10) * 10;
  bins = PALETTE.map((color, i) => ({
    min: i * step + 1,
    max: (i + 1) * step,
    color
  }));
}

function getColor(value) {
  if (!value || value <= 0) return NO_DATA_COLOR;
  const bin = bins.find((b) => value <= b.max) || bins[bins.length - 1];
  return bin.color;
}

function updateLegend() {
  const label = currentYear === "all" ? "2013–2017 total" : currentYear;
  if (legendTitleEl) legendTitleEl.textContent = `Students moving in (${label})`;

  const rows = [...bins].reverse().map(
    (b) => `<div><span style="background:${b.color}"></span> ${b.min}–${b.max}</div>`
  );
  rows.push(`<div><span style="background:${NO_DATA_COLOR}"></span> No data</div>`);
  legendEl.innerHTML = rows.join("");
}

function buildMoveMap(data) {
  const result = {};
  data.forEach((row) => {
    result[row.neighborhood] = row;
    (NAME_ALIASES[row.neighborhood] || []).forEach((alias) => {
      result[alias] = row;
    });
  });
  return result;
}

function warnUnmatched() {
  const polygonNames = new Set(geoData.features.map(getNeighborhoodName));
  moveData.forEach((row) => {
    const targets = NAME_ALIASES[row.neighborhood] || [row.neighborhood];
    if (!targets.some((name) => polygonNames.has(name))) {
      console.warn(
        `No map boundary matches "${row.neighborhood}". Add it to NAME_ALIASES in script.js.`
      );
    }
  });
}

function featureStyle(feature) {
  const row = moveMap[getNeighborhoodName(feature)];
  const students = getStudentsForYear(row, currentYear);

  return {
    color: "#111827",
    weight: students > 0 ? 2 : 1,
    opacity: students > 0 ? 0.9 : 0.4,
    fillColor: getColor(students),
    fillOpacity: students > 0 ? 0.85 : 0.1
  };
}

function popupHtml(feature) {
  const name = getNeighborhoodName(feature);
  const row = moveMap[name];

  if (!row) {
    return `<strong>${escapeHtml(name)}</strong><br/>No synthetic student movement assigned yet.`;
  }

  const students = getStudentsForYear(row, currentYear);
  const partOf =
    row.neighborhood !== name
      ? `<br/><small>Part of ${escapeHtml(row.neighborhood)}</small>`
      : "";

  return `
    <strong>${escapeHtml(name)}</strong>${partOf}<br/>
    Students (${currentYear === "all" ? "all time" : currentYear}): ${students}<br/>
    Peak year: ${escapeHtml(getPeakYear(row))}<br/>
    ZIP: ${escapeHtml(row.zip || "N/A")}<br/>
    Avg rent: $${escapeHtml(row.avg_rent ?? "N/A")}<br/>
    Rent trend: ${escapeHtml(row.rent_trend || "N/A")}<br/>
    Transit: ${escapeHtml(row.transit || "N/A")}<br/>
    <em>${escapeHtml(row.summary || "")}</em>
  `;
}

function createMap() {
  geoLayer = L.geoJSON(geoData, {
    style: featureStyle,
    onEachFeature: (feature, layer) => {
      layer.bindPopup(() => popupHtml(feature));
      layer.on({
        mouseover: (e) => {
          e.target.setStyle({
            weight: 4,
            color: "#000000",
            opacity: 1,
            fillOpacity: 0.95
          });
          e.target.bringToFront();
        },
        mouseout: () => geoLayer.resetStyle(layer)
      });
    }
  }).addTo(mapObj);

  // Fit to the city once; later year changes keep the user's zoom and pan.
  if (geoLayer.getBounds().isValid()) {
    mapObj.fitBounds(geoLayer.getBounds());
  }
}

function updateMap() {
  if (!geoLayer) return;
  geoLayer.setStyle(featureStyle);
  mapObj.closePopup();
}

function updateTop3() {
  if (!moveData) return;

  const ranked = [...moveData]
    .map((row) => ({
      ...row,
      studentsNow: getStudentsForYear(row, currentYear),
      peakYear: getPeakYear(row)
    }))
    .sort((a, b) => b.studentsNow - a.studentsNow)
    .slice(0, 3);

  top3El.innerHTML = ranked.map((item, index) => `
    <article class="card">
      <div class="rank">Top ${index + 1}</div>
      <h4>${escapeHtml(item.neighborhood)}</h4>
      <div class="meta"><strong>Students:</strong> ${item.studentsNow}</div>
      <div class="meta"><strong>Peak year:</strong> ${escapeHtml(item.peakYear)}</div>
      <div class="meta"><strong>ZIP:</strong> ${escapeHtml(item.zip || "N/A")}</div>
      <div class="meta"><strong>Average rent:</strong> $${escapeHtml(item.avg_rent ?? "N/A")}</div>
      <div class="meta"><strong>Rent trend:</strong> ${escapeHtml(item.rent_trend || "N/A")}</div>
      <div class="meta"><strong>Transit:</strong> ${escapeHtml(item.transit || "N/A")}</div>
      <div class="summary">${escapeHtml(item.summary || "")}</div>
    </article>
  `).join("");
}

function updateStatus() {
  if (!geoData || !moveData) return;
  const label = currentYear === "all" ? "all years combined" : currentYear;
  statusEl.textContent = `Showing neighborhood popularity for ${label}.`;
}

Promise.all([
  fetch("./data/neighborhoods.geojson").then((response) => {
    if (!response.ok) throw new Error("Could not load neighborhoods.geojson");
    return response.json();
  }),
  fetch("./data/student_moves.json").then((response) => {
    if (!response.ok) throw new Error("Could not load student_moves.json");
    return response.json();
  })
])
  .then(([geojson, moves]) => {
    geoData = geojson;
    moveData = moves;
    moveMap = buildMoveMap(moveData);
    warnUnmatched();
    updateBins();
    createMap();
    setYear(currentYear);
  })
  .catch((error) => {
    console.error(error);
    statusEl.textContent = "Error loading dashboard data: " + error.message;
    top3El.innerHTML = `<div class="card">Could not load dashboard data.</div>`;
  });

window.setYear = setYear;
