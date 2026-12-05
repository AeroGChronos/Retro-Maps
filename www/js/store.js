/* Retro India Maps — storage: downloaded sheets, settings, alignment (MIT) */
(function (G) {
  'use strict';
  const Cap = G.Capacitor, native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  // native plugin proxies (Capacitor core is loaded from vendor/capacitor/capacitor.js)
  const plugin = name => native ? (Cap.Plugins[name] || Cap.registerPlugin(name)) : null;
  const FS = plugin('Filesystem');
  const APP_UA = 'RetroIndiaMaps/1.0 (Android; open-source historical map viewer)';
  const LS = {get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
              set: (k, v) => localStorage.setItem(k, JSON.stringify(v))};
  const fname = id => 's_' + Array.from(id).reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(16) + '_' + id.replace(/[^A-Za-z0-9]+/g, '_').slice(-60) + '.jpg';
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
    downloads: () => LS.get('rim.downloads', {}),
    isDownloaded: id => !!S.downloads()[id],
    async download(sheet, onProgress) {
      const name = fname(sheet.id);
      let bytes = 0;
      if (native) {
        let h = null;
        if (onProgress && FS.addListener) h = await FS.addListener('progress', p => onProgress(p.bytes, p.contentLength));
        try {
          const r = await FS.downloadFile({url: sheet.u, path: 'sheets/' + name, directory: 'DATA', recursive: true, progress: !!onProgress,
            headers: {'User-Agent': APP_UA, 'Accept': 'image/jpeg,image/*'}});
          const st = await FS.stat({path: 'sheets/' + name, directory: 'DATA'});
          bytes = st.size;
          // reject HTML error/challenge pages saved instead of an image (real sheets are MBs; challenge pages are a few KB)
          if (bytes < 100000) { await FS.deleteFile({path: 'sheets/' + name, directory: 'DATA'}).catch(() => {});
            throw new Error('Server did not return a map image (' + bytes + ' bytes). The source may be blocking automated downloads.'); }
        } finally { if (h) h.remove(); }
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
      else await idb('readwrite', s => s.delete(e.f));
      if (urlCache[id] && !native) URL.revokeObjectURL(urlCache[id]); delete urlCache[id];
      delete d[id]; LS.set('rim.downloads', d);
    },
    // Native only: fetch a sheet into the cache folder for viewing without saving it as an offline download.
    // The WebView never loads remote scans itself (UT Austin and, on some networks, Zenodo refuse browser user agents).
    async fetchTemp(sheet, onProgress) {
      if (!native) return sheet.u;
      const name = fname(sheet.id), path = 'view/' + name, recent = LS.get('rim.viewcache', []);
      const have = await FS.stat({path, directory: 'CACHE'}).then(st => st.size > 100000).catch(() => false);
      if (!have) {
        let h = null;
        if (onProgress && FS.addListener) h = await FS.addListener('progress', p => onProgress(p.bytes, p.contentLength));
        try { await FS.downloadFile({url: sheet.u, path, directory: 'CACHE', recursive: true, progress: !!onProgress, headers: {'User-Agent': APP_UA}}); }
        finally { if (h) h.remove(); }
        const st = await FS.stat({path, directory: 'CACHE'});
        if (st.size < 100000) { await FS.deleteFile({path, directory: 'CACHE'}).catch(() => {}); throw new Error('Server did not return a map image (' + st.size + ' bytes)'); }
      }
      const keep = [path].concat(recent.filter(x => x !== path));
      for (const old of keep.slice(6)) await FS.deleteFile({path: old, directory: 'CACHE'}).catch(() => {});   // keep the 6 most recent
      LS.set('rim.viewcache', keep.slice(0, 6));
      const r = await FS.getUri({path, directory: 'CACHE'}); return Cap.convertFileSrc(r.uri);
    },
    align: id => LS.get('rim.align', {})[id],
    setAlign(id, v) { const a = LS.get('rim.align', {}); if (v) a[id] = v; else delete a[id]; LS.set('rim.align', a); },
    get: LS.get, set: LS.set, plugin,
  };
  G.RIM_STORE = S;
})(window);
