// Map tab: Environment Canada (MSC GeoMet) weather layers on a Leaflet map.
// Radar, daily rain totals, satellite cloud and lightning, each with its own time steps.

const GEOMET = 'https://geo.weather.gc.ca/geomet';

// Each overlay: one or more WMS layers that share the same time steps.
const OVERLAYS = {
  radar: {
    label: 'Radar',
    layers: [{ name: 'RADAR_1KM_RRAI' }, { name: 'RADAR_1KM_RSNO' }],
    timeLayer: 'RADAR_1KM_RRAI', every: 2, play: true, // every 2nd 6-min frame = 12 min
    note: 'Rain (mm/h) and snow (cm/h), last 3 hours.',
  },
  rain: {
    label: 'Rain totals',
    layers: [{ name: 'HRDPA_2.5km_Precip-Accum24h-T12Z' }],
    timeLayer: 'HRDPA_2.5km_Precip-Accum24h-T12Z', every: 1, play: false, daily: true,
    note: '24-hour precipitation (mm), radar and gauges combined. Pick the day with the slider.',
  },
  cloud: {
    label: 'Cloud',
    layers: [{ name: '__GOES__' }],
    timeLayer: '__GOES__', every: 3, play: true, // 30-min steps
    note: 'Satellite: visible by day, infrared at night. Last 24 hours.',
  },
  lightning: {
    label: 'Lightning',
    layers: [{ name: 'Lightning_2.5km_Density' }],
    timeLayer: 'Lightning_2.5km_Density', every: 1, play: true,
    note: 'Lightning flash density, last 3 hours. Shows where storms are tracking.',
  },
};

