import * as A from './ag.js';
import * as API from './api.js';
import { chart, destroyAll, series, css } from './charts.js';
import { renderMap, leaveMap } from './map.js';
import { wxSvg, wxImg } from './icons.js';

const APP_VERSION = self.APP_VERSION || 'dev';
const $ = sel => document.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- state ----------
const S = {
  settings: { ...A.DEFAULT_SETTINGS, ...A.migrateSettings(API.store.get('settings', null)) },
  locs: API.store.get('locations', []),
  activeId: API.store.get('activeLoc', null),
  tab: ((t) => (t === 'hourly' ? 'now' : t))(API.store.get('tab', 'now')), // Hourly merged into Now in v1.8
  hourlyRange: API.store.get('hourlyRange', '48'),
  fc: null, fcAt: 0, stale: false,
  normals: null, season: null, seasonArch: null,
  rated: [], nowIdx: 0, todayIdx: 0,
};
let U = A.makeUnits(S.settings.units);

const saveSettings = () => { API.store.set('settings', S.settings); U = A.makeUnits(S.settings.units); };
const saveLocs = () => { API.store.set('locations', S.locs); API.store.set('activeLoc', S.activeId); };
const activeLoc = () => S.locs.find(l => l.id === S.activeId) || S.locs[0] || null;

