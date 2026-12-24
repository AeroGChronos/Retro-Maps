/* Retro India Maps desktop bridge (MIT). In the Tauri desktop app (Linux, Windows) this defines the small RIM_DESKTOP API
   that store.js and smartsearch.js use; the Rust side (desktop/src/main.rs) validates every call again. Does nothing on Android or the web. */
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
    // 2.0.0-beta Phase 2: on-demand model manager, local LLM sidecar supervisor, crash-safe OCR worker supervisor
    modelList: () => call('model_list', {}),
    modelDownload(id, expectedSha256, onProgress) {
      const ch = new T.Channel();
      ch.onmessage = p => { if (typeof onProgress === 'function') { try { onProgress(p); } catch (_) {} } };
      return call('model_download', {id: String(id), expectedSha256: expectedSha256 ? String(expectedSha256) : null, onProgress: ch});
    },
    modelCancel: id => call('model_cancel', {id: String(id)}),
    modelDelete: id => call('model_delete', {id: String(id)}),
    modelVerify(id, onProgress) {
      const ch = new T.Channel();
      ch.onmessage = p => { if (typeof onProgress === 'function') { try { onProgress(p); } catch (_) {} } };
      return call('model_verify', {id: String(id), onProgress: ch});
    },
    llmStatus: () => call('llm_status', {}),
    llmStart: tier => call('llm_start', {tier: String(tier || '1.5b')}),
    llmStop: () => call('llm_stop', {}),
    llmChat: body => call('llm_chat', {body: String(body || '')}),
    ocrStatus: () => call('ocr_status', {}),
    ocrCancel: () => call('ocr_cancel', {}),
    ocrScanSheet: (sheetId, directory, path, fullW, fullH) => call('ocr_scan_sheet', Object.assign({sheetId: String(sheetId), fullW: Number(fullW) || 0, fullH: Number(fullH) || 0}, target(directory, path))),
    ocrScanArea: sheetIds => call('ocr_scan_area', {sheetIds: Array.isArray(sheetIds) ? sheetIds.map(String) : []}),
    ocrSearch: (query, sheetId, limit) => call('ocr_search', {query: String(query || ''), sheetId: sheetId ? String(sheetId) : null, limit: limit ? Number(limit) : 50}),
    ocrExportBundle: (sheetIds, filename) => call('ocr_export_bundle', {sheetIds: Array.isArray(sheetIds) ? sheetIds.map(String) : [], filename: String(filename || 'retro-india-maps.rimocr')}),
    ocrImportBundle: (filename, catalogIds) => call('ocr_import_bundle', {filename: String(filename || ''), catalogIds: Array.isArray(catalogIds) ? catalogIds.map(String) : []}),
    onProgress(cb) {
      if (typeof cb !== 'function') return () => {};
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  })});
})(window);
