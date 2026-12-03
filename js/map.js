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
  hail: {
    label: 'Hail risk',
    layers: [], hail: true,
    note: 'Storm tracks over the last 3 hours: the strongest radar reading at each spot. Very intense cores usually mean hail, but radar can\'t tell heavy rain from hail, so check the field.',
  },
};

// ---- Hail risk: scan every radar frame of the last 3 h and keep the strongest class at each pixel ----
// Rain rate is derived from radar reflectivity (Z = 200 R^1.6): 50 mm/h ≈ 50 dBZ, 100 ≈ 55 dBZ, 200 ≈ 60 dBZ.
const HAIL_CLASSES = [
  { min: 50, color: [250, 178, 25], label: 'Hail possible', sub: '50+ mm/h' },
  { min: 100, color: [240, 106, 26], label: 'Hail likely', sub: '100+ mm/h' },
  { min: 200, color: [208, 59, 59], label: 'Large hail likely', sub: '200+ mm/h' },
];
// A custom style that paints each class a pure marker colour (values below the first class are transparent),
// so the pixels can be read back exactly. Pure R, G, B = class 1, 2, 3.
const MARK = ['#ff0000', '#00ff00', '#0000ff'];
const HAIL_SLD = `<StyledLayerDescriptor version="1.0.0" xmlns="http://www.opengis.net/sld" xmlns:ogc="http://www.opengis.net/ogc"><NamedLayer><Name>RADAR_1KM_RRAI</Name><UserStyle><FeatureTypeStyle><Rule><RasterSymbolizer><ColorMap type="intervals">${HAIL_CLASSES.map((c, i) => `<ColorMapEntry color="${MARK[i]}" quantity="${c.min}"/>`).join('')}<ColorMapEntry color="${MARK[2]}" quantity="100000"/></ColorMap></RasterSymbolizer></Rule></FeatureTypeStyle></UserStyle></NamedLayer></StyledLayerDescriptor>`;

function classOf(r, g, b, a) {
  if (a < 128) return 0;
  if (b > 128 && r < 128 && g < 128) return 3;
  if (g > 128 && r < 128) return 2;
  if (r > 128 && g < 128) return 1;
  return 0;
}

async function hailFrame(t, bbox, w, h, signal) {
  const q = new URLSearchParams({
    service: 'WMS', version: '1.3.0', request: 'GetMap', layers: 'RADAR_1KM_RRAI', crs: 'EPSG:3857',
    bbox: bbox.join(','), width: w, height: h, format: 'image/png', transparent: 'true', time: iso(t), sld_body: HAIL_SLD,
  });
  const res = await fetch(`${GEOMET}?${q}`, { signal });
  if (!res.ok || !(res.headers.get('content-type') || '').includes('image')) throw new Error('frame');
  const bmp = await createImageBitmap(await res.blob());
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.drawImage(bmp, 0, 0);
  return g.getImageData(0, 0, w, h).data;
}

const HAIL_LOG = 'hailLog';
function readLog() { try { return JSON.parse(localStorage.getItem(HAIL_LOG)) || []; } catch { return []; } }

// Remember storm hits on saved fields, so they still show after the 3-hour radar window has passed.
function logHits(hits) {
  const cutoff = Date.now() - 14 * 864e5;
  const log = readLog().filter(e => e.t > cutoff);
  hits.forEach(hh => {
    const dup = log.find(e => e.id === hh.id && Math.abs(e.t - hh.t) < 3 * 3600e3);
    if (dup) { if (hh.cls > dup.cls) Object.assign(dup, hh); } else log.push(hh);
  });
  try { localStorage.setItem(HAIL_LOG, JSON.stringify(log)); } catch {}
  return log;
}

function hailLegend() {
  return `<div class="hail-key">${HAIL_CLASSES.map(c => `<span><i style="background:rgb(${c.color})"></i>${c.label} <em>${c.sub}</em></span>`).join('')}</div>`;
}

