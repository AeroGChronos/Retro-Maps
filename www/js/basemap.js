/* Retro India Maps — the modern base maps under the old sheet (MIT).
   Street: OpenStreetMap data as vector tiles from OpenFreeMap (free, no key, allows apps), drawn with MapLibre GL inside the
   Leaflet map. International boundaries (and disputed lines) are removed from the style for India's map rules; state boundaries stay.
   Satellite: EOxCloudless 2016 (CC BY 4.0), as in 1.3.1.
   Tile caching: tiles of the imagery that is open are kept in the browser's Cache Storage (a bounded cache), so panning back
   or reopening the same sheet does not fetch them again. Nothing is pre-downloaded: only tiles the view asks for are kept. */
(function (G) {
  'use strict';
  const STREET_ATTR = 'Street map © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (OpenFreeMap, © OpenMapTiles)';
  const SAT = G.RIM_OVERLAY.SAT;
  const CACHE = 'rim-basemap-v1', MAX_ENTRIES = 1500;   // ~30–60 MB of tiles; oldest first out
  const HOSTS = ['tiles.openfreemap.org', 'tiles.maps.eox.at'];
  const supported = typeof caches !== 'undefined' && typeof fetch === 'function';
  let cacheP = null, order = null, puts = 0;
  const cache = () => cacheP || (cacheP = caches.open(CACHE));
  async function trim() {
    try {
      const c = await cache();
      if (!order) order = (await c.keys()).map(r => r.url);
      while (order.length > MAX_ENTRIES) { const u = order.shift(); await c.delete(u); }
    } catch (e) { /* cache full or unavailable: tiles still load from the network */ }
  }
  async function cachedFetch(url) {
    if (!supported) return fetch(url);
    const c = await cache();
    const hit = await c.match(url);
    if (hit) return hit;
    const r = await fetch(url, {mode: 'cors'});
    if (r.ok && (r.status === 200)) {
      try { await c.put(url, r.clone()); if (order) order.push(url); if (++puts % 50 === 0) await trim(); } catch (e) { /* quota */ }
    }
    return r;
  }
  async function cacheStats() {
    if (!supported) return {entries: 0, bytes: 0};
    const c = await cache(), keys = await c.keys(); let bytes = 0;
    for (const k of keys) { const r = await c.match(k); if (r) bytes += +(r.headers.get('content-length') || 0) || (await r.clone().blob()).size; }
    return {entries: keys.length, bytes};
  }
  async function clearCache() { if (supported) { await caches.delete(CACHE); order = null; } }

  /* ---------- satellite (raster) with the cache ---------- */
  function satelliteLayer(L) {
    const Cached = L.TileLayer.extend({
      createTile(coords, done) {
        const img = document.createElement('img');
        img.alt = ''; img.setAttribute('role', 'presentation');
        const url = this.getTileUrl(coords);
        cachedFetch(url).then(r => r.ok ? r.blob() : Promise.reject(new Error('HTTP ' + r.status))).then(b => {
          const u = URL.createObjectURL(b); img._rimBlob = u;
          img.onload = () => done(null, img); img.onerror = () => done(new Error('tile'), img); img.src = u;
        }).catch(e => done(e, img));
        return img;
      },
    });
    const l = new Cached(SAT.url, {maxNativeZoom: SAT.maxNativeZoom, maxZoom: 18, attribution: SAT.attribution, keepBuffer: 2});
    l.on('tileunload', e => { if (e.tile && e.tile._rimBlob) { URL.revokeObjectURL(e.tile._rimBlob); e.tile._rimBlob = null; } });
    return l;
  }

  /* ---------- street (vector) ---------- */
  let streetReady = null;
  function prepareMaplibre() {
    if (streetReady) return streetReady;
    streetReady = (async () => {
      const ml = G.maplibregl;
      if (!ml || !L_hasPlugin()) throw new Error('street map library missing');
      ml.setWorkerUrl(new URL('vendor/maplibre/maplibre-gl-csp-worker.js', location.href).href);
      // Serve OpenFreeMap requests (vector tiles, glyphs, sprites) through the cache.
      if (supported && ml.addProtocol) {
        ml.addProtocol('rimcache', async params => {
          const url = params.url.replace(/^rimcache:\/\//, 'https://');
          const r = await cachedFetch(url);
          if (!r.ok) { if (r.status === 404) return {data: new ArrayBuffer(0)}; throw new Error('HTTP ' + r.status); }
          let buf = await r.arrayBuffer();
          // JSON resources (TileJSON) must come back as parsed objects: MapLibre only decodes JSON for plain http(s).
          if (params.type === 'json') {
            const txt = new TextDecoder().decode(buf).replace(/"https:\/\//g, '"rimcache://');
            return {data: JSON.parse(txt)};
          }
          return {data: buf};
        });
      }
      const style = await (await fetch('data/street-style.json')).json();
      if (supported) {
        for (const s of Object.values(style.sources)) {
          if (s.url) s.url = s.url.replace(/^https:\/\//, 'rimcache://');
          if (s.tiles) s.tiles = s.tiles.map(t => t.replace(/^https:\/\//, 'rimcache://'));
        }
        if (style.glyphs) style.glyphs = style.glyphs.replace(/^https:\/\//, 'rimcache://');
        if (typeof style.sprite === 'string') style.sprite = style.sprite.replace(/^https:\/\//, 'rimcache://');
      }
      // safety net: never draw international or disputed boundaries even if the bundled style changes
      style.layers = style.layers.filter(l => !/^boundary_(2|disputed)/.test(l.id));
      return style;
    })();
    return streetReady;
  }
  const L_hasPlugin = () => !!(G.L && G.L.maplibreGL);
  // onReady (optional): called when the street map is added, at its first rendered frame, its style data, its first loaded
  // source data (first vector tile batch, well before idle), its load and its idle,
  // so the overlay can re-layer the old sheet above the WebGL canvas that appears asynchronously.
  async function streetLayer(onReady) {
    const style = await prepareMaplibre();
    const l = G.L.maplibreGL({style, interactive: false, attributionControl: {customAttribution: STREET_ATTR}, pane: 'tilePane'});
    const ready = () => { if (typeof onReady === 'function') { try { onReady(); } catch (e) { /* viewer closed */ } } };
    // A tile that fails or is cancelled (offline, or the page changed while it loaded) is not an app error:
    // MapLibre would otherwise print it with console.error. The map simply stays blank there.
    l.on('add', () => {
      const g = l.getMaplibreMap && l.getMaplibreMap();
      if (g) {
        g.on('error', e => { if (G.RIM_DEBUG) console.warn('street map:', e && e.error); });
        if (typeof onReady === 'function') {
          g.once('render', ready); g.once('load', ready); g.once('idle', ready); g.once('styledata', ready);
          // first source data that is fully loaded: the first vector tile batch is ready (typically 300–700 ms), long before idle
          const onSource = e => { if (e && e.isSourceLoaded) { g.off('sourcedata', onSource); ready(); } };
          g.on('sourcedata', onSource);
        }
      }
      ready();
    });
    return l;
  }

  G.RIM_BASEMAP = {satelliteLayer, streetLayer, cachedFetch, cacheStats, clearCache, STREET_ATTR, SAT, HOSTS};
})(typeof window !== 'undefined' ? window : globalThis);
