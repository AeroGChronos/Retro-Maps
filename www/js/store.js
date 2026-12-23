/* Retro India Maps — storage: saved sheets, saved places, Wikipedia cache, settings (MIT) */
(function (G) {
  'use strict';
  // Desktop (Tauri, Linux and Windows): js/desktop.js exposes RIM_DESKTOP; the Rust side (desktop/src) does the downloads and file storage.
  const DK = G.RIM_DESKTOP && typeof G.RIM_DESKTOP.download === 'function' ? G.RIM_DESKTOP : null;
  const Cap = G.Capacitor, capNative = !DK && !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform()), native = capNative || !!DK;
  // Desktop stand-ins for the two Capacitor plugins the app uses, with the same call shapes.
  const DESKTOP_PLUGINS = DK ? {
    Filesystem: {
      mkdir: async () => {},   // the Rust side creates its folders itself
      addListener: async (ev, cb) => ({remove: ev === 'progress' ? DK.onProgress(cb) : () => {}}),
      downloadFile: o => DK.download(o.url, o.directory, o.path),
      stat: o => DK.stat(o.directory, o.path),
      deleteFile: o => DK.remove(o.directory, o.path),
      getUri: async o => ({uri: await DK.fileUrl(o.directory, o.path)}),
    },
    // The system webview often has no location service on desktop computers; app.js then suggests typing a place.
    Geolocation: {
      getCurrentPosition: opts => new Promise((res, rej) => {
        if (!G.navigator || !G.navigator.geolocation) return rej(new Error('position unavailable'));
        G.navigator.geolocation.getCurrentPosition(res, e => rej(new Error(e && e.code === 1 ? 'permission denied' : 'position unavailable')),
          {enableHighAccuracy: false, timeout: Math.min((opts && opts.timeout) || 10000, 10000), maximumAge: (opts && opts.maximumAge) || 300000});
      }),
    },
  } : null;
  // native plugin proxies (Capacitor core is loaded from vendor/capacitor/capacitor.js)
  const plugin = name => DK ? (DESKTOP_PLUGINS[name] || null) : capNative ? (Cap.Plugins[name] || Cap.registerPlugin(name)) : null;
  const FS = plugin('Filesystem');
  const toSrc = uri => DK ? uri : Cap.convertFileSrc(uri);   // a URL the page can load (rimfile://localhost/… or http://rimfile.localhost/… on desktop)
  const VERSION = '2.0.0-beta.1';   // keep in sync with package.json and android/app/build.gradle (test/version.test.mjs checks)
  const REPO_URL = 'https://github.com/AeroGChronos/Retro-Maps';
  const PLATFORM = DK ? ({win32: 'Windows', darwin: 'macOS'}[DK.platform] || 'Linux') : 'Android';
  const APP_UA = `RetroIndiaMaps/${VERSION} (${PLATFORM}; open-source historical map viewer; +${REPO_URL})`;   // desktop/src/policy.rs builds the same string
  const LS = {get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
              set: (k, v) => localStorage.setItem(k, JSON.stringify(v))};

  // Safe single-path component: letters, digits, '_' and '-' only. The hash keeps names unique
  // after truncation. Zenodo ids contain spaces, ']', parentheses and colons.
  function fname(id) {
    let h = 7;
    const s = String(id || '');
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
    const safe = s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(-48);
    const name = 's_' + h.toString(16) + (safe ? '_' + safe : '') + '.jpg';
    if (/[^\w.\-]/.test(name) || name.includes('/') || name.includes('\\')) {
      return 's_' + h.toString(16) + '.jpg';
    }
    return name;
  }
  function parentDir(path) {
    const n = String(path || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const i = n.lastIndexOf('/');
    return i <= 0 ? '' : n.slice(0, i);
  }
  function errText(e) {
    if (e == null) return 'unknown error';
    if (typeof e === 'string') return e;
    const parts = [];
    const push = v => { const t = v == null ? '' : String(v).trim(); if (t && !parts.includes(t)) parts.push(t); };
    push(e.message); push(e.errorMessage); push(e.code);
    if (e.error) push(e.error.message || e.error);
    if (e.cause) push(e.cause.message || e.cause);
    return parts.join(' — ') || String(e);
  }
  function isExistsErr(e) { return /exist/i.test(errText(e)); }

  // Capacitor Filesystem.mkdir throws if the directory already exists; ignore that.
  // Always call this before downloadFile: @capacitor/filesystem 6.0.x opens the
  // destination with FileOutputStream and never creates parent folders, even when
  // recursive: true is passed (that flag is only honoured by writeFile/mkdir).
  async function ensureDir(dirPath, directory) {
    if (!dirPath || !FS) return;
    try {
      await FS.mkdir({path: dirPath, directory, recursive: true});
    } catch (e) {
      if (!isExistsErr(e)) throw e;
    }
  }

  // A saved scan must be a complete JPEG, not an HTML block page or a truncated file. Reads only the first bytes and
  // the last KB through the local file server (a blob slice, so the whole file is never copied into JS memory).
  // If the file cannot be read back at all we do not block the save; only a readable-but-wrong file is rejected.
  async function checkJpeg(path, directory) {
    let blob;
    try {
      const r = await FS.getUri({path, directory});
      const resp = await fetch(toSrc(r.uri));
      if (!resp.ok) return null;
      blob = await resp.blob();
    } catch (e) { return null; }
    const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
    if (!(head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF)) return 'it is not a JPEG image (the server may have sent an error or bot-check page)';
    const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - 1024)).arrayBuffer());
    for (let i = tail.length - 2; i >= 0; i--) if (tail[i] === 0xFF && tail[i + 1] === 0xD9) return null;
    return 'the JPEG is incomplete (download cut short)';
  }

  // 1.3.3 audit: the same rule as the desktop's Rust side (policy.rs DOWNLOAD_HOSTS), checked on the phone too: scans come only over
  // https from the two archives the catalogue lists, so a damaged or altered catalogue entry cannot make the app fetch anything else.
  const DOWNLOAD_HOSTS = ['zenodo.org', 'maps.lib.utexas.edu'];
  function isDownloadUrl(u) {
    try { const x = new URL(u); return x.protocol === 'https:' && DOWNLOAD_HOSTS.includes(x.hostname) && !x.port && !x.username && !x.password; }
    catch (e) { return false; }
  }
  async function nativePut(url, path, directory, onProgress) {
    if (!isDownloadUrl(url)) throw new Error('Refused to download from ' + String(url).slice(0, 80) + ' (only https from zenodo.org and maps.lib.utexas.edu)');
    await ensureDir(parentDir(path), directory);
    let firstErr = null;
    try {
      let h = null;
      if (onProgress && FS.addListener) h = await FS.addListener('progress', p => onProgress(p.bytes, p.contentLength));
      try {
        await FS.downloadFile({
          url, path, directory, recursive: true, progress: !!onProgress,
          headers: {'User-Agent': APP_UA, 'Accept': 'image/jpeg,image/*'},
          connectTimeout: 120000, readTimeout: 300000,
        });
      } finally { if (h && h.remove) h.remove(); }
    } catch (e) {
      firstErr = e;
      const Http = plugin('CapacitorHttp');
      if (!Http || !Http.request) throw e;
      try {
        const r = await Http.request({
          url, method: 'GET',
          headers: {'User-Agent': APP_UA, 'Accept': 'image/jpeg,image/*'},
          responseType: 'arraybuffer',
          connectTimeout: 120000, readTimeout: 300000,
        });
        const status = r && r.status;
        if (status && status >= 400) throw new Error('HTTP ' + status);
        let data = r && r.data;
        if (typeof data !== 'string' || !data) throw new Error('HTTP fallback returned no data');
        if (data.slice(0, 5) === 'data:') data = data.slice(data.indexOf(',') + 1);
        await ensureDir(parentDir(path), directory);
        await FS.writeFile({path, directory, data, recursive: true});
      } catch (e2) {
        throw new Error(errText(firstErr) + ' | HTTP fallback: ' + errText(e2));
      }
    }
    const st = await FS.stat({path, directory});
    if (!st || st.size < 100000) {
      await FS.deleteFile({path, directory}).catch(() => {});
      throw new Error('Server did not return a map image (' + ((st && st.size) || 0) + ' bytes). The source may be blocking automated downloads.');
    }
    // The desktop app's Rust side already checks the JPEG start and end before it keeps the file; reading it back
    // here would only copy the whole scan into the web view's memory.
    const bad = DK ? null : await checkJpeg(path, directory);
    if (bad) {
      await FS.deleteFile({path, directory}).catch(() => {});
      throw new Error('Downloaded file rejected: ' + bad + '.');
    }
    return st.size;
  }
  const inflight = new Map();   // id -> promise: a second tap on the same sheet joins the running download instead of reading a half-written file
  const once = (key, fn) => { if (inflight.has(key)) return inflight.get(key); const p = fn().finally(() => inflight.delete(key)); inflight.set(key, p); return p; };

  // ---- IndexedDB (web build / browser testing)
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => { const r = indexedDB.open('rim', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('blobs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return dbp;
  }
  const idb = (mode, fn) => db().then(d => new Promise((res, rej) => { const t = d.transaction('blobs', mode), s = t.objectStore('blobs');
    const q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }));
  const urlCache = {};
  const S = {
    native, desktop: !!DK, platform: PLATFORM,
    VERSION, REPO_URL, fname, parentDir, errText, ensureDir, APP_UA, isDownloadUrl,
    downloads: () => LS.get('rim.downloads', {}),
    isDownloaded: id => !!S.downloads()[id],
    download(sheet, onProgress) { return once('dl:' + sheet.id, () => S._download(sheet, onProgress)); },
    async _download(sheet, onProgress) {
      const name = fname(sheet.id);
      let bytes = 0;
      if (native) {
        bytes = await nativePut(sheet.u, 'sheets/' + name, 'DATA', onProgress);
      } else {
        const resp = await fetch(sheet.u, {mode: 'cors'});
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const total = +resp.headers.get('content-length') || 0, reader = resp.body.getReader(), parts = [];
        for (;;) { const {done, value} = await reader.read(); if (done) break; parts.push(value); bytes += value.length; onProgress && onProgress(bytes, total); }
        const blob = new Blob(parts, {type: 'image/jpeg'});
        const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
        if (head[0] !== 0xFF || head[1] !== 0xD8) throw new Error('Server did not return a JPEG (likely a bot-check page)');
        await idb('readwrite', s => s.put(blob, name));
      }
      const d = S.downloads(); d[sheet.id] = {f: name, bytes, at: new Date().toISOString(), no: sheet.no, name: sheet.name, y: sheet.y, src: sheet.src};
      try { LS.set('rim.downloads', d); }
      catch (e) {   // storage full: do not leave an unlisted file behind
        if (native) await FS.deleteFile({path: 'sheets/' + name, directory: 'DATA'}).catch(() => {}); else await idb('readwrite', s => s.delete(name)).catch(() => {});
        throw new Error('Could not record the saved sheet (device storage is full?)');
      }
      return d[sheet.id];
    },
    async localUrl(id) {
      const d = S.downloads()[id]; if (!d) return null;
      if (urlCache[id]) return urlCache[id];
      if (native) { const r = await FS.getUri({path: 'sheets/' + d.f, directory: 'DATA'}); return urlCache[id] = toSrc(r.uri); }
      const blob = await idb('readonly', s => s.get(d.f)); if (!blob) return null;
      return urlCache[id] = URL.createObjectURL(blob);
    },
    async remove(id) {
      const d = S.downloads(), e = d[id]; if (!e) return;
      if (native) await FS.deleteFile({path: 'sheets/' + e.f, directory: 'DATA'}).catch(() => {});
      else await idb('readwrite', s => s.delete(e.f)).catch(() => {});
      if (urlCache[id] && !native) URL.revokeObjectURL(urlCache[id]); delete urlCache[id];
      delete d[id]; LS.set('rim.downloads', d);
    },
    // Native only: fetch a sheet into the cache folder for viewing without saving it as an offline download.
    // The WebView never loads remote scans itself (UT Austin and, on some networks, Zenodo refuse browser user agents).
    fetchTemp(sheet, onProgress) { return once('view:' + sheet.id, () => S._fetchTemp(sheet, onProgress)); },
    async _fetchTemp(sheet, onProgress) {
      if (!native) return sheet.u;
      const name = fname(sheet.id), path = 'view/' + name, recent = LS.get('rim.viewcache', []);
      const have = await FS.stat({path, directory: 'CACHE'}).then(st => st.size > 100000).catch(() => false);
      if (!have) await nativePut(sheet.u, path, 'CACHE', onProgress);
      const keep = [path].concat(recent.filter(x => x !== path));
      for (const old of keep.slice(6)) await FS.deleteFile({path: old, directory: 'CACHE'}).catch(() => {});
      LS.set('rim.viewcache', keep.slice(0, 6));
      const r = await FS.getUri({path, directory: 'CACHE'}); return toSrc(r.uri);
    },
    // Desktop only: the scan as a tile pyramid ({width, height, tileSize, maxZoom, url}), so the web view decodes only
    // the tiles on screen. Saved sheets use their saved file; others are fetched into the view cache first.
    // Returns null where tiles are not available (Android, web): the caller then shows a downscaled image instead.
    tilesAvailable: !!(DK && DK.tiles),
    async tiles(sheet, onProgress) {
      if (!DK || !DK.tiles) return null;
      const d = S.downloads()[sheet.id];
      if (d) return DK.tiles('DATA', 'sheets/' + d.f);
      await S.fetchTemp(sheet, onProgress);
      return DK.tiles('CACHE', 'view/' + fname(sheet.id));
    },
    // ---- saved places (bookmarks; their Wikipedia summaries are kept for offline use)
    savedPlaces: () => LS.get('rim.places', []),
    isPlaceSaved: key => S.savedPlaces().some(p => p.key === key),
    savePlace(p) { const a = S.savedPlaces().filter(x => x.key !== p.key); a.unshift(Object.assign({at: new Date().toISOString()}, p)); LS.set('rim.places', a); },
    unsavePlace(key) { LS.set('rim.places', S.savedPlaces().filter(x => x.key !== key)); },
    // ---- Wikipedia cache: recent summaries (text only, newest 80) + everything saved places pinned
    wikiCache: {
      get: k => (LS.get('rim.wiki', {})[k]) || null,
      set(k, v) {
        const m = LS.get('rim.wiki', {}); delete m[k]; m[k] = v;
        const pinned = new Set(LS.get('rim.wikipin', []));
        const keys = Object.keys(m).filter(x => !pinned.has(x));
        for (const old of keys.slice(0, Math.max(0, keys.length - 80))) delete m[old];
        try { LS.set('rim.wiki', m); } catch (e) { for (const old of keys.slice(0, 40)) delete m[old]; try { LS.set('rim.wiki', m); } catch (e2) {} }
      },
      pin(keys) { LS.set('rim.wikipin', Array.from(new Set(LS.get('rim.wikipin', []).concat(keys)))); },
      unpin(keys) { const s = new Set(keys); LS.set('rim.wikipin', LS.get('rim.wikipin', []).filter(k => !s.has(k))); },
    },
    thumb: url => LS.get('rim.thumbs', {})[url] || null,
    async saveThumb(url) {   // keep the (small) article picture as a data URL so saved places show it offline
      if (!url || S.thumb(url)) return;
      try {
        const r = await fetch(url); if (!r.ok) return; const b = await r.blob(); if (b.size > 250000) return;
        const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b); });
        const t = LS.get('rim.thumbs', {}); t[url] = data; LS.set('rim.thumbs', t);   // quota errors land in the catch below
      } catch (e) {}
    },
    dropThumbs(urls) { const t = LS.get('rim.thumbs', {}); urls.forEach(u => delete t[u]); try { LS.set('rim.thumbs', t); } catch (e) {} },
    get: LS.get, set: LS.set, plugin,
  };
  G.RIM_STORE = S;
})(typeof window !== 'undefined' ? window : globalThis);
