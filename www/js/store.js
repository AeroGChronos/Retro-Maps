/* Retro India Maps — storage: saved sheets, saved places, Wikipedia cache, settings (MIT) */
(function (G) {
  'use strict';
  const Cap = G.Capacitor, native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  // native plugin proxies (Capacitor core is loaded from vendor/capacitor/capacitor.js)
  const plugin = name => native ? (Cap.Plugins[name] || Cap.registerPlugin(name)) : null;
  const FS = plugin('Filesystem');
  const APP_UA = 'RetroIndiaMaps/1.1 (Android; open-source historical map viewer)';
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

  async function nativePut(url, path, directory, onProgress) {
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
    return st.size;
  }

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
    native,
    fname, parentDir, errText, ensureDir, APP_UA,
    downloads: () => LS.get('rim.downloads', {}),
    isDownloaded: id => !!S.downloads()[id],
    async download(sheet, onProgress) {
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
      LS.set('rim.downloads', d); return d[sheet.id];
    },
    async localUrl(id) {
      const d = S.downloads()[id]; if (!d) return null;
      if (urlCache[id]) return urlCache[id];
      if (native) { const r = await FS.getUri({path: 'sheets/' + d.f, directory: 'DATA'}); return urlCache[id] = Cap.convertFileSrc(r.uri); }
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
    async fetchTemp(sheet, onProgress) {
      if (!native) return sheet.u;
      const name = fname(sheet.id), path = 'view/' + name, recent = LS.get('rim.viewcache', []);
      const have = await FS.stat({path, directory: 'CACHE'}).then(st => st.size > 100000).catch(() => false);
      if (!have) await nativePut(sheet.u, path, 'CACHE', onProgress);
      const keep = [path].concat(recent.filter(x => x !== path));
      for (const old of keep.slice(6)) await FS.deleteFile({path: old, directory: 'CACHE'}).catch(() => {});
      LS.set('rim.viewcache', keep.slice(0, 6));
      const r = await FS.getUri({path, directory: 'CACHE'}); return Cap.convertFileSrc(r.uri);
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
        const t = LS.get('rim.thumbs', {}); t[url] = data; LS.set('rim.thumbs', t);
      } catch (e) {}
    },
    dropThumbs(urls) { const t = LS.get('rim.thumbs', {}); urls.forEach(u => delete t[u]); LS.set('rim.thumbs', t); },
    get: LS.get, set: LS.set, plugin,
  };
  G.RIM_STORE = S;
})(typeof window !== 'undefined' ? window : globalThis);
