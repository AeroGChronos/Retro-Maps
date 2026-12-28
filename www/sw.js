/* App-shell cache for the web/PWA build (the Android APK bundles these files already). */
const V = 'rim-shell-v11';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/theme.js', 'js/geo.js', 'js/georef.js', 'js/desktop.js', 'js/overlay.js', 'js/smartsearch.js', 'js/ui.js', 'js/store.js', 'js/image.js', 'js/data.js', 'js/wiki.js', 'js/basemap.js', 'js/coords.js', 'js/export.js', 'js/refindex.js','js/resources.js', 'js/fibis.js', 'js/maptools.js', 'data/street-style.json', 'vendor/maplibre/maplibre-gl-csp.js', 'vendor/maplibre/maplibre-gl-csp-worker.js', 'vendor/maplibre/maplibre-gl.css', 'vendor/maplibre/leaflet-maplibre-gl.js', 'js/app.js', 'img/icon.png', 'vendor/capacitor/capacitor.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/leaflet/images/marker-icon.png', 'data/catalog.json', 'data/gazetteer.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return;   // never touch map scans or tiles
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(cc => cc.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request, {ignoreSearch: true})));
});