// ---------- time helpers (Open-Meteo times are local to the location) ----------
const parse = s => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13) || 0, +s.slice(14, 16) || 0);
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const hourLbl = d => { const h = d.getHours(); return h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`; };
const dayLbl = d => `${DOW[d.getDay()]} ${d.getDate()}`;
const dateLbl = d => `${MON[d.getMonth()]} ${d.getDate()}`;
const clock = s => { const d = parse(s); const m = d.getMinutes(); const h = d.getHours() % 12 || 12; return `${h}:${String(m).padStart(2, '0')} ${d.getHours() < 12 ? 'am' : 'pm'}`; };
const sum = a => a.reduce((x, y) => x + (y ?? 0), 0);
const round = (v, n = 0) => (v == null || isNaN(v) ? '–' : Number(v).toFixed(n));
// Round for charts; a missing value becomes a gap instead of an error.
const fx = (v, n = 1) => (v == null || !isFinite(v) ? null : +(+v).toFixed(n));

// ---------- UI plumbing ----------
function status(msg, err = false) {
  const el = $('#status');
  if (!msg) { el.hidden = true; return; }
  el.hidden = false; el.className = 'status' + (err ? ' err' : ''); el.innerHTML = msg;
}
function openSheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; }
function closeSheet() { $('#sheet').hidden = true; }
const pill = (level, text) => `<span class="pill ${level}"><span class="dot">${level === 'good' ? '✓' : level === 'marginal' ? '!' : '✕'}</span>${esc(text || { good: 'Good', marginal: 'Marginal', poor: 'Poor' }[level])}</span>`;

function applyTheme() {
  const t = S.settings.theme;
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

function renderLocSelect() {
  const sel = $('#locSelect');
  if (!S.locs.length) { sel.innerHTML = '<option>Add a location →</option>'; return; }
  sel.innerHTML = S.locs.map(l => `<option value="${l.id}" ${l.id === S.activeId ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
}

function setTab(tab) {
  if (S.tab === 'map' && tab !== 'map') leaveMap();
  S.tab = tab; API.store.set('tab', tab);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  window.scrollTo(0, 0);
  document.querySelectorAll('.tab').forEach(s => s.classList.toggle('active', s.id === `tab-${tab}`));
  renderTab();
}

function renderTab() {
  destroyAll();
  const t = S.tab;
  if (t === 'settings') return renderSettings();
  if (t === 'map') { const loc = activeLoc(); if (loc) renderMap($('#tab-map'), loc, S.locs); else $('#tab-map').innerHTML = '<div class="empty">Add a field or location in <a href="#" data-goto="settings">Settings</a> first.</div>'; return; }
  if (!S.fc) {
    $(`#tab-${t}`).innerHTML = `<div class="empty">${S.locs.length ? 'Loading forecast…' : 'Add a field or location in <a href="#" data-goto="settings">Settings</a> to get started.'}</div>`;
    return;
  }
  ({ now: renderNow, spray: renderSpray, daily: renderDaily, season: renderSeason, agro: renderAgro })[t]();
}

// ---------- data loading ----------
async function load(force = false) {
  const loc = activeLoc();
  renderLocSelect();
  if (!loc) { S.fc = null; renderTab(); return; }
  S.activeId = loc.id;
  $('#btnRefresh').classList.add('spin');
  if (!S.fc) status('Loading forecast…');
  try {
    const r = await API.fetchForecast(loc, force);
    S.fc = r.data; S.fcAt = r.at; S.stale = r.stale;
    derive();
    status(r.stale ? `Offline — showing forecast saved ${new Date(r.at).toLocaleString()}.` : '', r.stale);
  } catch (e) {
    S.fc = null;
    status(`Couldn't load the forecast: ${esc(e.message)}. Check your connection and tap refresh.`, true);
  } finally {
    $('#btnRefresh').classList.remove('spin');
  }
  updatedLbl();
  renderTab();
  loadExtras(loc);
}

// Longer-range data loads after the main forecast so the first screen appears quickly.
async function loadExtras(loc) {
  S.normals = null; S.season = null; S.seasonArch = null;
  const jobs = [
    API.fetchNormalsArchive(loc).then(r => { S.normals = A.buildNormals(r.data); }).catch(() => {}),
    API.fetchSeasonal(loc).then(r => { S.season = r.data; }).catch(() => {}),
    API.fetchSeasonArchive(loc, plantDate()).then(r => { S.seasonArch = r?.data || null; }).catch(() => {}),
  ];
  for (const j of jobs) j.then(() => { if (loc.id === S.activeId && ['daily', 'season', 'agro'].includes(S.tab)) renderTab(); });
}

function updatedLbl() {
  if (!S.fcAt) { $('#updated').textContent = ''; return; }
  const mins = Math.round((Date.now() - S.fcAt) / 60e3);
  $('#updated').textContent = `Updated ${mins < 1 ? 'just now' : mins < 60 ? mins + ' min ago' : new Date(S.fcAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${S.stale ? ' (offline)' : ''}`;
}

function derive() {
  const h = S.fc.hourly, cur = S.fc.current.time;
  S.nowIdx = Math.max(0, h.time.indexOf(cur.slice(0, 13) + ':00'));
  S.todayIdx = Math.max(0, S.fc.daily.time.indexOf(cur.slice(0, 10)));
  S.rated = h.time.map((_, i) => A.sprayHour(h, i, S.settings, U));
}

function plantDate() {
  if (S.settings.plantDate) return S.settings.plantDate;
  const now = new Date();
  const y = now.getMonth() < 3 ? now.getFullYear() - 1 : now.getFullYear(); // before April → last season
  return `${y}-05-01`;
}

// ---------- shared bits ----------
function windText(kmh, dir, gust) {
  return `${A.windArrow(dir)} ${A.compass(dir)} ${U.fmtW(kmh)}${gust != null ? `<small> g${U.fmtW(gust)}</small>` : ''} <small>${U.wU}</small>`;
}

function nextWindowText() {
  const r = S.rated, h = S.fc.hourly, n = S.nowIdx;
  const wins = A.sprayWindows(r, h.time, n, 2).filter(w => w.start < n + 168);
  if (!wins.length) return 'No good spray window (2 h or longer) in the next 7 days.';
  const w = wins[0];
  const endLbl = hourLbl(parse(h.time[w.end + 1] || h.time[w.end]));
  if (w.start === n) return `Good now until ${endLbl} (${w.len} h).`;
  const d = parse(h.time[w.start]);
  const sameDay = h.time[w.start].slice(0, 10) === h.time[n].slice(0, 10);
  return `Next good window: ${sameDay ? 'today' : dayLbl(d)} ${hourLbl(d)} – ${endLbl} (${w.len} h).`;
}

function sprayNowCard() {
  const r = S.rated[S.nowIdx];
  const reasons = r.reasons.length ? r.reasons.map(x => esc(x.msg)).join(' · ') : 'All conditions within your limits.';
  return `<div class="card spray-now lvl-${r.level}">
    <h2>Spray conditions now</h2>
    <div>${pill(r.level, { good: 'Good to spray', marginal: 'Use caution', poor: 'Don’t spray' }[r.level])}</div>
    <div class="sub" style="margin:0">${reasons}</div>
    <div><b>${esc(nextWindowText())}</b></div>
  </div>`;
}

const WARN_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>';

function alerts() {
  const h = S.fc.hourly, n = S.nowIdx, out = [];
  const range = (a, b) => h.time.slice(n + a, n + b).map((_, k) => n + a + k);
  const next24 = range(0, 24), next48 = range(0, 48);
  const minT = Math.min(...next24.map(i => h.temperature_2m[i]));
  if (minT <= -2.2) out.push(['bad', `Hard freeze: low of ${U.fmtT(minT)} in the next 24 h.`]);
  else if (minT <= 0) out.push(['', `Frost risk: low of ${U.fmtT(minT)} in the next 24 h.`]);
  const rain48 = sum(next48.map(i => h.precipitation[i]));
  if (rain48 >= 25) out.push(['', `Heavy rain: ${U.fmtP(rain48)} ${U.pU} expected in the next 48 h.`]);
  const gust = Math.max(...next24.map(i => h.wind_gusts_10m[i]));
  if (gust >= 56) out.push(['bad', `Damaging gusts up to ${U.fmtW(gust)} ${U.wU} in the next 24 h.`]);
  const maxT = Math.max(...next48.map(i => h.temperature_2m[i]));
  if (maxT >= 35) out.push(['bad', `Heat stress: high of ${U.fmtT(maxT)} in the next 48 h.`]);
  const storms = next24.filter(i => h.weather_code[i] >= 95).length;
  if (storms) out.push(['bad', `Thunderstorms possible in the next 24 h.`]);
  return out.length ? `<div class="chips">${out.map(([c, m]) => `<span class="chip ${c}">${WARN_ICON}${esc(m)}</span>`).join('')}</div>` : '';
}

function hourSheet(i) {
  const h = S.fc.hourly, r = S.rated[i], d = parse(h.time[i]);
  return `<h3>${dayLbl(d)} · ${hourLbl(d)}</h3>
    <p>${pill(r.level)}</p>
    ${r.reasons.length ? `<ul class="reasons">${r.reasons.map(x => `<li>${esc(x.msg)}</li>`).join('')}</ul>` : '<p class="sub">All conditions within your limits.</p>'}
    <div class="stats">
      <div class="stat"><div class="k">Temperature</div><div class="v">${U.fmtT(h.temperature_2m[i])}</div></div>
      <div class="stat"><div class="k">Humidity</div><div class="v">${h.relative_humidity_2m[i]}<small>%</small></div></div>
      <div class="stat"><div class="k">Delta T</div><div class="v">${round(r.dT, 1)}<small> °C</small></div></div>
      <div class="stat"><div class="k">Wind</div><div class="v">${windText(h.wind_speed_10m[i], h.wind_direction_10m[i], h.wind_gusts_10m[i])}</div></div>
      <div class="stat"><div class="k">Inversion</div><div class="v" style="text-transform:capitalize">${r.inv.level}<small> ${r.inv.lapse >= 0 ? '+' : ''}${round(U.dt(r.inv.lapse), 1)}° aloft</small></div></div>
      <div class="stat"><div class="k">Rain chance</div><div class="v">${h.precipitation_probability[i] ?? '–'}<small>%</small></div></div>
      <div class="stat"><div class="k">Cloud</div><div class="v">${h.cloud_cover[i]}<small>%</small></div></div>
      <div class="stat"><div class="k">Dew point</div><div class="v">${U.fmtT(h.dew_point_2m[i])}</div></div>
    </div>`;
}

// ---------- NOW: current conditions, hour by hour, 7 days and days 8–14 ----------
// Each forecast section can show a quick list (default) or graphs; the choice is remembered.
const VIEW_KEYS = ['hours', 'week', 'two'];
S.view = { hours: 'list', week: 'list', two: 'list', ...API.store.get('nowView', {}) };

const LIST_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>';
const GRAPH_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-6"/></svg>';
const DROP_ICON = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path d="M12 2.5C9 6.5 5.5 10.6 5.5 14.5a6.5 6.5 0 0 0 13 0c0-3.9-3.5-8-6.5-12z" fill="currentColor"/></svg>';

function viewSeg(key) {
  const b = (v, icon, label) => `<button data-v="${v}" class="${S.view[key] === v ? 'active' : ''}" aria-label="${label}">${icon}<span>${label}</span></button>`;
  return `<div class="seg mini" data-view="${key}">${b('list', LIST_ICON, 'List')}${b('graph', GRAPH_ICON, 'Graph')}</div>`;
}
function setView(key, v) {
  if (!VIEW_KEYS.includes(key)) return;
  S.view[key] = v; API.store.set('nowView', S.view); renderTab();
}
const cardHead = (title, key, sub) => `<div class="card-head"><div><h2>${title}</h2>${sub ? `<p class="sub">${sub}</p>` : ''}</div>${viewSeg(key)}</div>`;

function renderNow() {
  const c = S.fc.current, d = S.fc.daily, h = S.fc.hourly, t = S.todayIdx, n = S.nowIdx;
  const w = A.wx(c.weather_code, c.is_day);
  const dT = A.deltaT(c.temperature_2m, c.relative_humidity_2m);
  const inv = S.rated[n].inv;
  const rain24 = sum(h.precipitation.slice(n, n + 24));
  const rainPast7 = sum(d.precipitation_sum.slice(Math.max(0, t - 7), t));
  const soil = h.soil_temperature_6cm[n];
  const weekIdx = dayRange(t, t + 7), twoIdx = dayRange(t + 7, t + 14);

  $('#tab-now').innerHTML = `
    ${alerts()}
    <div class="grid">
      <div class="card hero-card ${c.is_day ? 'day' : 'night'}">
        <div class="hero">
          <div class="emoji">${wxSvg(w.icon, 76)}</div>
          <div>
            <div class="big">${U.fmtT(c.temperature_2m)}</div>
          </div>
          <div>
            <div class="wx">${esc(w.label)}</div>
            <div class="feels">Feels ${U.fmtT(c.apparent_temperature)} · H ${U.fmtT(d.temperature_2m_max[t])} L ${U.fmtT(d.temperature_2m_min[t])} · Dew ${U.fmtT(c.dew_point_2m)}</div>
            <div class="feels">Sun ${clock(d.sunrise[t])} – ${clock(d.sunset[t])} · ${U.imp ? round((c.pressure_msl ?? c.surface_pressure) * 0.02953, 2) + ' inHg' : round(c.pressure_msl ?? c.surface_pressure) + ' hPa'}</div>
          </div>
        </div>
        <div class="stats">
          <div class="stat"><div class="k">Wind</div><div class="v">${windText(c.wind_speed_10m, c.wind_direction_10m, c.wind_gusts_10m)}</div></div>
          <div class="stat"><div class="k">Humidity</div><div class="v">${c.relative_humidity_2m}<small>%</small></div></div>
          <div class="stat"><div class="k">Delta T · inversion</div><div class="v">${round(dT, 1)}<small> °C · ${inv.level}</small></div></div>
          <div class="stat"><div class="k">Rain 24 h · last 7 d</div><div class="v">${U.fmtP(rain24)}<small> · ${U.fmtP(rainPast7)} ${U.pU}</small></div></div>
          <div class="stat"><div class="k">ET₀ today</div><div class="v">${U.fmtP(d.et0_fao_evapotranspiration[t])}<small> ${U.pU}</small></div></div>
          <div class="stat"><div class="k">Soil temp ${U.imp ? '2″' : '6 cm'}</div><div class="v">${U.fmtT(soil)}</div></div>
        </div>
      </div>
      ${sprayNowCard()}
    </div>

    <div class="card fc-card">
      ${cardHead('Hour by hour', 'hours', S.view.hours === 'list' ? 'Next 48 hours. Coloured bar = spray rating. Tap an hour for details.' : '')}
      ${S.view.hours === 'list' ? hourStrip() : hourlyGraphHtml()}
    </div>

    <div class="card fc-card">
      ${cardHead('7 days', 'week')}
      ${S.view.week === 'list' ? dayList(weekIdx) : dayGraphHtml('wk')}
    </div>

    <div class="card fc-card">
      ${cardHead('Days 8–14', 'two', 'Less certain: use for trends, not exact timing.')}
      ${S.view.two === 'list' ? dayList(twoIdx) : dayGraphHtml('tw')}
    </div>
    <p class="note" style="text-align:center">More charts: <a href="#" data-goto="daily">16-day outlook</a> · <a href="#" data-goto="season">Season</a></p>`;

  if (S.view.hours === 'graph') hourlyGraphDraw();
  if (S.view.week === 'graph') dayGraphDraw('wk', weekIdx);
  if (S.view.two === 'graph') dayGraphDraw('tw', twoIdx);
}

const dayRange = (a, b) => Array.from({ length: Math.max(0, Math.min(b, S.fc.daily.time.length) - a) }, (_, k) => a + k);

// Horizontal strip of the next 48 hours, like a weather app.
function hourStrip() {
  const h = S.fc.hourly, n = S.nowIdx;
  const idx = Array.from({ length: 48 }, (_, k) => n + k).filter(i => i < h.time.length);
  const cells = idx.map((i, k) => {
    const d = parse(h.time[i]), pop = h.precipitation_probability[i] ?? 0, mm = h.precipitation[i] ?? 0;
    const day = k > 0 && d.getHours() === 0 ? `<div class="hs-day" aria-hidden="true"><span>${DOW[d.getDay()]}</span></div>` : '';
    return `${day}<button class="hs" data-hour="${i}" aria-label="${dayLbl(d)} ${hourLbl(d)}">
      <span class="hs-t">${k === 0 ? 'Now' : hourLbl(d)}</span>
      ${wxSvg(A.wx(h.weather_code[i], h.is_day[i]).icon, 30)}
      <span class="hs-temp">${U.fmtT(h.temperature_2m[i])}</span>
      <span class="hs-pop${pop >= 30 ? ' hi' : pop < 10 ? ' lo' : ''}">${DROP_ICON}${pop}%</span>
      <span class="hs-mm">${mm >= 0.1 ? `${U.fmtP(mm)}<small>${U.pU}</small>` : '&nbsp;'}</span>
      <span class="hs-wind">${A.windArrow(h.wind_direction_10m[i], 12)}${U.fmtW(h.wind_speed_10m[i])}</span>
      <span class="hs-spray ${S.rated[i].level}" title="Spray: ${S.rated[i].level}"></span>
    </button>`;
  }).join('');
  return `<div class="hstrip" role="list">${cells}</div>
    <div class="hs-key"><span>${DROP_ICON} chance of rain</span><span>wind ${U.wU}</span>${ratingLegend()}</div>`;
}

// One row per day: name, icon, rain chance and amount, wind, and a low–high temperature bar.
function dayList(idx) {
  const d = S.fc.daily, t = S.todayIdx;
  if (!idx.length) return '<div class="empty">No forecast for these days.</div>';
  const all = dayRange(t, t + 14);
  const lo = Math.min(...all.map(i => d.temperature_2m_min[i]).filter(v => v != null)), hi = Math.max(...all.map(i => d.temperature_2m_max[i]).filter(v => v != null));
  const span = Math.max(1, hi - lo);
  const rows = idx.map(i => {
    const day = parse(d.time[i]), w = A.wx(d.weather_code[i]);
    const pop = d.precipitation_probability_max[i] ?? 0, mm = d.precipitation_sum[i] ?? 0;
    const a = ((d.temperature_2m_min[i] - lo) / span) * 100, b = ((d.temperature_2m_max[i] - lo) / span) * 100;
    return `<button class="drow" data-day="${i}">
      <span class="d-name"><b>${i === t ? 'Today' : DOW[day.getDay()]}</b><small>${dateLbl(day)}</small></span>
      <span class="d-icon">${wxSvg(w.icon, 34)}</span>
      <span class="d-wx">${esc(w.label)}</span>
      <span class="d-pop${pop >= 30 ? ' hi' : pop < 10 ? ' lo' : ''}"><b>${DROP_ICON}${pop}%</b><small>${mm >= 0.1 ? `${U.fmtP(mm)} ${U.pU}` : '–'}</small></span>
      <span class="d-wind"><b>${A.windArrow(d.wind_direction_10m_dominant[i], 12)}${U.fmtW(d.wind_speed_10m_max[i])}</b><small>g${U.fmtW(d.wind_gusts_10m_max[i])} ${U.wU}</small></span>
      <span class="d-lo">${U.fmtT(d.temperature_2m_min[i])}</span>
      <span class="d-bar">${d.temperature_2m_min[i] != null && d.temperature_2m_max[i] != null ? `<i style="left:${a.toFixed(1)}%;width:${Math.max(4, b - a).toFixed(1)}%"></i>` : ''}</span>
      <span class="d-hi">${U.fmtT(d.temperature_2m_max[i])}</span>
    </button>`;
  }).join('');
  return `<div class="dlist">${rows}</div>`;
}

// Graph view of a block of days: highs and lows with icons, then daily rain.
const dayGraphHtml = id => `<h3 class="chart-title">Highs and lows <small>${U.tU}${S.normals ? ' · dashed = 10-year average' : ''}</small></h3><div class="chart-box"><canvas id="${id}T"></canvas></div><h3 class="chart-title">Rain <small>${U.pU} per day · tap a day for details</small></h3><div class="chart-box short"><canvas id="${id}P"></canvas></div>`;
function dayGraphDraw(id, idx) {
  const d = S.fc.daily, nm = S.normals;
  const labels = idx.map(i => (i === S.todayIdx ? 'Today' : dayLbl(parse(d.time[i]))));
  const pick = k => openSheet(daySheet(idx[k]));
  const ds = [{ label: 'Low – high', type: 'bar', data: idx.map(i => [fx(U.t(d.temperature_2m_min[i]), 1), fx(U.t(d.temperature_2m_max[i]), 1)]), color: series(2) }];
  if (nm) {
    ds.push({ label: 'Avg high', data: idx.map(i => fx(U.t(nm[A.mmdd(d.time[i])]?.tmax), 1)), color: series(8), dash: [5, 4], width: 1.5 });
    ds.push({ label: 'Avg low', data: idx.map(i => fx(U.t(nm[A.mmdd(d.time[i])]?.tmin), 1)), color: series(1), dash: [5, 4], width: 1.5 });
  }
  chart(id + 'T', {
    labels, datasets: ds, onPick: pick, legend: !!nm, grace: '8%',
    iconList: idx.map(i => wxImg(A.wx(d.weather_code[i]).icon)),
    tooltipTitle: items => `${labels[items[0].dataIndex]} · ${A.wx(d.weather_code[idx[items[0].dataIndex]]).label}`,
    tooltipFmt: c => (Array.isArray(c.raw) ? `Low ${Math.round(c.raw[0])}° / High ${Math.round(c.raw[1])}°` : `${c.dataset.label}: ${Math.round(c.raw)}°`),
  });
  chart(id + 'P', {
    labels, beginAtZero: true, onPick: pick, legend: false,
    datasets: [{ label: 'Rain', type: 'bar', data: idx.map(i => fx(U.p(d.precipitation_sum[i]), U.pDec)), color: series(1) }],
    tooltipFmt: c => [`Rain: ${c.raw} ${U.pU}`, `Chance: ${d.precipitation_probability_max[idx[c.dataIndex]] ?? '–'}%`],
  });
}

// Graph view of the hours (was the Hourly tab): 48 h, 7 days or 15 days.
function hourlySpan() {
  const h = S.fc.hourly, n = S.nowIdx;
  const span = { 48: 48, 168: 168, 360: Math.min(360, h.time.length - n - 1) }[S.hourlyRange] || 48;
  return Array.from({ length: span + 1 }, (_, k) => n + k).filter(i => i < h.time.length);
}
function hourlyGraphHtml() {
  const h = S.fc.hourly, idx = hourlySpan();
  const btn = (v, l) => `<button data-range="${v}" class="${S.hourlyRange === v ? 'active' : ''}">${l}</button>`;
  return `<div class="seg" id="rangeSeg">${btn('48', '48 h')}${btn('168', '7 days')}${btn('360', '15 days')}</div>
    <h3 class="chart-title">Temperature and dew point <small>${U.tU}${idx.length <= 49 ? ' · strip = spray rating' : ''}</small></h3>
    <div class="chart-box"><canvas id="hT"></canvas></div>
    <h3 class="chart-title">Wind and gusts <small>${U.wU} at 10 m${idx.length <= 49 ? '; arrows point downwind' : ''}</small></h3>
    <div class="chart-box short"><canvas id="hW"></canvas></div>
    <h3 class="chart-title">Rain <small>${U.pU} per hour · total ${U.fmtP(sum(idx.map(i => h.precipitation[i])))} ${U.pU}</small></h3>
    <div class="chart-box short"><canvas id="hP"></canvas></div>
    <h3 class="chart-title">Humidity and cloud <small>%</small></h3>
    <div class="chart-box short"><canvas id="hRh"></canvas></div>`;
}
function hourlyGraphDraw() {
  const h = S.fc.hourly, idx = hourlySpan(), short = idx.length <= 49;
  const labels = idx.map(i => { const d = parse(h.time[i]); return `${DOW[d.getDay()]} ${hourLbl(d)}`; });
  const common = { labels, now: 0, tickEvery: short ? 6 : 24, tickFmt: short ? (l => l.split(' ')[1]) : (l => l.split(' ')[0]), onPick: k => openSheet(hourSheet(idx[k])) };
  const seg = $('#rangeSeg');
  if (seg) seg.onclick = e => { const b = e.target.closest('button'); if (!b) return; S.hourlyRange = b.dataset.range; API.store.set('hourlyRange', S.hourlyRange); renderTab(); };
  chart('hT', {
    ...common, grace: '8%',
    iconList: short ? idx.map(i => wxImg(A.wx(h.weather_code[i], h.is_day[i]).icon)) : null, iconEvery: 4,
    ribbonColors: short ? idx.map(i => levelColor(S.rated[i].level)) : null,
    datasets: [
      { label: 'Temperature', data: idx.map(i => fx(U.t(h.temperature_2m[i]), 1)), color: series(2) },
      { label: 'Dew point', data: idx.map(i => fx(U.t(h.dew_point_2m[i]), 1)), color: series(1) },
    ],
    tooltipFmt: c => `${c.dataset.label}: ${c.raw}${U.tU}`,
  });
  chart('hW', { ...common, dirs: short ? idx.map(i => h.wind_direction_10m[i]) : null, beginAtZero: true, datasets: [
    { label: 'Wind', data: idx.map(i => fx(U.w(h.wind_speed_10m[i]), 1)), color: series(1) },
    { label: 'Gusts', data: idx.map(i => fx(U.w(h.wind_gusts_10m[i]), 1)), color: series(2), dash: [4, 3] },
  ], tooltipFmt: c => `${c.dataset.label}: ${c.raw} ${U.wU}${c.datasetIndex === 0 ? ' ' + A.compass(h.wind_direction_10m[idx[c.dataIndex]]) : ''}` });
  chart('hP', { ...common, beginAtZero: true, datasets: [
    { label: 'Rain', type: 'bar', data: idx.map(i => fx(U.p(h.precipitation[i]), U.pDec + 1)), color: series(1) },
  ], tooltipFmt: c => [`Rain: ${c.raw} ${U.pU}`, `Chance: ${h.precipitation_probability[idx[c.dataIndex]] ?? '–'}%`] });
  chart('hRh', { ...common, yMin: 0, yMax: 100, datasets: [
    { label: 'Humidity', data: idx.map(i => h.relative_humidity_2m[i]), color: series(3) },
    { label: 'Cloud cover', data: idx.map(i => h.cloud_cover[i]), color: css('--muted'), fill: 'origin', fillColor: 'rgba(137,135,129,0.15)' },
  ], tooltipFmt: c => `${c.dataset.label}: ${c.raw}%` });
}

// Soil-moisture layer labels in the chosen units.
const SM_LABELS = () => (U.imp ? ['0–0.4″', '0.4–1.2″', '1.2–3.5″', '3.5–11″', '11–32″'] : ['0–1 cm', '1–3 cm', '3–9 cm', '9–27 cm', '27–81 cm']);
const levelColor = l => css({ good: '--good', marginal: '--warn', poor: '--bad' }[l]);
function ratingLegend() {
  return `<div class="legend"><span><span class="sw" style="background:var(--good)"></span>Good to spray</span>
    <span><span class="sw" style="background:var(--warn)"></span>Marginal</span>
    <span><span class="sw" style="background:var(--bad)"></span>Poor</span></div>`;
}

// ---------- SPRAY ----------
function renderSpray() {
  const h = S.fc.hourly, n = S.nowIdx, s = S.settings;
  const todayKey = h.time[n].slice(0, 10);
  const base0 = h.time.indexOf(todayKey + 'T00:00');

  let rows = '';
  for (let day = 0; day < 7; day++) {
    const b = base0 + day * 24;
    if (b + 23 >= h.time.length) break;
    let cells = '';
    for (let hr = 0; hr < 24; hr++) {
      const i = b + hr;
      if (i < n) { cells += `<td class="past"></td>`; continue; }
      const r = S.rated[i];
      cells += `<td class="${r.level}${i === n ? ' now' : ''}" data-hour="${i}" title="${esc(r.reasons.map(x => x.msg).join('; ') || 'Good')}">${U.fmtW(r.wind)}</td>`;
    }
    rows += `<tr><th class="day">${day === 0 ? 'Today' : dayLbl(parse(h.time[b]))}</th>${cells}</tr>`;
  }
  const hdr = Array.from({ length: 24 }, (_, k) => `<th>${k % 3 ? '' : hourLbl(new Date(2000, 0, 1, k))}</th>`).join('');

  // Hours per day by rating (from now on), 7 days.
  const dayStats = [];
  for (let day = 0; day < 7; day++) {
    const b = base0 + day * 24; if (b + 23 >= h.time.length) break;
    const c = { good: 0, marginal: 0, poor: 0 };
    for (let i = Math.max(b, n); i < b + 24; i++) c[S.rated[i].level]++;
    dayStats.push({ key: h.time[b].slice(0, 10), label: day === 0 ? 'Today' : dayLbl(parse(h.time[b])), ...c });
  }

  $('#tab-spray').innerHTML = `
    <div class="grid">${sprayNowCard()}
      <div class="card"><h2>Spray hours per day</h2><p class="sub">Hours rated good, marginal or poor. Tap a day for details.</p><div class="chart-box short"><canvas id="cDays"></canvas></div></div>
    </div>
    <div class="card" style="margin-top:12px">
      <h2>7-day spray planner</h2>
      <p class="sub">Each cell is one hour; the number is wind speed (${U.wU}). Tap an hour for the full breakdown.</p>
      <div class="spray-grid-wrap"><table class="spray-grid"><thead><tr><th></th>${hdr}</tr></thead><tbody>${rows}</tbody></table></div>
      ${ratingLegend()}
      <p class="note">Limits: wind ${U.fmtW(s.windMin)}–${U.fmtW(s.windMax)} ${U.wU}, gusts &lt; ${U.fmtW(s.gustMax)} ${U.wU}, Delta T ${s.dtLow}–${s.dtHigh} °C, temp ${Math.round(U.t(s.tempLow))}–${Math.round(U.t(s.tempHigh))} ${U.tU}, no rain within ${s.rainfastHrs} h, no inversion. Change these in Settings to match your product label.</p>
    </div>
    <div class="grid" style="margin-top:12px">
      <div class="card"><h2>Delta T, next 48 h</h2><p class="sub">°C. Green band = ideal ${s.dtLow}–${s.dtHigh}; yellow = caution up to ${s.dtMax}.</p><div class="chart-box"><canvas id="cDt"></canvas></div></div>
      <div class="card"><h2>Wind and gusts, next 48 h</h2><p class="sub">${U.wU}; arrows show the direction the wind blows toward. Green band = your wind limits.</p><div class="chart-box"><canvas id="cSw"></canvas></div></div>
      <div class="card"><h2>Inversion check, next 48 h</h2><p class="sub">Temperature at 80 m minus 2 m (${U.tU}). Above zero (shaded) = warmer air aloft, an inversion that traps drift.</p><div class="chart-box"><canvas id="cInv"></canvas></div></div>
    </div>`;

  const idx = Array.from({ length: 49 }, (_, k) => n + k).filter(i => i < h.time.length);
  const labels = idx.map(i => { const d = parse(h.time[i]); return `${DOW[d.getDay()]} ${hourLbl(d)}`; });
  const tickFmt = l => l.split(' ')[1];
  chart('cDays', {
    labels: dayStats.map(d => d.label), stacked: true, yMin: 0, yMax: 24, legend: false,
    onPick: k => openSheet(daySheet(S.fc.daily.time.indexOf(dayStats[k].key))),
    datasets: [
      { label: 'Good', type: 'bar', data: dayStats.map(d => d.good), color: css('--good'), stack: 's' },
      { label: 'Marginal', type: 'bar', data: dayStats.map(d => d.marginal), color: css('--warn'), stack: 's' },
      { label: 'Poor', type: 'bar', data: dayStats.map(d => d.poor), color: css('--bad'), stack: 's' },
    ],
    tooltipFmt: c => `${c.dataset.label}: ${c.raw} h`,
  });
  chart('cDt', {
    labels, now: 0, tickEvery: 6, tickFmt,
    datasets: [{ label: 'Delta T (°C)', data: idx.map(i => +S.rated[i].dT.toFixed(1)), color: series(1) }],
    bandList: [{ from: s.dtLow, to: s.dtHigh, color: css('--band'), label: 'ideal' }, { from: s.dtHigh, to: s.dtMax, color: 'rgba(250,178,25,0.12)' }],
    beginAtZero: true,
  });
  const wMin = U.w(s.windMin), wMax = U.w(s.windMax);
  chart('cSw', {
    labels, now: 0, tickEvery: 6, tickFmt, dirs: idx.map(i => h.wind_direction_10m[i]),
    datasets: [
      { label: 'Wind', data: idx.map(i => fx(U.w(h.wind_speed_10m[i]), 1)), color: series(1) },
      { label: 'Gusts', data: idx.map(i => fx(U.w(h.wind_gusts_10m[i]), 1)), color: series(2), dash: [4, 3] },
    ],
    bandList: [{ from: wMin, to: wMax, color: css('--band') }],
    beginAtZero: true,
    tooltipFmt: ctx => `${ctx.dataset.label}: ${ctx.raw} ${U.wU}${ctx.datasetIndex === 0 ? ' ' + A.compass(h.wind_direction_10m[idx[ctx.dataIndex]]) : ''}`,
  });
  chart('cInv', {
    labels, now: 0, tickEvery: 6, tickFmt,
    datasets: [{ label: 'Aloft minus surface', data: idx.map(i => fx(U.dt(h.temperature_80m[i] - h.temperature_2m[i]), 1)), color: series(7) }],
    bandList: [{ from: 0, to: 100, color: 'rgba(208,59,59,0.10)', label: 'inversion' }],
  });
}

// ---------- 16-DAY ----------
function renderDaily() {
  const d = S.fc.daily, t = S.todayIdx, h = S.fc.hourly;
  const idx = Array.from({ length: d.time.length - t }, (_, k) => t + k);
  const lo = Math.min(...idx.map(i => d.temperature_2m_min[i]).filter(v => v != null)), hi = Math.max(...idx.map(i => d.temperature_2m_max[i]).filter(v => v != null));
  const nm = S.normals;

  const labels = idx.map(i => dayLbl(parse(d.time[i])));
  const totalRain = sum(idx.map(i => d.precipitation_sum[i]));
  const totalEt = sum(idx.map(i => d.et0_fao_evapotranspiration[i]));
  const normRain = nm ? sum(idx.map(i => nm[A.mmdd(d.time[i])]?.p)) : null;

  $('#tab-daily').innerHTML = `
    <div class="kpis">
      <div class="kpi"><div class="k">Rain, next 16 days</div><div class="v">${U.fmtP(totalRain)} <small>${U.pU}</small></div><div class="d">${normRain != null ? `10-yr avg ${U.fmtP(normRain)} ${U.pU}` : ''}</div></div>
      <div class="kpi"><div class="k">Crop water use (ET₀)</div><div class="v">${U.fmtP(totalEt)} <small>${U.pU}</small></div><div class="d">Net ${totalRain - totalEt >= 0 ? '+' : ''}${U.fmtP(totalRain - totalEt)} ${U.pU}</div></div>
      <div class="kpi"><div class="k">Warmest day</div><div class="v">${U.fmtT(hi)}</div></div>
      <div class="kpi"><div class="k">Coldest night</div><div class="v">${U.fmtT(lo)}</div></div>
    </div>
    <div class="card"><h2>Highs and lows</h2><p class="sub">${U.tU}; bars span low to high${nm ? ', dashed lines = 10-year average' : ''}. Tap a day for its hours.</p><div class="chart-box tall"><canvas id="dT"></canvas></div></div>
    <div class="grid" style="margin-top:12px">
      <div class="card"><h2>Daily rain</h2><p class="sub">${U.pU} per day${nm ? '; dashed = 10-year average' : ''}</p><div class="chart-box"><canvas id="dP"></canvas></div></div>
      <div class="card"><h2>Water balance</h2><p class="sub">Running total of rain vs. reference crop water use (ET₀), ${U.pU}</p><div class="chart-box"><canvas id="dWb"></canvas></div></div>
      <div class="card"><h2>Peak wind and gusts</h2><p class="sub">${U.wU}</p><div class="chart-box"><canvas id="dW"></canvas></div></div>
    </div>
    <p class="note">Days 8–16 are less certain; use them for planning trends, not exact timing.</p>`;

  const tmin = idx.map(i => fx(U.t(d.temperature_2m_min[i]), 1)), tmax = idx.map(i => fx(U.t(d.temperature_2m_max[i]), 1));
  const ds = [{ label: 'Low – high', type: 'bar', data: idx.map((_, k) => [tmin[k], tmax[k]]), color: series(2) }];
  if (nm) {
    ds.push({ label: 'Avg high', data: idx.map(i => fx(U.t(nm[A.mmdd(d.time[i])]?.tmax), 1)), color: series(8), dash: [5, 4], width: 1.5 });
    ds.push({ label: 'Avg low', data: idx.map(i => fx(U.t(nm[A.mmdd(d.time[i])]?.tmin), 1)), color: series(1), dash: [5, 4], width: 1.5 });
  }
  const pick = k => openSheet(daySheet(idx[k]));
  chart('dT', {
    labels, datasets: ds, onPick: pick, legend: !!nm,
    iconList: idx.map(i => wxImg(A.wx(d.weather_code[i]).icon)),
    tooltipTitle: items => { const i = idx[items[0].dataIndex]; return `${labels[items[0].dataIndex]} · ${A.wx(d.weather_code[i]).label}`; },
    tooltipFmt: c => {
      if (!Array.isArray(c.raw)) return `${c.dataset.label}: ${Math.round(c.raw)}°`;
      const i = idx[c.dataIndex];
      return [`Low ${Math.round(c.raw[0])}° / High ${Math.round(c.raw[1])}°`, `Rain ${d.precipitation_probability_max[i] ?? '–'}% · ${U.fmtP(d.precipitation_sum[i])} ${U.pU}`, `Wind ${U.fmtW(d.wind_speed_10m_max[i])} g${U.fmtW(d.wind_gusts_10m_max[i])} ${U.wU} ${A.compass(d.wind_direction_10m_dominant[i])}`];
    },
  });

  const pds = [{ label: 'Rain', type: 'bar', data: idx.map(i => fx(U.p(d.precipitation_sum[i]), U.pDec)), color: series(1) }];
  if (nm) pds.push({ label: '10-yr avg', data: idx.map(i => fx(U.p(nm[A.mmdd(d.time[i])]?.p), U.pDec + 1)), color: css('--muted'), dash: [5, 4], width: 1.5 });
  chart('dP', { labels, datasets: pds, beginAtZero: true, onPick: pick, tooltipFmt: c => `${c.dataset.label}: ${c.raw} ${U.pU}` });

  let cr = 0, ce = 0;
  chart('dWb', { labels, beginAtZero: true, onPick: pick, datasets: [
    { label: 'Rain (cumulative)', data: idx.map(i => +(cr += U.p(d.precipitation_sum[i])).toFixed(2)), color: series(1) },
    { label: 'ET₀ (cumulative)', data: idx.map(i => +(ce += U.p(d.et0_fao_evapotranspiration[i])).toFixed(2)), color: series(2) },
  ], tooltipFmt: c => `${c.dataset.label}: ${c.raw} ${U.pU}` });

  chart('dW', { labels, beginAtZero: true, onPick: pick, datasets: [
    { label: 'Max wind', type: 'bar', data: idx.map(i => fx(U.w(d.wind_speed_10m_max[i]), 0)), color: series(1) },
    { label: 'Max gust', data: idx.map(i => fx(U.w(d.wind_gusts_10m_max[i]), 0)), color: series(2), points: true, width: 0 },
  ], tooltipFmt: c => `${c.dataset.label}: ${c.raw} ${U.wU}` });
}

function daySheet(i) {
  const d = S.fc.daily, h = S.fc.hourly, key = d.time[i];
  const hrs = h.time.map((x, k) => (x.startsWith(key) ? k : -1)).filter(k => k >= 0);
  const good = hrs.filter(k => S.rated[k].level === 'good' && k >= S.nowIdx).length;
  const w = A.wx(d.weather_code[i]);
  return `<h3 class="sheet-title">${wxSvg(w.icon, 30)}<span>${dayLbl(parse(key))} · ${esc(w.label)}</span></h3>
    <div class="stats">
      <div class="stat"><div class="k">High / low</div><div class="v">${U.fmtT(d.temperature_2m_max[i])} / ${U.fmtT(d.temperature_2m_min[i])}</div></div>
      <div class="stat"><div class="k">Rain</div><div class="v">${U.fmtP(d.precipitation_sum[i])}<small> ${U.pU} · ${d.precipitation_probability_max[i] ?? '–'}%</small></div></div>
      <div class="stat"><div class="k">Wind max</div><div class="v">${U.fmtW(d.wind_speed_10m_max[i])}<small> g${U.fmtW(d.wind_gusts_10m_max[i])} ${U.wU} ${A.compass(d.wind_direction_10m_dominant[i])}</small></div></div>
      <div class="stat"><div class="k">ET₀</div><div class="v">${U.fmtP(d.et0_fao_evapotranspiration[i])}<small> ${U.pU}</small></div></div>
      <div class="stat"><div class="k">Good spray hours</div><div class="v">${good}</div></div>
      <div class="stat"><div class="k">Sun</div><div class="v"><small>${clock(d.sunrise[i])} – ${clock(d.sunset[i])}</small></div></div>
    </div>
    <div class="table-wrap" style="margin-top:10px"><table class="data"><thead><tr><th>Hour</th><th>Temp</th><th>Wind</th><th>Rain %</th><th>ΔT</th><th>Spray</th></tr></thead><tbody>
    ${hrs.filter(k => k % 2 === 0).map(k => `<tr><td>${hourLbl(parse(h.time[k]))}</td><td>${U.fmtT(h.temperature_2m[k])}</td><td>${U.fmtW(h.wind_speed_10m[k])} ${A.compass(h.wind_direction_10m[k])}</td><td>${h.precipitation_probability[k] ?? '–'}%</td><td>${round(S.rated[k].dT, 1)}</td><td>${pill(S.rated[k].level)}</td></tr>`).join('')}
    </tbody></table></div>`;
}

// ---------- SEASON ----------
function renderSeason() {
  const el = $('#tab-season');
  if (!S.season) { el.innerHTML = '<div class="empty">Loading the 6-month outlook…</div>'; return; }
  const s = S.season.daily, nm = S.normals;
  const tmaxKeys = Object.keys(s).filter(k => k.startsWith('temperature_2m_max'));
  const members = tmaxKeys.map(k => k.replace('temperature_2m_max', ''));
  const days = s.time.length;

  // per-day, per-member mean temp and precip
  const tm = members.map(m => s.time.map((_, i) => {
    const a = s['temperature_2m_max' + m]?.[i], b = s['temperature_2m_min' + m]?.[i];
    return a == null || b == null ? null : (a + b) / 2;
  }));
  const pr = members.map(m => s.time.map((_, i) => s['precipitation_sum' + m]?.[i] ?? null));

  // weekly temperature fan
  const weeks = [];
  for (let w = 0; w * 7 < days; w++) {
    const ii = Array.from({ length: 7 }, (_, k) => w * 7 + k).filter(i => i < days);
    if (ii.length < 5) break;
    const memMeans = tm.map(row => { const v = ii.map(i => row[i]).filter(x => x != null); return v.length ? sum(v) / v.length : null; });
    const normal = nm ? sum(ii.map(i => { const n = nm[A.mmdd(s.time[i])]; return n ? (n.tmax + n.tmin) / 2 : 0; })) / ii.length : null;
    weeks.push({ label: dateLbl(parse(s.time[ii[0]])), p10: A.pct(memMeans, 0.1), p50: A.pct(memMeans, 0.5), p90: A.pct(memMeans, 0.9), normal });
  }

  // monthly summary
  const months = {};
  s.time.forEach((t, i) => { (months[t.slice(0, 7)] ||= []).push(i); });
  const mrows = Object.entries(months).filter(([, ii]) => ii.length >= 10).map(([m, ii]) => {
    const memT = tm.map(row => { const v = ii.map(i => row[i]).filter(x => x != null); return v.length ? sum(v) / v.length : null; });
    const memP = pr.map(row => sum(ii.map(i => row[i])));
    const nT = nm ? sum(ii.map(i => { const n = nm[A.mmdd(s.time[i])]; return n ? (n.tmax + n.tmin) / 2 : 0; })) / ii.length : null;
    const nP = nm ? sum(ii.map(i => nm[A.mmdd(s.time[i])]?.p)) : null;
    const t50 = A.pct(memT, 0.5), p50 = A.pct(memP, 0.5);
    const warmer = nT != null ? memT.filter(v => v > nT).length / memT.filter(v => v != null).length : null;
    const wetter = nP != null ? memP.filter(v => v > nP).length / memP.length : null;
    return { m, label: `${MON[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}${ii.length < 28 ? '*' : ''}`, t50, nT, p50, nP, warmer, wetter };
  });

  const warmCol = series(8), coolCol = series(1), wetCol = series(3), dryCol = series(2);
  el.innerHTML = `
    <div class="alert">Seasonal outlooks show <b>tendencies</b> (warmer/cooler, wetter/drier than normal), not daily weather. Source: ECMWF seasonal ensemble (${members.length} runs). ${nm ? '“Normal” = this location’s last 10 years.' : 'Loading 10-year normals…'}</div>
    <div class="grid">
      <div class="card"><h2>Weekly average temperature</h2><p class="sub">${U.tU}. Line = middle of ${members.length} runs; shaded = 80% of runs${nm ? '; dashed = normal' : ''}.</p><div class="chart-box tall"><canvas id="sT"></canvas></div></div>
      ${nm ? `<div class="card"><h2>Monthly temperature vs normal</h2><p class="sub">Difference from 10-year normal, ${U.tU}</p><div class="chart-box"><canvas id="sTa"></canvas></div></div>
      <div class="card"><h2>Monthly rain vs normal</h2><p class="sub">% of 10-year normal (100 = normal)</p><div class="chart-box"><canvas id="sPa"></canvas></div></div>` : ''}
    </div>
    <details class="tbl card" style="margin-top:12px"><summary>Month-by-month table</summary><div class="table-wrap"><table class="data">
      <thead><tr><th>Month</th><th>Avg temp</th><th>Normal</th><th>Odds warmer</th><th>Rain</th><th>Normal</th><th>Odds wetter</th></tr></thead>
      <tbody>${mrows.map(r => `<tr><td>${r.label}</td><td>${U.fmtT(r.t50)}</td><td>${r.nT != null ? U.fmtT(r.nT) : '–'}</td><td>${r.warmer != null ? Math.round(r.warmer * 100) + '%' : '–'}</td>
        <td>${U.fmtP(r.p50)} ${U.pU}</td><td>${r.nP != null ? U.fmtP(r.nP) + ' ' + U.pU : '–'}</td><td>${r.wetter != null ? Math.round(r.wetter * 100) + '%' : '–'}</td></tr>`).join('')}</tbody>
    </table></div><p class="note">* partial month. “Odds warmer/wetter” = share of model runs above normal; around 50% means no clear signal.</p></details>`;

  const ds = [
    { label: '_p10', data: weeks.map(w => fx(U.t(w.p10), 1)), color: 'transparent', width: 0 },
    { label: '80% range', data: weeks.map(w => fx(U.t(w.p90), 1)), color: 'transparent', width: 0, fill: '-1', fillColor: 'rgba(235,104,52,0.18)' },
    { label: 'Most likely', data: weeks.map(w => fx(U.t(w.p50), 1)), color: series(2) },
  ];
  if (nm) ds.push({ label: 'Normal', data: weeks.map(w => fx(U.t(w.normal), 1)), color: css('--muted'), dash: [5, 4], width: 1.5 });
  chart('sT', { labels: weeks.map(w => w.label), datasets: ds, tickEvery: 4, tooltipFmt: c => `${c.dataset.label}: ${c.raw}${U.tU}` });

  if (nm) {
    const ta = mrows.map(r => fx(U.dt(r.t50 - r.nT), 1));
    chart('sTa', { labels: mrows.map(r => r.label), legend: false, datasets: [
      { label: 'vs normal', type: 'bar', data: ta, color: ta.map(v => (v >= 0 ? warmCol : coolCol)) },
    ], tooltipFmt: c => [`${c.raw >= 0 ? '+' : ''}${c.raw}${U.tU} vs normal`, `${Math.round(mrows[c.dataIndex].warmer * 100)}% of runs warmer`] });
    const pa = mrows.map(r => (r.nP ? Math.round((r.p50 / r.nP) * 100) : null));
    chart('sPa', { labels: mrows.map(r => r.label), legend: false, beginAtZero: true, bandList: [{ from: 99, to: 101, color: css('--axis') }], datasets: [
      { label: '% of normal', type: 'bar', data: pa, color: pa.map(v => (v >= 100 ? wetCol : dryCol)) },
    ], tooltipFmt: c => [`${c.raw}% of normal rain`, `${Math.round(mrows[c.dataIndex].wetter * 100)}% of runs wetter`] });
  }
}

// ---------- AGRONOMY ----------
function renderAgro() {
  const d = S.fc.daily, h = S.fc.hourly, n = S.nowIdx, t = S.todayIdx, st = S.settings, nm = S.normals;
  const start = plantDate();
  const crop = A.CROPS[st.crop] || A.CROPS.corn;

  // Merge observed (archive) + forecast daily temps, keyed by date.
  const byDate = new Map();
  const arch = S.seasonArch?.daily;
  if (arch) arch.time.forEach((x, i) => byDate.set(x, { tmax: arch.temperature_2m_max[i], tmin: arch.temperature_2m_min[i], p: arch.precipitation_sum[i], obs: true }));
  d.time.forEach((x, i) => { if (!byDate.has(x) || byDate.get(x).tmax == null) byDate.set(x, { tmax: d.temperature_2m_max[i], tmin: d.temperature_2m_min[i], p: d.precipitation_sum[i], obs: i < t }); });
  const dates = [...byDate.keys()].filter(x => x >= start).sort();
  const today = d.time[t];
  let acc = 0, accN = 0;
  const gf = U.imp ? 9 / 5 : 1; // GDD are computed in °C; show °F-based GDD for US units
  const gRows = dates.map(x => {
    const v = byDate.get(x), g = (A.gddDay(v.tmax, v.tmin, st.gddBase, st.gddCap) ?? 0) * gf;
    acc += g;
    const n0 = nm?.[A.mmdd(x)]; accN += n0 ? A.gddDay(n0.tmax, n0.tmin, st.gddBase, st.gddCap) * gf : 0;
    return { x, g, acc, accN, fut: x > today };
  });
  const gToday = gRows.filter(r => !r.fut).at(-1);
  const g7 = gRows.filter(r => r.fut).slice(0, 7);
  const gEnd = gRows.at(-1);
  const seasonRain = sum(dates.filter(x => x <= today).map(x => byDate.get(x).p));
  const gapNote = !arch && start < d.time[0] ? '<p class="note">Loading observed history since planting…</p>' : '';

  // Risk calendar: one row per risk, one column per forecast day.
  const days16 = Array.from({ length: d.time.length - t }, (_, k) => t + k);
  const wetHrs = days16.map(i => h.time.reduce((a, x, k) => a + (x.startsWith(d.time[i]) && (h.relative_humidity_2m[k] >= 90 || h.precipitation[k] >= 0.1) ? 1 : 0), 0));
  const lvl = (v, warn, bad, below = false) => (v == null ? 'none' : below ? (v <= bad ? 'poor' : v <= warn ? 'marginal' : 'none') : (v >= bad ? 'poor' : v >= warn ? 'marginal' : 'none'));
  const riskRows = [
    ['Frost', i => d.temperature_2m_min[i], v => lvl(v, 0, -2.2, true), v => Math.round(U.t(v))],
    ['Heat', i => d.temperature_2m_max[i], v => lvl(v, 32, 35), v => Math.round(U.t(v))],
    ['Heavy rain', i => d.precipitation_sum[i], v => lvl(v, 12.7, 25), v => (v < 0.25 ? '' : U.fmtP(v).replace(/^0\./, '.'))],
    ['High wind', i => d.wind_gusts_10m_max[i], v => lvl(v, 48, 64), v => Math.round(U.w(v))],
    ['Leaf wetness', (i, k) => wetHrs[k], v => lvl(v, 10, 16), v => v || ''],
  ];
  const riskHdr = days16.map(i => { const dd = parse(d.time[i]); return `<th>${i === t ? 'Tdy' : DOW[dd.getDay()].slice(0, 2)}<br>${dd.getDate()}</th>`; }).join('');
  const riskBody = riskRows.map(([name, get, rate, fmt]) => `<tr><th class="day">${name}</th>${days16.map((i, k) => {
    const v = get(i, k); return `<td class="${rate(v)}" data-day="${i}">${v == null ? '' : fmt(v)}</td>`;
  }).join('')}</tr>`).join('');

  // soil series: hourly where available (past 7 days + model horizon)
  const soilIdx = h.time.map((_, i) => i).filter(i => h.soil_temperature_6cm[i] != null && i % 3 === 0);
  const soilNow = h.soil_temperature_6cm[n];
  const smNow = ['0_to_1', '1_to_3', '3_to_9', '9_to_27', '27_to_81'].map(k => h[`soil_moisture_${k}cm`][n]);

  const wbIdx = Array.from({ length: Math.min(d.time.length, t + 16) }, (_, k) => k);
  const rain7 = sum(d.precipitation_sum.slice(Math.max(0, t - 7), t)), et7 = sum(d.et0_fao_evapotranspiration.slice(Math.max(0, t - 7), t));

  $('#tab-agro').innerHTML = `
    <div class="card" style="margin-bottom:12px">
      <h2>Crop weather risk, next 16 days</h2>
      <p class="sub">Numbers: low/high ${U.tU}, rain ${U.pU}, gust ${U.wU}, wet hours. Tap a day for details.</p>
      <div class="spray-grid-wrap"><table class="spray-grid risk-grid"><thead><tr><th></th>${riskHdr}</tr></thead><tbody>${riskBody}</tbody></table></div>
      <div class="legend"><span><span class="sw" style="background:var(--warn)"></span>Watch</span><span><span class="sw" style="background:var(--bad)"></span>High risk</span>
        <span>Frost ≤ ${U.imp ? '32°F' : '0°C'} (≤ ${U.imp ? '28°F' : '-2°C'} high) · Heat ≥ ${U.imp ? '90°F' : '32°C'} · Rain ≥ ${U.imp ? '0.5 in' : '13 mm'} · Gust ≥ ${U.imp ? '30 mph' : '48 km/h'} · Wet ≥ 10 h</span></div>
    </div>
    <div class="card">
      <h2>Growing degree days — ${esc(crop.name)}</h2>
      <p class="sub">Since ${dateLbl(parse(start))} (base ${U.fmtT(st.gddBase)}, cap ${U.fmtT(st.gddCap)}; GDD in ${U.tU}). Set crop and planting date in Settings.</p>
      <div class="kpis">
        <div class="kpi"><div class="k">GDD to date</div><div class="v">${gToday ? Math.round(gToday.acc) : '–'}</div><div class="d">${nm && gToday ? `${gToday.acc - gToday.accN >= 0 ? '+' : ''}${Math.round(gToday.acc - gToday.accN)} vs 10-yr avg` : ''}</div></div>
        <div class="kpi"><div class="k">Next 7 days</div><div class="v">+${Math.round(sum(g7.map(r => r.g)))}</div></div>
        <div class="kpi"><div class="k">Projected (${gEnd ? dateLbl(parse(gEnd.x)) : ''})</div><div class="v">${gEnd ? Math.round(gEnd.acc) : '–'}</div></div>
        <div class="kpi"><div class="k">Rain since ${dateLbl(parse(start))}</div><div class="v">${U.fmtP(seasonRain)} <small>${U.pU}</small></div></div>
      </div>
      <div class="chart-box tall"><canvas id="aG"></canvas></div>${gapNote}
    </div>
    <div class="grid" style="margin-top:12px">
      <div class="card"><h2>Soil temperature</h2><p class="sub">${U.tU} by depth · ${U.imp ? "2″" : "6 cm"} now ${U.fmtT(soilNow)}. Dashed line = ${U.imp ? "50°F" : "10°C"} planting guide.</p><div class="chart-box"><canvas id="aS"></canvas></div></div>
      <div class="card"><h2>Soil moisture</h2><p class="sub">Volumetric water content (%) by depth — model estimate</p><div class="chart-box"><canvas id="aM"></canvas></div>
        <div class="legend">${SM_LABELS().map((l, k) => `<span>${l}: <b>${smNow[k] != null ? Math.round(smNow[k] * 100) + '%' : '–'}</b></span>`).join('')}</div></div>
      <div class="card"><h2>Rain vs crop water use (ET₀)</h2><p class="sub">${U.pU} per day · past 7 days: rain ${U.fmtP(rain7)}, ET₀ ${U.fmtP(et7)}</p><div class="chart-box"><canvas id="aE"></canvas></div></div>
    </div>`;

  const step = Math.max(1, Math.ceil(gRows.length / 120));
  const gr = gRows.filter((_, k) => k % step === 0 || k === gRows.length - 1);
  const gds = [
    { label: 'Observed', data: gr.map(r => (r.fut ? null : Math.round(r.acc))), color: series(6) },
    { label: 'Forecast', data: gr.map((r, k) => (r.fut || (gr[k + 1] && gr[k + 1].fut) ? Math.round(r.acc) : null)), color: series(6), dash: [5, 4] },
  ];
  if (nm) gds.push({ label: '10-yr avg', data: gr.map(r => Math.round(r.accN)), color: css('--muted'), dash: [2, 3], width: 1.5 });
  chart('aG', { labels: gr.map(r => dateLbl(parse(r.x))), datasets: gds, beginAtZero: true, tooltipFmt: c => `${c.dataset.label}: ${c.raw} GDD` });

  const soilLbl = soilIdx.map(i => { const dd = parse(h.time[i]); return `${DOW[dd.getDay()]} ${hourLbl(dd)}`; });
  const nowPos = soilIdx.findIndex(i => i >= n);
  const fifty = U.imp ? 50 : 10;
  chart('aS', { labels: soilLbl, now: nowPos, tickEvery: 16, tickFmt: l => l.split(' ')[0], bandList: [{ from: fifty - 0.3, to: fifty + 0.3, color: css('--axis') }], datasets: [
    { label: 'Surface', data: soilIdx.map(i => fx(U.t(h.soil_temperature_0cm[i]), 1)), color: series(2) },
    { label: U.imp ? '2″' : '6 cm', data: soilIdx.map(i => fx(U.t(h.soil_temperature_6cm[i]), 1)), color: series(1) },
    { label: U.imp ? '7″' : '18 cm', data: soilIdx.map(i => fx(U.t(h.soil_temperature_18cm[i]), 1)), color: series(3) },
    { label: U.imp ? '21″' : '54 cm', data: soilIdx.map(i => fx(U.t(h.soil_temperature_54cm[i]), 1)), color: series(7) },
  ], tooltipFmt: c => `${c.dataset.label}: ${c.raw}${U.tU}` });

  chart('aM', { labels: soilLbl, now: nowPos, tickEvery: 16, tickFmt: l => l.split(' ')[0], datasets: [
    ...['0_to_1', '1_to_3', '3_to_9', '9_to_27', '27_to_81'].map((k, j) => [k, SM_LABELS()[j]]),
  ].map(([k, l], j) => ({ label: l, data: soilIdx.map(i => Math.round(h[`soil_moisture_${k}cm`][i] * 1000) / 10), color: series([2, 4, 1, 3, 7][j]) })),
  tooltipFmt: c => `${c.dataset.label}: ${c.raw}%` });

  const eLbl = wbIdx.map(i => dayLbl(parse(d.time[i])));
  chart('aE', { labels: eLbl, now: t, beginAtZero: true, tickEvery: 3, datasets: [
    { label: 'Rain', type: 'bar', data: wbIdx.map(i => fx(U.p(d.precipitation_sum[i]), U.pDec)), color: series(1) },
    { label: 'ET₀', type: 'bar', data: wbIdx.map(i => fx(U.p(d.et0_fao_evapotranspiration[i]), U.pDec)), color: series(2) },
  ], tooltipFmt: c => `${c.dataset.label}: ${c.raw} ${U.pU}` });
}

// ---------- SETTINGS ----------
function renderSettings() {
  const s = S.settings;
  // Limits are stored metric; show and edit them in the chosen units. kind: 'w' wind, 't' temperature.
  const toDisp = (kind, v) => (!U.imp || !kind ? v : kind === 'w' ? Math.round(v / 1.609344) : Math.round(A.cToF(v)));
  const num = (k, label, step = 1, kind = '') => `<label>${label}<input type="number" step="${step}" data-set="${k}" data-kind="${kind}" value="${toDisp(kind, s[k])}"></label>`;
  $('#tab-settings').innerHTML = `
    <div class="grid">
      <div class="card">
        <h2>Fields and locations</h2>
        <p class="sub">Save each farm or field. The first one opens by default.</p>
        <ul class="loc-list">${S.locs.map(l => `<li><div><b>${esc(l.name)}</b><div class="coords">${l.lat.toFixed(4)}, ${l.lon.toFixed(4)}</div></div>
          <div class="btn-row"><button class="btn" data-use="${l.id}">${l.id === S.activeId ? 'Viewing' : 'View'}</button><button class="btn" data-rename="${l.id}">Rename</button><button class="btn danger" data-del="${l.id}">Remove</button></div></li>`).join('') || '<li>No locations yet.</li>'}</ul>
        <div class="form" style="margin-top:12px">
          <label>Search town or place<input id="geoQ" placeholder="e.g. Saskatoon" autocomplete="off"></label>
          <ul class="results" id="geoRes"></ul>
          <div class="btn-row"><button class="btn primary" id="addGps">Add my current location</button></div>
          <details><summary class="sub" style="cursor:pointer">Enter coordinates for a field</summary>
            <div class="form" style="margin-top:8px">
              <label>Field name<input id="mName" placeholder="NE quarter"></label>
              <div class="row"><label>Latitude<input id="mLat" type="number" step="0.0001" placeholder="52.1300"></label><label>Longitude<input id="mLon" type="number" step="0.0001" placeholder="-106.6700"></label></div>
              <button class="btn" id="mAdd">Add field</button>
            </div></details>
        </div>
      </div>
      <div class="card form">
        <h2>Display</h2>
        <div class="row">
          <label>Units<select data-set="units"><option value="metric">Canadian / metric (°C, km/h, mm)</option><option value="imperial">US (°F, mph, in)</option></select></label>
          <label>Theme<select data-set="theme"><option value="auto">Match device</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
        </div>
        <h2 style="margin-top:8px">Crop and growing degree days</h2>
        <div class="row">
          <label>Crop<select data-set="crop">${Object.entries(A.CROPS).map(([k, c]) => `<option value="${k}">${c.name}</option>`).join('')}</select></label>
          <label>Planting date<input type="date" data-set="plantDate" value="${s.plantDate || plantDate()}"></label>
          ${num('gddBase', `GDD base (${U.tU})`, 1, 't')}${num('gddCap', `GDD upper cap (${U.tU})`, 1, 't')}
        </div>
      </div>
      <div class="card form">
        <h2>Spray limits</h2>
        <p class="sub">Match these to your product label. Wind in ${U.wU}, temperature in ${U.tU}, Delta T in °C.</p>
        <div class="row">${num('windMin', 'Min wind', 1, 'w')}${num('windMax', 'Max wind', 1, 'w')}${num('gustMax', 'Max gust', 1, 'w')}</div>
        <div class="row">${num('tempLow', 'Min temp', 1, 't')}${num('tempHigh', 'Max temp', 1, 't')}${num('rainfastHrs', 'Rain-free hours needed')}</div>
        <div class="row">${num('dtLow', 'Delta T low', 0.5)}${num('dtHigh', 'Delta T ideal max', 0.5)}${num('dtMax', 'Delta T hard max', 0.5)}</div>
        <div class="row">${num('rainProbMarginal', 'Rain % = caution')}${num('rainProbPoor', 'Rain % = no spray')}</div>
        <div class="btn-row"><button class="btn" id="resetSpray">Reset to defaults</button></div>
      </div>
      <div class="card">
        <h2>Install on your phone</h2>
        <p class="sub" style="margin-bottom:6px">iPhone/iPad: open the app in Safari → Share → <b>Add to Home Screen</b>. Android: Chrome menu → <b>Install app</b>. On a computer: the install icon in the address bar (Chrome/Edge).</p>
        <p class="note">The last forecast is saved on the device, so it still opens with no signal in the field.</p>
        <p class="note">Version ${esc(APP_VERSION)} · <a href="https://github.com/ktwbohn/bac-weather/blob/main/CHANGELOG.md" target="_blank" rel="noopener">What’s new</a></p>
      </div>
    </div>`;

  document.querySelectorAll('[data-set]').forEach(el => {
    if (el.tagName === 'SELECT') el.value = s[el.dataset.set];
    el.onchange = () => {
      const k = el.dataset.set;
      const kind = el.dataset.kind, v = Number(el.value);
      s[k] = el.type !== 'number' ? el.value : !U.imp || !kind ? v : kind === 'w' ? Math.round(v * 1.609344) : Math.round(((v - 32) * 5) / 9 * 10) / 10;
      if (k === 'crop' && A.CROPS[s.crop].base != null) { s.gddBase = A.CROPS[s.crop].base; s.gddCap = A.CROPS[s.crop].cap; }
      saveSettings();
      if (k === 'theme') applyTheme();
      if (S.fc) derive();
      if (k === 'plantDate' && activeLoc()) loadExtras(activeLoc());
      if (k === 'crop' || k === 'units') renderSettings();
    };
  });
  $('#resetSpray').onclick = () => {
    for (const k of ['windMin', 'windMax', 'gustMax', 'tempLow', 'tempHigh', 'rainfastHrs', 'dtLow', 'dtHigh', 'dtMax', 'rainProbMarginal', 'rainProbPoor']) s[k] = A.DEFAULT_SETTINGS[k];
    saveSettings(); if (S.fc) derive(); renderSettings();
  };

  let timer;
  $('#geoQ').oninput = e => {
    clearTimeout(timer);
    const q = e.target.value.trim();
    if (q.length < 3) { $('#geoRes').innerHTML = ''; return; }
    timer = setTimeout(async () => {
      try {
        const res = await API.geocode(q);
        $('#geoRes').innerHTML = res.map((r, k) => `<li><button data-k="${k}">${esc(r.name)} <span class="coords">${r.lat.toFixed(2)}, ${r.lon.toFixed(2)}</span></button></li>`).join('') || '<li class="sub">No matches.</li>';
        $('#geoRes').onclick = ev => { const b = ev.target.closest('button'); if (b) addLoc(res[+b.dataset.k]); };
      } catch { $('#geoRes').innerHTML = '<li class="sub">Search unavailable offline.</li>'; }
    }, 350);
  };
  $('#addGps').onclick = () => useGps(true);
  $('#mAdd').onclick = () => {
    const lat = parseFloat($('#mLat').value), lon = parseFloat($('#mLon').value);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) { alert('Enter a valid latitude and longitude.'); return; }
    addLoc({ name: $('#mName').value.trim() || `Field ${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon });
  };
}

function addLoc(l) {
  const loc = { id: 'l' + Date.now().toString(36), name: l.name, lat: l.lat, lon: l.lon };
  S.locs.push(loc); S.activeId = loc.id; saveLocs();
  S.fc = null; load(); setTab('now');
}

function useGps(addNew) {
  if (!navigator.geolocation) { alert('Location is not available on this device.'); return; }
  status('Finding your location…');
  navigator.geolocation.getCurrentPosition(p => {
    status('');
    const lat = p.coords.latitude, lon = p.coords.longitude;
    const existing = S.locs.find(l => l.gps);
    if (existing && !addNew) {
      existing.lat = lat; existing.lon = lon; S.activeId = existing.id; saveLocs(); S.fc = null; load(true); return;
    }
    const loc = { id: 'l' + Date.now().toString(36), name: 'My location', lat, lon, gps: true };
    if (existing) existing.gps = false;
    S.locs.push(loc); S.activeId = loc.id; saveLocs(); S.fc = null; load(); setTab('now');
  }, err => status(`Couldn't get your location (${esc(err.message)}). You can search for a town in Settings instead.`, true), { enableHighAccuracy: true, timeout: 15000, maximumAge: 300000 });
}

// ---------- events ----------
function wire() {
  $('#tabs').onclick = e => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); };
  $('#locSelect').onchange = e => { if (!S.locs.length) { setTab('settings'); return; } S.activeId = e.target.value; saveLocs(); S.fc = null; load(); };
  $('#btnRefresh').onclick = () => load(true);
  $('#btnGps').onclick = () => useGps(false);
  $('#sheetClose').onclick = closeSheet;
  $('#sheet').onclick = e => { if (e.target.id === 'sheet') closeSheet(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  $('#main').addEventListener('click', e => {
    const go = e.target.closest('[data-goto]'); if (go) { e.preventDefault(); setTab(go.dataset.goto); return; }
    const vs = e.target.closest('[data-view] button'); if (vs) { setView(vs.parentElement.dataset.view, vs.dataset.v); return; }
    const hr = e.target.closest('[data-hour]'); if (hr && S.fc) { openSheet(hourSheet(+hr.dataset.hour)); return; }
    const dy = e.target.closest('[data-day]'); if (dy && S.fc) { openSheet(daySheet(+dy.dataset.day)); return; }
    const use = e.target.closest('[data-use]'); if (use) { S.activeId = use.dataset.use; saveLocs(); S.fc = null; load(); setTab('now'); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const l = S.locs.find(x => x.id === del.dataset.del);
      if (l && confirm(`Remove “${l.name}”?`)) {
        S.locs = S.locs.filter(x => x !== l);
        if (S.activeId === l.id) { S.activeId = S.locs[0]?.id || null; S.fc = null; load(); }
        saveLocs(); renderLocSelect(); renderSettings();
      }
      return;
    }
    const ren = e.target.closest('[data-rename]');
    if (ren) {
      const l = S.locs.find(x => x.id === ren.dataset.rename);
      const name = l && prompt('Name for this location', l.name);
      if (name) { l.name = name.trim(); saveLocs(); renderLocSelect(); renderSettings(); }
    }
  });
  // Re-draw charts when the OS theme flips so their colors follow.
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => S.tab !== 'settings' && renderTab());
  setInterval(updatedLbl, 60e3);
  // Refresh when the app comes back to the foreground after a while.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.fcAt > 15 * 60e3 && activeLoc()) load(); });
}

function start() {
  API.store.set('settings', S.settings); // keep any one-time settings migration
  $('#appVersion').textContent = `v${APP_VERSION}`;
  applyTheme();
  wire();
  if (!S.locs.length) { renderLocSelect(); setTab('settings'); status('Welcome! Add your farm or a field below to get started.'); return; }
  if (!activeLoc() || !S.locs.some(l => l.id === S.activeId)) S.activeId = S.locs[0].id;
  setTab(S.tab === 'settings' ? 'now' : S.tab);
  load();
}

// Chart.js loads with `defer`; modules also run after parsing, but make sure it's there.
if (window.Chart) start(); else window.addEventListener('load', start);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // When a newer version takes over, offer a reload so the new code runs.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) status('A new version of BAC Weather is ready. <button class="btn" onclick="location.reload()">Reload</button>');
  });
  // updateViaCache 'none': always check sw.js and version.js with the server, never the HTTP cache.
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    // Home-screen apps on iPhone resume instead of reloading, so check for a new version each time the app comes to the front.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}
