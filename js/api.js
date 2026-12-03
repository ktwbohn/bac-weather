// Open-Meteo data access with a small localStorage cache (so the app still shows data offline).

const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const SEASONAL = 'https://seasonal-api.open-meteo.com/v1/seasonal';
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';

const CURRENT = 'temperature_2m,relative_humidity_2m,dew_point_2m,apparent_temperature,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,is_day';
const HOURLY = 'temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_80m,soil_temperature_0cm,soil_temperature_6cm,soil_temperature_18cm,soil_temperature_54cm,soil_moisture_0_to_1cm,soil_moisture_1_to_3cm,soil_moisture_3_to_9cm,soil_moisture_9_to_27cm,soil_moisture_27_to_81cm,et0_fao_evapotranspiration,vapour_pressure_deficit,is_day';
const DAILY = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,precipitation_hours,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,et0_fao_evapotranspiration,sunrise,sunset,shortwave_radiation_sum';

const r4 = x => Number(x).toFixed(3);

export const store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  },
  set(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
  },
};

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) {
    let msg = `${res.status}`;
    try { const j = await res.json(); if (j.reason) msg += ` – ${j.reason}`; } catch {}
    throw new Error(`Weather service error ${msg}`);
  }
  return res.json();
}

// Cached fetch: returns fresh data when the cache is younger than maxAgeMin, otherwise fetches.
// On network failure it falls back to any cached copy and marks it stale.
async function cached(key, url, maxAgeMin, force = false) {
  const hit = store.get(key);
  if (!force && hit && Date.now() - hit.at < maxAgeMin * 60e3) return { data: hit.data, at: hit.at, stale: false };
  try {
    const data = await getJSON(url);
    store.set(key, { at: Date.now(), data });
    return { data, at: Date.now(), stale: false };
  } catch (e) {
    if (hit) return { data: hit.data, at: hit.at, stale: true, error: e };
    throw e;
  }
}

export function fetchForecast(loc, force) {
  const url = `${FORECAST}?latitude=${r4(loc.lat)}&longitude=${r4(loc.lon)}&timezone=auto&past_days=7&forecast_days=16`
    + `&current=${CURRENT}&hourly=${HOURLY}&daily=${DAILY}`;
  return cached(`fc:${r4(loc.lat)},${r4(loc.lon)}`, url, 15, force);
}

const isoDay = d => d.toISOString().slice(0, 10);

// Ten years of daily history for "normal" comparisons. Refreshed monthly.
export function fetchNormalsArchive(loc) {
  const end = new Date(Date.now() - 7 * 864e5);
  const start = new Date(end); start.setFullYear(end.getFullYear() - 10);
  const url = `${ARCHIVE}?latitude=${r4(loc.lat)}&longitude=${r4(loc.lon)}&timezone=auto&start_date=${isoDay(start)}&end_date=${isoDay(end)}`
    + `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum`;
  return cached(`nm:${r4(loc.lat)},${r4(loc.lon)}`, url, 60 * 24 * 30);
}

// Observed season-to-date daily data from a start date (for GDD and rainfall totals).
export function fetchSeasonArchive(loc, startIso) {
  const end = isoDay(new Date(Date.now() - 6 * 864e5));
  if (startIso >= end) return Promise.resolve(null);
  const url = `${ARCHIVE}?latitude=${r4(loc.lat)}&longitude=${r4(loc.lon)}&timezone=auto&start_date=${startIso}&end_date=${end}`
    + `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration`;
  return cached(`sa:${r4(loc.lat)},${r4(loc.lon)}:${startIso}`, url, 60 * 12);
}

// ECMWF seasonal ensemble, ~6 months.
export function fetchSeasonal(loc) {
  const url = `${SEASONAL}?latitude=${r4(loc.lat)}&longitude=${r4(loc.lon)}&timezone=auto&forecast_days=183`
    + `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum`;
  return cached(`ss:${r4(loc.lat)},${r4(loc.lon)}`, url, 60 * 12);
}

export async function geocode(q) {
  const url = `${GEOCODE}?name=${encodeURIComponent(q)}&count=8&language=en&format=json`;
  const j = await getJSON(url);
  return (j.results || []).map(r => ({
    name: [r.name, r.admin1, r.country_code].filter(Boolean).join(', '),
    lat: r.latitude, lon: r.longitude,
  }));
}
