// Units, weather codes and agronomy / spray calculations.
// All raw data is metric (°C, km/h, mm) as returned by Open-Meteo; convert only for display.

export const cToF = c => c * 9 / 5 + 32;
export const kmhToMph = k => k / 1.609344;
export const mmToIn = mm => mm / 25.4;

export function makeUnits(system) {
  const imp = system !== 'metric';
  return {
    imp,
    t: c => (c == null ? null : imp ? cToF(c) : c),
    dt: c => (c == null ? null : imp ? c * 9 / 5 : c), // temperature difference
    w: k => (k == null ? null : imp ? kmhToMph(k) : k),
    p: mm => (mm == null ? null : imp ? mmToIn(mm) : mm),
    tU: imp ? '°F' : '°C',
    wU: imp ? 'mph' : 'km/h',
    pU: imp ? 'in' : 'mm',
    pDec: imp ? 2 : 1,
    fmtT: c => (c == null ? '–' : Math.round(imp ? cToF(c) : c) + '°'),
    fmtW: k => (k == null ? '–' : Math.round(imp ? kmhToMph(k) : k)),
    fmtP: mm => (mm == null ? '–' : (imp ? mmToIn(mm) : mm).toFixed(imp ? 2 : 1)),
  };
}

const WMO = {
  0: ['Clear', 'clear-day', 'clear-night'], 1: ['Mostly clear', 'partly-day', 'partly-night'], 2: ['Partly cloudy', 'partly-day', 'partly-night'], 3: ['Overcast', 'cloud'],
  45: ['Fog', 'fog'], 48: ['Freezing fog', 'fog'],
  51: ['Light drizzle', 'drizzle'], 53: ['Drizzle', 'drizzle'], 55: ['Heavy drizzle', 'rain'],
  56: ['Freezing drizzle', 'freezing'], 57: ['Freezing drizzle', 'freezing'],
  61: ['Light rain', 'drizzle'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'],
  66: ['Freezing rain', 'freezing'], 67: ['Freezing rain', 'freezing'],
  71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow grains', 'snow'],
  80: ['Showers', 'showers'], 81: ['Showers', 'rain'], 82: ['Violent showers', 'thunder'],
  85: ['Snow showers', 'snow'], 86: ['Snow showers', 'snow'],
  95: ['Thunderstorm', 'thunder'], 96: ['T-storm, hail', 'thunder'], 99: ['T-storm, hail', 'thunder'],
};
// icon is a key for js/icons.js
export function wx(code, isDay = 1) {
  const e = WMO[code] || ['–', 'none'];
  return { label: e[0], icon: !isDay && e[2] ? e[2] : e[1] };
}

const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = deg => (deg == null ? '' : DIRS[Math.round(deg / 22.5) % 16]);

// Arrow pointing the way the wind is blowing TO (meteorological "from" + 180).
export function windArrow(deg, size = 18) {
  if (deg == null) return '';
  return `<svg class="wind-arrow" viewBox="0 0 24 24" width="${size}" height="${size}" style="transform:rotate(${deg + 180}deg)" aria-hidden="true"><path d="M12 3v17M12 3l-5 6M12 3l5 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

// Wet-bulb temperature (Stull 2011), °C in, °C out. Valid for RH 5–99%, T -20–50 °C.
export function wetBulb(t, rh) {
  return t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(t + rh) - Math.atan(rh - 1.676331)
    + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
}
export const deltaT = (t, rh) => (t == null || rh == null ? null : Math.max(0, t - wetBulb(t, Math.min(99, Math.max(5, rh)))));

// Inversion risk from model temperature at 80 m vs 2 m, wind and sky.
export function inversionRisk(t2, t80, windKmh, cloud, isDay) {
  const lapse = t80 - t2; // > 0 means warmer aloft = inversion
  if (lapse >= 1.5 && windKmh < 10) return { level: 'high', lapse };
  if ((lapse >= 0.5 && windKmh < 13) || (!isDay && cloud < 30 && windKmh < 8)) return { level: 'moderate', lapse };
  return { level: 'low', lapse };
}

// All stored limits are metric (°C, km/h); Settings converts them for display when US units are chosen.
export const SETTINGS_VERSION = 2;
export const DEFAULT_SETTINGS = {
  settingsVersion: SETTINGS_VERSION,
  units: 'metric',
  theme: 'auto',
  crop: 'canola',
  gddBase: 5, // °C
  gddCap: 35, // °C
  plantDate: '',
  rainfastHrs: 2,
  windMin: 5, // km/h
  windMax: 16,
  gustMax: 32,
  tempHigh: 29, // °C caution (volatility / crop stress)
  tempLow: 4, // °C reduced efficacy
  dtLow: 2, // °C
  dtHigh: 8,
  dtMax: 10,
  rainProbPoor: 50,
  rainProbMarginal: 30,
};

export const CROPS = { // GDD base and upper cap, °C
  canola: { name: 'Canola', base: 5, cap: 35 },
  wheat: { name: 'Wheat / small grains', base: 0, cap: 35 },
  barley: { name: 'Barley / oats', base: 0, cap: 35 },
  pulses: { name: 'Peas / lentils', base: 5, cap: 35 },
  corn: { name: 'Corn', base: 10, cap: 30 },
  soybean: { name: 'Soybean', base: 10, cap: 30 },
  alfalfa: { name: 'Alfalfa', base: 5, cap: 35 },
  custom: { name: 'Custom', base: null, cap: null },
};

// Version 1 stored limits in mph/°F and defaulted to US units and corn.
// Move saved settings to metric storage and the new Canadian defaults, once.
export function migrateSettings(saved) {
  if (!saved || saved.settingsVersion >= SETTINGS_VERSION) return saved || {};
  const out = { ...saved };
  const mph = k => { if (out[k] != null) out[k] = Math.round(out[k] * 1.609344); };
  const f = k => { if (out[k] != null) out[k] = Math.round(((out[k] - 32) * 5) / 9); };
  ['windMin', 'windMax', 'gustMax'].forEach(mph);
  ['tempHigh', 'tempLow'].forEach(f);
  Object.assign(out, { units: 'metric', crop: 'canola', gddBase: 5, gddCap: 35, settingsVersion: SETTINGS_VERSION });
  return out;
}

const SEV = { good: 0, marginal: 1, poor: 2 };

// Rate one hour for spraying. Returns { level, reasons[], dT, inv }.
export function sprayHour(h, i, s, U = makeUnits('metric')) {
  const reasons = [];
  let level = 'good';
  const bump = (lv, msg) => { reasons.push({ lv, msg }); if (SEV[lv] > SEV[level]) level = lv; };

  const t = h.temperature_2m[i], rh = h.relative_humidity_2m[i];
  const wind = h.wind_speed_10m[i], gust = h.wind_gusts_10m[i]; // km/h
  const dT = deltaT(t, rh);
  const inv = inversionRisk(t, h.temperature_80m[i], h.wind_speed_10m[i], h.cloud_cover[i], h.is_day[i]);
  const W = v => `${U.fmtW(v)} ${U.wU}`, T = v => U.fmtT(v);

  if (wind < s.windMin - 2) bump('poor', `Calm wind (${W(wind)}): drift/inversion risk`);
  else if (wind < s.windMin) bump('marginal', `Light wind (${W(wind)})`);
  else if (wind > s.windMax + 8) bump('poor', `Wind too strong (${W(wind)})`);
  else if (wind > s.windMax) bump('marginal', `Wind above limit (${W(wind)})`);

  if (gust > s.gustMax) bump('poor', `Gusts ${W(gust)}`);
  else if (gust > s.gustMax - 8) bump('marginal', `Gusts ${W(gust)}`);

  if (dT != null) {
    if (dT > s.dtMax) bump('poor', `Delta T ${dT.toFixed(1)} (fast evaporation)`);
    else if (dT > s.dtHigh) bump('marginal', `Delta T ${dT.toFixed(1)} (high)`);
    else if (dT < s.dtLow) bump('marginal', `Delta T ${dT.toFixed(1)} (low: fine droplets linger)`);
  }

  if (t > s.tempHigh + 6) bump('poor', `Hot (${T(t)})`);
  else if (t > s.tempHigh) bump('marginal', `Warm (${T(t)}): volatility risk`);
  else if (t < s.tempLow) bump('marginal', `Cool (${T(t)}): slower uptake`);

  if (inv.level === 'high') bump('poor', 'Temperature inversion likely');
  else if (inv.level === 'moderate') bump('marginal', 'Possible inversion');

  // Rain in this hour or within the rainfast window that follows.
  const n = h.time.length;
  let maxProb = 0, sum = 0;
  for (let k = i; k < Math.min(n, i + 1 + s.rainfastHrs); k++) {
    maxProb = Math.max(maxProb, h.precipitation_probability[k] ?? 0);
    sum += h.precipitation[k] ?? 0;
  }
  if ((h.precipitation[i] ?? 0) >= 0.1) bump('poor', 'Raining');
  else if (maxProb >= s.rainProbPoor || sum >= 0.5) bump('poor', `Rain likely within ${s.rainfastHrs} h (${maxProb}%)`);
  else if (maxProb >= s.rainProbMarginal || sum >= 0.1) bump('marginal', `Rain chance ${maxProb}% within ${s.rainfastHrs} h`);

  return { level, reasons, dT, inv, wind, gust };
}

// Contiguous runs of 'good' hours of at least minLen, starting at `from`.
export function sprayWindows(rated, times, from, minLen = 2) {
  const out = [];
  let start = -1;
  for (let i = from; i <= rated.length; i++) {
    const ok = i < rated.length && rated[i].level === 'good';
    if (ok && start < 0) start = i;
    if (!ok && start >= 0) {
      if (i - start >= minLen) out.push({ start, end: i - 1, len: i - start });
      start = -1;
    }
  }
  return out;
}

// Growing degree days (°C) using the modified (cap/floor) method. Base and cap in °C.
export function gddDay(tmaxC, tminC, base, cap) {
  if (tmaxC == null || tminC == null) return null;
  let hi = Math.min(tmaxC, cap), lo = Math.min(tminC, cap);
  hi = Math.max(hi, base); lo = Math.max(lo, base);
  return Math.max(0, (hi + lo) / 2 - base);
}

// Day-of-year key "MM-DD" helpers for normals.
export const mmdd = iso => iso.slice(5, 10);

// Build smoothed daily normals (±7 day window) from a multi-year daily archive.
export function buildNormals(archive) {
  const d = archive.daily;
  const byKey = {};
  for (let i = 0; i < d.time.length; i++) {
    const k = mmdd(d.time[i]);
    (byKey[k] ||= { tmax: [], tmin: [], p: [] });
    if (d.temperature_2m_max[i] != null) byKey[k].tmax.push(d.temperature_2m_max[i]);
    if (d.temperature_2m_min[i] != null) byKey[k].tmin.push(d.temperature_2m_min[i]);
    if (d.precipitation_sum[i] != null) byKey[k].p.push(d.precipitation_sum[i]);
  }
  // Ordered list of keys over a leap year.
  const keys = [];
  for (let t = Date.UTC(2024, 0, 1); t < Date.UTC(2025, 0, 1); t += 864e5) keys.push(new Date(t).toISOString().slice(5, 10));
  const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const raw = keys.map(k => {
    const b = byKey[k] || { tmax: [], tmin: [], p: [] };
    return { tmax: mean(b.tmax), tmin: mean(b.tmin), p: mean(b.p) };
  });
  const out = {};
  const N = keys.length, W = 7;
  keys.forEach((k, i) => {
    let a = 0, b = 0, c = 0, n = 0;
    for (let j = -W; j <= W; j++) {
      const r = raw[(i + j + N) % N];
      if (r.tmax == null) continue;
      a += r.tmax; b += r.tmin; c += r.p; n++;
    }
    out[k] = n ? { tmax: a / n, tmin: b / n, p: c / n } : null;
  });
  return out;
}

// Percentile of a numeric array (p in 0..1).
export function pct(arr, p) {
  const a = arr.filter(v => v != null).sort((x, y) => x - y);
  if (!a.length) return null;
  const idx = (a.length - 1) * p, lo = Math.floor(idx), hi = Math.ceil(idx);
  return a[lo] + (a[hi] - a[lo]) * (idx - lo);
}
