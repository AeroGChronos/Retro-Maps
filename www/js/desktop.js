/* Retro India Maps desktop bridge (MIT). In the Tauri desktop app (Linux, Windows) this defines the small RIM_DESKTOP API
   that store.js uses; the Rust side (desktop/src/main.rs) validates every call again. Does nothing on Android or the web. */
(function (G) {
  'use strict';
  const T = G.__TAURI__ && G.__TAURI__.core;
  if (!T || typeof T.invoke !== 'function' || G.RIM_DESKTOP) return;
  const listeners = new Set();
  const emit = p => {
    const ev = {url: String(p && p.url || ''), bytes: Number(p && p.bytes) || 0, contentLength: Number(p && p.contentLength) || 0};
    for (const f of listeners) { try { f(ev); } catch (e) { /* ignore listener errors */ } }
  };
  // Commands reject with a plain string; turn it into an Error with just the reason.
  const call = async (cmd, args) => {
    try { return await T.invoke(cmd, args); }
    catch (e) { throw new Error(String(e && e.message || e)); }
  };
  const target = (directory, path) => ({directory: String(directory), path: String(path)});
  Object.defineProperty(G, 'RIM_DESKTOP', {enumerable: true, value: Object.freeze({
    platform: /Windows/.test(G.navigator.userAgent) ? 'win32' : 'linux',
    download(url, directory, path) {
      const ch = new T.Channel();
      ch.onmessage = emit;
      return call('download', Object.assign({url: String(url), onProgress: ch}, target(directory, path)));
    },
    stat: (directory, path) => call('stat', target(directory, path)),
    remove: (directory, path) => call('remove', target(directory, path)),
    fileUrl: (directory, path) => call('file_url', target(directory, path)),
    // {width, height, tileSize, maxZoom, url}: the scan cut into 256 px tiles (made on save, or now on first open)
    tiles: (directory, path) => call('tiles', target(directory, path)),
    // 1.3.2: exports. data is base64. open=true asks the system to open the file (Google Earth Pro for .kmz if installed).
    saveExport: (name, data, open) => call('save_export', {name: String(name), data: String(data), open: !!open}),
    showExports: () => call('show_exports'),
    openMapLink: url => call('open_map_link', {url: String(url)}),
    lookup: (source, query) => call('lookup', {source: String(source), query: String(query)}),
    llmLocal: (endpoint, body) => call('llm_local', {endpoint: String(endpoint), body: String(body || '')}),
    onProgress(cb) {
      if (typeof cb !== 'function') return () => {};
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  })});
})(window);
