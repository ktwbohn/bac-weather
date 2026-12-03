// Weather icons: one consistent, flat set (replaces emoji, which look different on every device).
// Each icon is a 32×32 SVG. wxSvg() gives markup for the page; wxImg() gives a cached image for charts.

const C = {
  sun: '#f5a524', sunRay: '#f5a524', moon: '#c7cfdd', moonEdge: '#8e9ab0',
  cloud: '#eef1f5', cloudEdge: '#8a96a8', darkCloud: '#c5ccd7', darkEdge: '#6d7a8e',
  rain: '#2a78d6', snow: '#5aa9e6', bolt: '#f5b301', boltEdge: '#c98500', fog: '#9aa5b5',
};

const CLOUD = 'M9 26h15.2a5 5 0 0 0 .5-9.97A7.3 7.3 0 0 0 11 14.6a5.7 5.7 0 0 0-2 11.4z';
const cloud = (dx = 0, dy = 0, dark = false) =>
  `<path d="${CLOUD}" transform="translate(${dx} ${dy})" fill="${dark ? C.darkCloud : C.cloud}" stroke="${dark ? C.darkEdge : C.cloudEdge}" stroke-width="1.4" stroke-linejoin="round"/>`;

function sun(cx, cy, r, rays = true) {
  let s = '';
  if (rays) {
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4, r1 = r + 2.6, r2 = r + 5;
      s += `<path d="M${(cx + r1 * Math.cos(a)).toFixed(2)} ${(cy + r1 * Math.sin(a)).toFixed(2)}L${(cx + r2 * Math.cos(a)).toFixed(2)} ${(cy + r2 * Math.sin(a)).toFixed(2)}"/>`;
    }
    s = `<g stroke="${C.sunRay}" stroke-width="2" stroke-linecap="round">${s}</g>`;
  }
  return s + `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${C.sun}"/>`;
}

const moon = (cx, cy, r) =>
  `<path d="M${cx + r * 0.35} ${cy - r}A${r} ${r} 0 1 0 ${cx + r} ${cy + r * 0.45}A${r * 0.82} ${r * 0.82} 0 0 1 ${cx + r * 0.35} ${cy - r}z" fill="${C.moon}" stroke="${C.moonEdge}" stroke-width="1.2" stroke-linejoin="round"/>`;

const drops = (n, color = C.rain) => {
  const xs = n === 2 ? [12.5, 19.5] : [10.5, 16, 21.5];
  return `<g stroke="${color}" stroke-width="2" stroke-linecap="round">${xs.map(x => `<path d="M${x + 1} 23.5l-1.6 4"/>`).join('')}</g>`;
};
const flakes = (n) => {
  const xs = n === 2 ? [12.5, 19.5] : [10, 16, 22];
  return `<g fill="${C.snow}">${xs.map((x, i) => `<circle cx="${x}" cy="${i % 2 ? 28 : 25.5}" r="1.6"/>`).join('')}</g>`;
};
const bolt = `<path d="M16.8 20.5l-3.6 5.2h3l-1.6 4.8 5.2-6.6h-3.1l1.8-3.4z" fill="${C.bolt}" stroke="${C.boltEdge}" stroke-width="0.8" stroke-linejoin="round"/>`;
const fogLines = `<g stroke="${C.fog}" stroke-width="2" stroke-linecap="round"><path d="M7 24h18"/><path d="M10 28h14"/></g>`;
const ice = `<g stroke="${C.snow}" stroke-width="1.8" stroke-linecap="round"><path d="M11.5 23.5l-1.2 3.2"/><path d="M20.5 23.5l-1.2 3.2"/></g><circle cx="16" cy="27" r="1.6" fill="${C.snow}"/>`;

const ART = {
  'clear-day': () => sun(16, 16, 6.5),
  'clear-night': () => moon(15, 16, 9),
  'partly-day': () => sun(11.5, 11, 5) + cloud(1.5, 1),
  'partly-night': () => moon(11, 10.5, 6.5) + cloud(1.5, 1),
  cloud: () => cloud(-3, -5, true) + cloud(1.5, 1),
  fog: () => cloud(0, -6) + fogLines,
  drizzle: () => cloud(0, -6) + drops(2),
  rain: () => cloud(0, -6, true) + drops(3),
  showers: () => sun(22, 7, 5, false) + cloud(-1, -5) + drops(2),
  freezing: () => cloud(0, -6, true) + ice,
  snow: () => cloud(0, -6) + flakes(3),
  thunder: () => cloud(0, -7, true) + bolt,
  none: () => '',
};

export function wxSvg(key, size = 32, cls = 'wxi') {
  const art = (ART[key] || ART.none)();
  return `<svg class="${cls}" viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true">${art}</svg>`;
}

const cache = new Map();
export function wxImg(key) {
  if (!cache.has(key)) {
    const img = new Image();
    img.src = 'data:image/svg+xml,' + encodeURIComponent(wxSvg(key, 64).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
    cache.set(key, img);
  }
  return cache.get(key);
}