function showHailLog(locs) {
  const el = document.getElementById('mapHits');
  if (!el) return;
  const names = Object.fromEntries(locs.map(l => [l.id, l.name]));
  const log = readLog().filter(e => names[e.id]).sort((a, b) => b.t - a.t).slice(0, 8);
  el.innerHTML = log.length
    ? `<div class="hail-hits"><b>Storm cores over your fields (last 14 days)</b>${log.map(e => `<div><i style="background:rgb(${HAIL_CLASSES[e.cls - 1].color})"></i>${names[e.id]} · ${HAIL_CLASSES[e.cls - 1].label} · ${new Date(e.t).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>`).join('')}</div>`
    : '<div class="sub">No storm cores have crossed your saved fields in the last 14 days.</div>';
}

async function scanHail() {
  if (M.key !== 'hail') return;
  M.hailAbort?.abort();
  const ctl = (M.hailAbort = new AbortController());
  const lbl = document.getElementById('mapTime');
  const size = M.map.getSize();
  const scale = Math.min(1, 900 / Math.max(size.x, size.y)); // keep requests small on big screens
  const w = Math.max(64, Math.round(size.x * scale)), h = Math.max(64, Math.round(size.y * scale));
  const bounds = M.map.getBounds();
  const crs = window.L.CRS.EPSG3857;
  const sw = crs.project(bounds.getSouthWest()), ne = crs.project(bounds.getNorthEast());
  const bbox = [sw.x, sw.y, ne.x, ne.y];
  try {
    lbl.textContent = 'Scanning radar…';
    const all = await layerTimes('RADAR_1KM_RRAI');
    if (ctl.signal.aborted) return;
    const best = new Uint8Array(w * h), when = new Float64Array(w * h);
    let done = 0, failed = 0, next = 0;
    const worker = async () => {
      while (next < all.length) {
        const t = all[next++];
        try {
          const px = await hailFrame(t, bbox, w, h, ctl.signal);
          for (let p = 0, k = 0; p < best.length; p++, k += 4) {
            const c = classOf(px[k], px[k + 1], px[k + 2], px[k + 3]);
            if (c > best[p] || (c && c === best[p] && +t > when[p])) { best[p] = c; when[p] = +t; }
          }
        } catch (e) { if (ctl.signal.aborted) return; failed++; }
        done++;
        if (!ctl.signal.aborted) lbl.textContent = `Scanning radar… ${done}/${all.length}`;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    if (ctl.signal.aborted || M.key !== 'hail') return;

    // Paint the classes in their display colours.
    const out = new OffscreenCanvas(w, h), g = out.getContext('2d'), img = g.createImageData(w, h);
    let cells = 0;
    for (let p = 0; p < best.length; p++) {
      if (!best[p]) continue;
      cells++;
      const [r, gg, b] = HAIL_CLASSES[best[p] - 1].color;
      img.data.set([r, gg, b, 235], p * 4);
    }
    g.putImageData(img, 0, 0);
    const url = URL.createObjectURL(await out.convertToBlob({ type: 'image/png' }));
    if (M.hailLayer) { M.map.removeLayer(M.hailLayer); URL.revokeObjectURL(M.hailLayer._url); }
    M.hailLayer = window.L.imageOverlay(url, bounds, { opacity: 0.85, zIndex: 10, interactive: false }).addTo(M.map);

    // Check each saved field in view: worst class within ~2 km.
    const hits = [];
    M.locs.forEach(l => {
      if (!bounds.contains([l.lat, l.lon])) return;
      const pt = crs.project(window.L.latLng(l.lat, l.lon));
      const cx = Math.round((pt.x - sw.x) / (ne.x - sw.x) * w), cy = Math.round((ne.y - pt.y) / (ne.y - sw.y) * h);
      const rad = Math.max(1, Math.round(2000 / ((ne.x - sw.x) / w) / Math.cos(l.lat * Math.PI / 180)));
      let cls = 0, t = 0;
      for (let y = cy - rad; y <= cy + rad; y++) for (let x = cx - rad; x <= cx + rad; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const p = y * w + x;
        if (best[p] > cls || (best[p] && best[p] === cls && when[p] > t)) { cls = best[p]; t = when[p]; }
      }
      if (cls) hits.push({ id: l.id, cls, t });
    });
    logHits(hits);
    showHailLog(M.locs);
    const span = all.length ? `${fmtTime(all[0])} – ${fmtTime(all[all.length - 1])}` : '';
    lbl.textContent = (cells ? 'Storm cores found' : 'No intense storm cores') + (span ? ` · ${span}` : '') + (failed ? ` (${failed} frames missing)` : '');
  } catch (e) {
    if (!ctl.signal.aborted) lbl.textContent = 'Radar scan unavailable (offline?)';
  }
}

function clearHail() {
  M.hailAbort?.abort();
  if (M.hailLayer) { M.map.removeLayer(M.hailLayer); URL.revokeObjectURL(M.hailLayer._url); M.hailLayer = null; }
}

const M = { map: null, base: {}, wms: [], marker: null, fields: null, locs: [], hailLayer: null, hailAbort: null, hailTimer: null, key: 'radar', times: [], idx: 0, timer: null, loc: null, opacity: 0.75 };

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
  clearHail();
  M.wms = ov.layers.map(l => window.L.tileLayer.wms(GEOMET, {
    layers: realName(l.name, lon), format: 'image/png', transparent: true, version: '1.3.0',
    opacity: M.opacity, attribution: 'Weather: <a href="https://eccc-msc.github.io/open-data/" target="_blank" rel="noopener">Environment Canada MSC</a>',
    tileSize: 512, zIndex: 10,
  }).addTo(M.map));

  document.getElementById('mapNote').textContent = ov.note;
  document.getElementById('mapSliderRow').hidden = !!ov.hail;
  document.getElementById('mapHits').hidden = !ov.hail;
  if (ov.hail) {
    document.getElementById('mapLegend').innerHTML = hailLegend();
    showHailLog(M.locs);
    M.times = [];
    return scanHail();
  }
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
        <div class="map-time-row" id="mapSliderRow">
          <button class="btn" id="mapPlay" aria-label="Play">▶</button>
          <input type="range" id="mapSlider" min="0" max="0" value="0" aria-label="Time">
        </div>
        <div class="map-time" id="mapTime"></div>
        <div class="sub" id="mapNote" style="margin:4px 0 6px"></div>
        <div class="map-legend" id="mapLegend"></div>
        <div id="mapHits" hidden></div>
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
    // Hail risk is computed for the area in view, so rescan after panning or zooming.
    M.map.on('moveend', () => { if (M.key !== 'hail') return; clearTimeout(M.hailTimer); M.hailTimer = setTimeout(scanHail, 600); });
  }
  const moved = !M.loc || M.loc.id !== loc.id || M.loc.lat !== loc.lat || M.loc.lon !== loc.lon;
  M.loc = loc;
  M.locs = locs;
  placeMarkers(loc, locs);
  requestAnimationFrame(() => {
    sizeMap();
    if (moved) M.map.setView([loc.lat, loc.lon], first ? 8 : M.map.getZoom());
    if (first || moved) setOverlay(M.key); // GOES side depends on longitude
    else if (M.key === 'hail') scanHail(); // refresh: the radar window has moved on
  });
}

export function leaveMap() { stop(); M.hailAbort?.abort(); }
