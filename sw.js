// Offline support: cache the app shell and chart library. Weather data is cached by the app itself.
importScripts('version.js');
const VERSION = 'bacwx-' + self.APP_VERSION;
const SHELL = [
  './', 'index.html', 'version.js', 'css/app.css', 'js/app.js', 'js/ag.js', 'js/api.js', 'js/charts.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/map.js', 'js/icons.js',
  'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Only the app's own files and the CDN libraries are cached; weather data and map tiles always come live.
  if (e.request.method !== 'GET' || (url.origin !== self.location.origin && url.hostname !== 'cdnjs.cloudflare.com')) return;
  // Network first for the app's own files (so updates show up), cache as fallback.
  // Same-origin files skip the browser's HTTP cache (GitHub Pages allows 10 minutes), so a new release shows at once.
  const sameOrigin = url.origin === self.location.origin;
  e.respondWith(
    fetch(e.request, sameOrigin ? { cache: 'no-cache' } : undefined).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