const M = { map: null, base: {}, wms: [], marker: null, fields: null, key: 'radar', times: [], idx: 0, timer: null, loc: null, opacity: 0.75 };

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00Z`;

// Parse a WMS time dimension like "start/end/PT6M" (or a comma list) into Date objects.
function parseTimes(dim) {
  if (!dim) return [];
  if (dim.includes(',')) return dim.split(',').map(s => new Date(s.trim()));
  const [a, b, p] = dim.trim().split('/');
  const m = /PT?(\d+)([HMD])/.exec(p || '');
  if (!m) return [new Date(b || a)];
  const step = +m[1] * { M: 60e3, H: 3600e3, D: 864e5 }[m[2]];
  const out = [];
  for (let t = Date.parse(a); t <= Date.parse(b); t += step) out.push(new Date(t));
  return out;
}

async function layerTimes(name) {
  const url = `${GEOMET}?service=WMS&version=1.3.0&request=GetCapabilities&layer=${encodeURIComponent(name)}`;
  const xml = await (await fetch(url)).text();
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const layer = [...doc.getElementsByTagName('Layer')].find(l => l.getElementsByTagName('Name')[0]?.textContent === name);
  const dim = [...(layer || doc).getElementsByTagName('Dimension')].find(d => d.getAttribute('name') === 'time');
  return parseTimes(dim?.textContent);
}

// GOES-West sits over the Pacific, GOES-East over the Atlantic; use the one that sees the location better.
const goesLayer = lon => (lon < -105 ? 'GOES-West_1km_DayVis-NightIR' : 'GOES-East_1km_DayVis-NightIR');
const realName = (n, lon) => (n === '__GOES__' ? goesLayer(lon) : n);

function fmtTime(d, daily) {
  if (daily) return `24 h ending ${d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' })}`;
  return d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

function stop() { clearInterval(M.timer); M.timer = null; const b = document.getElementById('mapPlay'); if (b) b.textContent = '▶'; }

function showFrame(i) {
  M.idx = Math.max(0, Math.min(M.times.length - 1, i));
  const t = M.times[M.idx];
  if (!t) return;
  M.wms.forEach(l => l.setParams({ time: iso(t) }));
  const s = document.getElementById('mapSlider'); if (s) s.value = M.idx;
  const lbl = document.getElementById('mapTime');
  if (lbl) lbl.textContent = fmtTime(t, OVERLAYS[M.key].daily) + (M.idx === M.times.length - 1 ? ' · latest' : '');
}

async function setOverlay(key) {
  stop();
  M.key = key;
  const ov = OVERLAYS[key], lon = M.loc?.lon ?? -106;
  document.querySelectorAll('#mapLayers button').forEach(b => b.classList.toggle('active', b.dataset.ov === key));
  M.wms.forEach(l => M.map.removeLayer(l));
  M.wms = ov.layers.map(l => window.L.tileLayer.wms(GEOMET, {
    layers: realName(l.name, lon), format: 'image/png', transparent: true, version: '1.3.0',
    opacity: M.opacity, attribution: 'Weather: <a href="https://eccc-msc.github.io/open-data/" target="_blank" rel="noopener">Environment Canada MSC</a>',
    tileSize: 512, zIndex: 10,
  }).addTo(M.map));

  document.getElementById('mapNote').textContent = ov.note;
  document.getElementById('mapLegend').innerHTML = ov.layers.map(l => `<img alt="Legend" src="${GEOMET}?service=WMS&version=1.3.0&request=GetLegendGraphic&sld_version=1.1.0&format=image/png&layer=${encodeURIComponent(realName(l.name, lon))}">`).join('');
  document.getElementById('mapPlay').hidden = !ov.play;
  document.getElementById('mapTime').textContent = 'Loading times…';

  try {
    const all = await layerTimes(realName(ov.timeLayer, lon));
    if (M.key !== key) return;
    // Keep the most recent frames at the chosen step, ending on the latest.
    const pick = all.filter((_, k) => (all.length - 1 - k) % ov.every === 0);
    M.times = key === 'cloud' ? pick.slice(-48) : pick; // cloud: last 24 h
    const s = document.getElementById('mapSlider');
    s.max = Math.max(0, M.times.length - 1);
    showFrame(M.times.length - 1);
  } catch {
    M.times = [];
    document.getElementById('mapTime').textContent = 'Latest (time list unavailable offline)';
  }
}

function play() {
  if (M.timer) { stop(); return; }
  if (!M.times.length) return;
  document.getElementById('mapPlay').textContent = '❚❚';
  let i = M.idx >= M.times.length - 1 ? 0 : M.idx;
  showFrame(i);
  M.timer = setInterval(() => {
    i += 1;
    if (i >= M.times.length) { showFrame(M.times.length - 1); stop(); return; }
    showFrame(i);
  }, 900);
}

function setBase(name) {
  Object.entries(M.base).forEach(([k, l]) => (k === name ? l.addTo(M.map) : M.map.removeLayer(l)));
  document.querySelectorAll('#mapBase button').forEach(b => b.classList.toggle('active', b.dataset.base === name));
  try { localStorage.setItem('mapBase', name); } catch {}
}

function sizeMap() {
  const el = document.getElementById('mapBox');
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY;
  const tabs = document.getElementById('tabs')?.offsetHeight || 64;
  el.style.height = Math.max(320, window.innerHeight - top - tabs - 12) + 'px';
  M.map?.invalidateSize();
}

function placeMarkers(loc, locs) {
  if (M.fields) M.map.removeLayer(M.fields);
  M.fields = window.L.layerGroup(locs.map(l => window.L.circleMarker([l.lat, l.lon], {
    radius: l.id === loc.id ? 7 : 5, weight: 2, color: '#ffffff', fillColor: l.id === loc.id ? '#d03b3b' : '#2a78d6', fillOpacity: 1,
  }).bindTooltip(l.name))).addTo(M.map);
}

export function renderMap(container, loc, locs) {
  if (!window.L) { container.innerHTML = '<div class="empty">The map needs a connection the first time it loads.</div>'; return; }
  const first = !M.map;
  if (first) {
    container.innerHTML = `
      <div class="map-top">
        <div class="seg" id="mapLayers">${Object.entries(OVERLAYS).map(([k, o]) => `<button data-ov="${k}">${o.label}</button>`).join('')}</div>
        <div class="seg" id="mapBase"><button data-base="map">Map</button><button data-base="sat">Satellite</button></div>
      </div>
      <div class="map-box" id="mapBox"></div>
      <div class="map-ctrl card">
        <div class="map-time-row">
          <button class="btn" id="mapPlay" aria-label="Play">▶</button>
          <input type="range" id="mapSlider" min="0" max="0" value="0" aria-label="Time">
        </div>
        <div class="map-time" id="mapTime"></div>
        <div class="sub" id="mapNote" style="margin:4px 0 6px"></div>
        <div class="map-legend" id="mapLegend"></div>
        <p class="note">Hail paths: no free hail-swath data is published for Canada. Use lightning and radar to follow storm cells.</p>
      </div>`;
    M.map = window.L.map('mapBox', { zoomControl: true, attributionControl: true }).setView([loc.lat, loc.lon], 8);
    M.base.map = window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' });
    M.base.sat = window.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, attribution: 'Imagery © Esri' });
    let saved = 'map'; try { saved = localStorage.getItem('mapBase') || 'map'; } catch {}
    setBase(saved);
    document.getElementById('mapLayers').onclick = e => { const b = e.target.closest('button'); if (b) setOverlay(b.dataset.ov); };
    document.getElementById('mapBase').onclick = e => { const b = e.target.closest('button'); if (b) setBase(b.dataset.base); };
    document.getElementById('mapPlay').onclick = play;
    document.getElementById('mapSlider').oninput = e => { stop(); showFrame(+e.target.value); };
    window.addEventListener('resize', sizeMap);
  }
  const moved = !M.loc || M.loc.id !== loc.id || M.loc.lat !== loc.lat || M.loc.lon !== loc.lon;
  M.loc = loc;
  placeMarkers(loc, locs);
  requestAnimationFrame(() => {
    sizeMap();
    if (moved) M.map.setView([loc.lat, loc.lon], first ? 8 : M.map.getZoom());
    if (first || moved) setOverlay(M.key); // GOES side depends on longitude
  });
}

export function leaveMap() { stop(); }
