/* Retro India Maps — search-bar suggestions and place confirmation (2.0.0-beta, MIT)
   Keyless lookups (Wikipedia, Wikidata, OSM Nominatim, DuckDuckGo Instant Answer fallback),
   deterministic sheet resolver & link builder, and on-demand OCR pack download tracking.
   No Google or ArcGIS API keys. Never renders untrusted HTML. */
(function (G) {
  'use strict';

  const OV_RANK = { 'soi-1': 0, 'soi-h': 1, ams: 2, 'soi-q': 3, 'soi-m': 4 };
  const CATALOG_BOUNDS = { minLat: 4, maxLat: 40, minLon: 58, maxLon: 102 };

  // Strip control chars (except tab/newline), collapse excessive spaces, cap length.
  function sanitizeText(s, maxLen = 600) {
    if (s == null) return '';
    let out = String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
    out = out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (out.length > maxLen) out = out.slice(0, maxLen - 1).trimEnd() + '…';
    return out;
  }

  // Normalize a place name for duplicate matching.
  function normalizeName(s) {
    return sanitizeText(s, 120)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // ---- Pure keyless source parsers (unit-tested on recorded fixtures) ----
  function parseWikipediaSearch(json) {
    const list = json && json.query && Array.isArray(json.query.search) ? json.query.search : [];
    return list.slice(0, 6).map(item => ({
      source: 'wikipedia',
      title: sanitizeText(item.title, 140),
      snippet: sanitizeText(String(item.snippet || '').replace(/<[^>]+>/g, ''), 260),
    })).filter(x => x.title);
  }

  function parseWikipediaCoords(json) {
    const pages = json && json.query && json.query.pages ? Object.values(json.query.pages) : [];
    const out = [];
    for (const pg of pages) {
      if (!pg || pg.missing != null) continue;
      const c = Array.isArray(pg.coordinates) && pg.coordinates[0];
      const lat = c ? Number(c.lat) : NaN;
      const lon = c ? Number(c.lon) : NaN;
      out.push({
        source: 'wikipedia',
        name: sanitizeText(pg.title, 140),
        lat: Number.isFinite(lat) ? lat : null,
        lon: Number.isFinite(lon) ? lon : null,
        snippet: sanitizeText(pg.extract || '', 300),
      });
    }
    return out;
  }

  function parseWikidataSearch(json) {
    const list = json && Array.isArray(json.search) ? json.search : [];
    return list.slice(0, 6).map(x => ({
      id: sanitizeText(x.id, 20),
      label: sanitizeText(x.label, 140),
      description: sanitizeText(x.description || '', 220),
    })).filter(x => /^Q\d+$/.test(x.id));
  }

  function parseWikidataEntities(json) {
    const ents = json && json.entities ? Object.values(json.entities) : [];
    const out = [];
    for (const e of ents) {
      if (!e || !e.id) continue;
      const label = sanitizeText(e.labels && e.labels.en && e.labels.en.value || e.id, 140);
      const desc = sanitizeText(e.descriptions && e.descriptions.en && e.descriptions.en.value || '', 240);
      const aliases = (e.aliases && e.aliases.en ? e.aliases.en : []).map(a => sanitizeText(a.value, 80)).filter(Boolean).slice(0, 6);
      const p625 = e.claims && e.claims.P625 && e.claims.P625[0] && e.claims.P625[0].mainsnak && e.claims.P625[0].mainsnak.datavalue && e.claims.P625[0].mainsnak.datavalue.value;
      const lat = p625 ? Number(p625.latitude) : NaN;
      const lon = p625 ? Number(p625.longitude) : NaN;
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        out.push({ source: 'wikidata', id: e.id, name: label, aliases, lat, lon, snippet: desc });
      }
    }
    return out;
  }

  function parseNominatim(json) {
    if (!Array.isArray(json)) return [];
    return json.slice(0, 6).map(item => {
      const lat = Number(item.lat), lon = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return {
        source: 'nominatim',
        name: sanitizeText(item.name || (item.display_name || '').split(',')[0], 140),
        lat,
        lon,
        snippet: sanitizeText(item.display_name || '', 240),
      };
    }).filter(Boolean);
  }

  function parseDuckDuckGo(json) {
    if (!json || typeof json !== 'object') return [];
    const out = [];
    if (json.AbstractText) {
      out.push({
        source: 'duckduckgo',
        name: sanitizeText(json.Heading || 'Instant Answer', 140),
        snippet: sanitizeText(json.AbstractText, 320),
        lat: null,
        lon: null,
      });
    }
    const topics = Array.isArray(json.RelatedTopics) ? json.RelatedTopics : [];
    for (const t of topics.slice(0, 4)) {
      if (t && t.Text) {
        out.push({
          source: 'duckduckgo',
          name: sanitizeText(String(t.Text).split(' - ')[0], 120),
          snippet: sanitizeText(t.Text, 260),
          lat: null,
          lon: null,
        });
      }
    }
    return out;
  }

  // ---- Deterministic Sheet Resolver & Link Builder (Section 5.1 steps 5-7) ----
  function inCatalogRegion(lat, lon) {
    return Number.isFinite(lat) && Number.isFinite(lon) &&
      lat >= CATALOG_BOUNDS.minLat && lat <= CATALOG_BOUNDS.maxLat &&
      lon >= CATALOG_BOUNDS.minLon && lon <= CATALOG_BOUNDS.maxLon;
  }

  function safeSourceUrl(s) {
    if (!s) return null;
    if (s.rec && /^\d+$/.test(String(s.rec))) return 'https://zenodo.org/records/' + s.rec;
    if (typeof s.u === 'string' && /^https:\/\/(zenodo\.org|maps\.lib\.utexas\.edu)\//i.test(s.u)) return s.u;
    return null;
  }

  function resolveCandidate(cand, D, GR, opts) {
    if (!cand || !D) return null;
    const grounded = cand.grounded === true || ['gazetteer', 'wikipedia', 'wikidata', 'nominatim'].includes(cand.source);
    const lat = Number(cand.lat), lon = Number(cand.lon);
    if (!grounded || !inCatalogRegion(lat, lon)) return null;

    const covering = D.sheetsAt(lat, lon) || [];
    const canOv = s => !!(GR && typeof GR.sheetBounds === 'function' && GR.sheetBounds(s));
    const grouped = new Map();
    for (const s of covering) {
      const k = s.src + '|' + s.no;
      if (!grouped.has(k)) grouped.set(k, { src: s.src, no: s.no, name: s.name, rank: OV_RANK[s.src] ?? 9, editions: [] });
      grouped.get(k).editions.push({
        id: s.id,
        year: s.y || null,
        overlayable: canOv(s),
        links: {
          sheet: '#/sheet/' + encodeURIComponent(s.id),
          view: '#/view/' + encodeURIComponent(s.id),
          overlay: canOv(s) ? ('#/overlay/' + encodeURIComponent(s.id) + '?lat=' + lat.toFixed(6) + '&lon=' + lon.toFixed(6)) : null,
          source: safeSourceUrl(s),
        },
      });
    }
    const sheets = Array.from(grouped.values()).sort((a, b) => a.rank - b.rank || a.no.localeCompare(b.no));
    for (const g of sheets) g.editions.sort((a, b) => (a.year || 0) - (b.year || 0));

    const best = sheets.flatMap(g => g.editions.map(e => ({ g, e }))).find(x => x.e.overlayable) || null;
    return {
      name: sanitizeText(cand.name || 'Place', 140),
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      source: cand.source,
      snippet: sanitizeText(cand.snippet || '', 260),
      links: {
        at: '#/at/' + lat.toFixed(6) + ',' + lon.toFixed(6),
        bestOverlay: best ? best.e.links.overlay : null,
        bestLabel: best ? (best.g.no + (best.e.year ? ' (' + best.e.year + ')' : '')) : null,
      },
      totalSheets: covering.length,
      sheets: sheets.slice(0, (opts && opts.maxSheets) || 8),
    };
  }

  const MODEL_MANIFEST = Object.freeze([
    Object.freeze({
      id: 'ocr-ppocrv5',
      kind: 'ocr',
      label: 'PaddleOCR PP-OCRv5 Latin ONNX Pack',
      licence: 'Apache-2.0',
      approxBytes: 12693343,
      warning: 'Native ONNX Runtime pack (~12.7 MB: detector, English recogniser, dictionary) for localized spot/area text reading and auto-align.',
    }),
  ]);

  // ---- Model download progress tracking (2.0.0-beta): shared by Android (Capacitor events) and Desktop (Tauri channel) ----
  // activeDownloads[id] = { id, kind: 'download'|'verify', bytes, total, phase, fileIndex, fileCount, fileName,
  //                         speedBps, etaSec, startedAt, lastBytes, lastAt, error }
  // It lives at module level, so leaving and returning to #/about keeps showing live progress, speed and Cancel.
  const activeDownloads = Object.create(null);
  const modelErrors = Object.create(null);     // id -> last readable error (shown inline until retry/dismiss)
  const modelNotices = Object.create(null);    // id -> last verify result text
  const progressSubscribers = new Set();
  let androidProgressBound = false;
  const clock = () => Date.now();

  function notifyProgressSubscribers(id) {
    for (const cb of Array.from(progressSubscribers)) { try { cb(id, activeDownloads[id] || null); } catch (_) { /* ignore UI errors */ } }
  }

  function beginActive(id, kind, phase) {
    const t = clock();
    activeDownloads[id] = {
      id, kind, bytes: 0, total: 0, phase, fileIndex: 1, fileCount: 1, fileName: '',
      speedBps: 0, etaSec: null, startedAt: t, lastBytes: 0, lastAt: t, error: null, cancelRequested: false,
    };
    notifyProgressSubscribers(id);
    return activeDownloads[id];
  }

  /** Merge one native progress event into the active-downloads map (multiplexed by ev.id). */
  function ingestModelProgress(ev) {
    if (!ev || !ev.id) return null;
    const id = String(ev.id);
    const phase = String(ev.phase || 'downloading');
    const t = clock();
    let a = activeDownloads[id];
    if (!a) {
      // Native download still running after a page reload, or verify started natively.
      a = beginActive(id, phase === 'verifying' ? 'verify' : 'download', phase);
    }
    const bytes = Math.max(0, Number(ev.bytes) || 0);
    const total = Math.max(0, Number(ev.total) || 0);
    if (phase === 'downloading') {
      const dt = (t - a.lastAt) / 1000;
      if (bytes < a.lastBytes) { a.speedBps = 0; a.lastBytes = bytes; a.lastAt = t; }   // restarted from byte 0
      else if (dt >= 0.15) {
        const inst = (bytes - a.lastBytes) / dt;
        a.speedBps = a.speedBps > 0 ? a.speedBps * 0.7 + inst * 0.3 : inst;
        a.lastBytes = bytes; a.lastAt = t;
      }
    } else if (a.phase !== phase) {
      a.lastBytes = bytes; a.lastAt = t;
    }
    a.bytes = bytes;
    if (total > 0) a.total = total;
    a.phase = phase;
    if (ev.fileIndex != null) a.fileIndex = Number(ev.fileIndex) || 1;
    if (ev.fileCount != null) a.fileCount = Number(ev.fileCount) || 1;
    if (ev.fileName != null) a.fileName = String(ev.fileName);
    a.etaSec = a.speedBps > 0 && a.total > a.bytes ? (a.total - a.bytes) / a.speedBps : null;
    if (phase === 'done' || phase === 'cancelled' || (phase === 'error' && a.kind === 'download') || phase === 'verified') {
      // Terminal phases are reflected by modelList(); drop the live entry.
      if (phase !== 'error') delete activeDownloads[id];
    }
    notifyProgressSubscribers(id);
    return activeDownloads[id] || null;
  }

  function endActive(id) {
    if (activeDownloads[id]) { delete activeDownloads[id]; notifyProgressSubscribers(id); }
  }

  /** Subscribe once to Android ModelManager "progress" events (idempotent). */
  function bindAndroidProgress(mm) {
    if (androidProgressBound || !mm || typeof mm.addListener !== 'function') return false;
    androidProgressBound = true;
    try {
      const h = mm.addListener('progress', ev => ingestModelProgress(ev));
      if (h && typeof h.catch === 'function') h.catch(() => { androidProgressBound = false; });
    } catch (_) { androidProgressBound = false; }
    return androidProgressBound;
  }

  function subscribeModelProgress(cb) {
    if (typeof cb !== 'function') return () => {};
    progressSubscribers.add(cb);
    return () => { progressSubscribers.delete(cb); };
  }

  function errText(e) {
    const m = e && e.message ? e.message : e;
    return String(m == null ? 'unknown error' : m);
  }

  /** Adds tracked download/verify/cancel wrappers to a platform API. */
  function withDownloadTracking(api, androidMM) {
    if (androidMM) bindAndroidProgress(androidMM);
    const rawDownload = api.modelDownload;
    const rawVerify = api.modelVerify;
    const rawCancel = api.modelCancel;
    const rawDelete = api.modelDelete;
    api.modelDownload = (id, sha, cb) => {
      id = String(id);
      if (androidMM) bindAndroidProgress(androidMM);
      if (activeDownloads[id]) return Promise.reject(new Error('Download already in progress'));
      delete modelErrors[id]; delete modelNotices[id];
      beginActive(id, 'download', 'connecting');
      const onP = p => { if (p) ingestModelProgress(Object.assign({}, p, { id: p.id || id })); if (typeof cb === 'function') { try { cb(p); } catch (_) {} } };
      let pr;
      try { pr = rawDownload(id, sha || '', onP); } catch (e) { pr = Promise.reject(e); }
      return Promise.resolve(pr).then(res => { endActive(id); notifyProgressSubscribers(id); return res; }, e => {
        endActive(id);
        const msg = errText(e);
        if (/cancel/i.test(msg)) delete modelErrors[id]; else modelErrors[id] = msg;
        notifyProgressSubscribers(id);
        throw e;
      });
    };
    api.modelVerify = id => {
      id = String(id);
      if (typeof rawVerify !== 'function') return Promise.reject(new Error('Verification is not available on this platform'));
      if (activeDownloads[id]) return Promise.reject(new Error('Pack is busy; wait for the current operation to finish'));
      delete modelNotices[id];
      beginActive(id, 'verify', 'verifying');
      const onP = p => { if (p) ingestModelProgress(Object.assign({}, p, { id: p.id || id, phase: p.phase || 'verifying' })); };
      let pr;
      try { pr = rawVerify(id, onP); } catch (e) { pr = Promise.reject(e); }
      return Promise.resolve(pr).then(res => {
        endActive(id);
        if (res && res.ok) { delete modelErrors[id]; modelNotices[id] = { ok: true, text: 'SHA-256 matches the pinned upstream hash.' }; }
        else modelNotices[id] = { ok: false, text: (res && res.error) || 'SHA-256 verification failed.' };
        notifyProgressSubscribers(id);
        return res;
      }, e => { endActive(id); modelNotices[id] = { ok: false, text: errText(e) }; notifyProgressSubscribers(id); throw e; });
    };
    api.modelCancel = id => {
      id = String(id);
      if (activeDownloads[id]) { activeDownloads[id].cancelRequested = true; activeDownloads[id].phase = 'cancelling'; notifyProgressSubscribers(id); }
      return Promise.resolve(rawCancel(id));
    };
    api.modelDelete = id => Promise.resolve(rawDelete(id)).then(r => { delete modelErrors[String(id)]; delete modelNotices[String(id)]; return r; });
    api.onModelProgress = subscribeModelProgress;
    api.activeDownloads = () => activeDownloads;
    api.modelErrors = () => modelErrors;
    api.modelNotices = () => modelNotices;
    api.clearModelError = id => { delete modelErrors[String(id)]; delete modelNotices[String(id)]; };
    return api;
  }

  // ---- Formatting helpers for the Model Manager UI ----
  function formatDlBytes(b) {
    b = Number(b) || 0;
    if (b >= 1e9) return (b / 1e9).toFixed(2) + ' GB';
    if (b >= 1e6) return (b / 1e6).toFixed(1) + ' MB';
    if (b >= 1e3) return (b / 1e3).toFixed(1) + ' KB';
    return Math.round(b) + ' B';
  }
  function formatEta(sec) {
    if (sec == null || !Number.isFinite(sec) || sec < 0) return '';
    sec = Math.round(sec);
    if (sec < 60) return '~' + sec + 's left';
    const m = Math.floor(sec / 60), s = sec % 60;
    if (m < 60) return '~' + m + 'm ' + String(s).padStart(2, '0') + 's left';
    const h = Math.floor(m / 60);
    return '~' + h + 'h ' + String(m % 60).padStart(2, '0') + 'm left';
  }
  function shortSha(s) {
    s = String(s || '');
    return s.length >= 12 ? s.slice(0, 8) + '…' : s;
  }
  function shortFileLabel(name) {
    name = String(name || '');
    if (/dict/.test(name)) return 'dict';
    if (/_det/.test(name)) return 'det';
    if (/_rec/.test(name)) return 'rec';
    return name;
  }
  /** One live status line for an active download/verify entry. */
  function formatProgressLine(a) {
    if (!a) return '';
    const pct = a.total > 0 ? Math.min(100, Math.floor((a.bytes / a.total) * 100)) : 0;
    switch (a.phase) {
      case 'connecting': return 'Connecting to download server…' + (a.bytes > 0 ? ' (resuming from ' + formatDlBytes(a.bytes) + ')' : '');
      case 'verifying': return a.kind === 'verify' ? 'Verifying SHA-256 checksum of installed file(s)…' : 'Download complete — verifying SHA-256 checksum…';
      case 'cancelling': return 'Cancelling… (downloaded bytes are kept for resume)';
      case 'cancelled': return 'Cancelled';
      case 'done': return 'Done';
      case 'error': return 'Failed';
      default: {
        const parts = [];
        if (a.fileCount > 1) parts.push('File ' + a.fileIndex + '/' + a.fileCount + (a.fileName ? ' (' + shortFileLabel(a.fileName) + ')' : ''));
        parts.push('Downloading ' + formatDlBytes(a.bytes) + (a.total > 0 ? ' / ' + formatDlBytes(a.total) + ' (' + pct + '%)' : ''));
        if (a.speedBps > 0) parts.push(formatDlBytes(a.speedBps) + '/s');
        const eta = formatEta(a.etaSec);
        if (eta) parts.push(eta);
        return parts.join(' • ');
      }
    }
  }
  function progressPercent(a) {
    if (!a || !(a.total > 0)) return 0;
    return Math.max(0, Math.min(100, (a.bytes / a.total) * 100));
  }
  function isIndeterminate(a) {
    return !a || a.phase === 'connecting' || a.phase === 'verifying' || !(a.total > 0);
  }

  // Unified native bridge for Desktop (Tauri RIM_DESKTOP) and Android ARM64 (Capacitor plugins).
  function nativeApi() {
    const D = G.RIM_DESKTOP;
    const cap = G.Capacitor && G.Capacitor.Plugins;
    if (D) {
      const desktopApi = {
        platform: 'desktop',
        modelList: () => D.modelList(),
        modelDownload: (id, sha, cb) => D.modelDownload(id, sha, cb),
        modelCancel: id => D.modelCancel(id),
        modelDelete: id => D.modelDelete(id),
        modelVerify: (id, cb) => typeof D.modelVerify === 'function' ? D.modelVerify(id, cb) : Promise.reject(new Error('modelVerify unavailable')),
        ocrRecognizeImage: image => D.ocrRecognizeImage(image),
      };
      return withDownloadTracking(desktopApi, null);
    }
    if (cap && (cap.ModelManager || cap.OcrWorker)) {
      const androidApi = {
        platform: 'android',
        modelList: () => cap.ModelManager ? cap.ModelManager.list() : Promise.resolve({ packs: [], totalBytes: 0 }),
        modelDownload: (id, sha) => cap.ModelManager ? cap.ModelManager.download({ id, expectedSha256: sha || '' }) : Promise.reject(new Error('ModelManager unavailable')),
        modelCancel: id => cap.ModelManager ? cap.ModelManager.cancel({ id }) : Promise.resolve(false),
        modelDelete: id => cap.ModelManager ? cap.ModelManager.delete({ id }) : Promise.resolve(false),
        modelVerify: id => cap.ModelManager && cap.ModelManager.verify ? cap.ModelManager.verify({ id }) : Promise.reject(new Error('Verification unavailable')),
        ocrRecognizeImage: image => cap.OcrWorker ? cap.OcrWorker.recognizeImage({ image: String(image || '') }) : Promise.reject(new Error('OcrWorker unavailable')),
      };
      return withDownloadTracking(androidApi, cap.ModelManager || null);
    }
    return null;
  }

  // Proximity-aware place identity for the unified Places list (no rounding buckets, so 26.714 and 26.716 match).
  const PLACE_SUFFIX_RE = /^(?:railway )?(?:jn|jnc|junction|station|stn|halt)$/;
  function placeNamesMatch(a, b) {
    const fold = x => normalizeName(String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    const na = fold(a), nb = fold(b);
    if (!na || !nb) return null;
    if (na === nb) return 'same';
    const [sh, lo] = na.length <= nb.length ? [na, nb] : [nb, na];
    if (lo.startsWith(sh + ' ') && PLACE_SUFFIX_RE.test(lo.slice(sh.length + 1))) return 'suffix';
    return null;
  }
  function distanceKm(aLat, aLon, bLat, bLon) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (bLat - aLat) * rad, dLon = (bLon - aLon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  // Same name within ~5 km, or name + station/junction suffix within ~3 km => the same place.
  function samePlace(a, b) {
    const m = placeNamesMatch(a.name, b.name);
    if (!m) return false;
    const d = distanceKm(Number(a.lat), Number(a.lon), Number(b.lat), Number(b.lon));
    return m === 'same' ? d <= 5 : d <= 3;
  }

  // Search-Bar-First disambiguation suggestions (NO tile downloads and NO OCR scanning here!).
  // Combines instant local catalog/gazetteer + (when enabled) keyless web lookup.
  async function searchSuggestions(query, D, opts) {
    let q = '';
    try { q = sanitizeText(query, 160); } catch (_) { q = ''; }
    const o = opts || {};
    if (!q) return { query: '', suggestions: [], sourcesUsed: [] };

    const suggestions = [];
    const sourcesUsed = ['local-gazetteer'];

    const addSuggestion = c => {
      if (!c) return;
      const lat = Number(c.lat), lon = Number(c.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      if (lat < CATALOG_BOUNDS.minLat || lat > CATALOG_BOUNDS.maxLat || lon < CATALOG_BOUNDS.minLon || lon > CATALOG_BOUNDS.maxLon) return;
      const name = sanitizeText(c.name, 120);
      if (!name) return;
      const desc = sanitizeText(c.snippet || c.description || '', 260);
      // Duplicate of an already-listed place: enrich that row instead of adding another.
      const dup = suggestions.find(x => samePlace(x, { name, lat, lon }));
      if (dup) {
        if (desc && (!dup.description || (dup.source === 'gazetteer' && desc.length > dup.description.length && c.source !== 'gazetteer'))) dup.description = desc;
        if (c.source && c.source !== dup.source && !dup.alsoFrom.includes(c.source)) dup.alsoFrom.push(c.source);
        return;
      }
      const sheets = D.sheetsAt(lat, lon).slice().sort((a, b) => (OV_RANK[a.src] ?? 9) - (OV_RANK[b.src] ?? 9));
      const primary = sheets[0] || null;
      suggestions.push({
        id: normalizeName(name) + '@' + lat.toFixed(4) + ',' + lon.toFixed(4),
        name,
        subtitle: sanitizeText(c.subtitle || c.state || (primary ? primary.no + ' · ' + primary.name : ''), 140),
        description: desc,
        lat,
        lon,
        source: c.source || 'gazetteer',
        alsoFrom: [],
        placeIndex: Number.isInteger(c.placeIndex) ? c.placeIndex : null,
        sheetCount: sheets.length,
        primarySheet: primary ? { id: primary.id, no: primary.no, name: primary.name, src: primary.src, y: primary.y } : null,
        needsConfirm: true,
      });
    };

    // 1. Instant local gazetteer & stations (D.search places carry name/kind/state)
    let local = { stations: [], places: [] };
    try { local = D.search(q) || local; } catch (_) {}
    if (!Array.isArray(local.stations)) local.stations = [];
    if (!Array.isArray(local.places)) local.places = [];
    for (const p of [...local.places, ...local.stations].slice(0, 40)) {
      addSuggestion({
        name: p.name || p.n,
        subtitle: [p.kind === 'station' ? 'Railway station' : p.kind === 'historic' ? 'Historic site' : 'Place', p.state].filter(Boolean).join(' · '),
        description: p.note || p.d || '',
        lat: p.lat,
        lon: p.lon,
        source: 'gazetteer',
        placeIndex: p.i,
      });
    }

    // 3. Keyless web lookup for disambiguation when online (still zero tile downloads!).
    //    Nominatim + Wikipedia run in parallel; Wikidata + DuckDuckGo only when fewer than 3 grounded candidates.
    const webTerms = [q];
    if (o.webEnabled && typeof o.lookup === 'function') {
      // Native lookups (Android/desktop) return the response body as a JSON string (or {ok, body}); parsers expect objects.
      const tryL = async (src, term) => {
        try {
          let t = await o.lookup(src, term);
          if (t && typeof t === 'object' && typeof t.body === 'string') { if (t.ok === false) return null; t = t.body; }
          return typeof t === 'string' ? JSON.parse(t) : t;
        } catch (_) { return null; }
      };
      const addNom = nom => { for (const c of parseNominatim(nom)) { sourcesUsed.push('nominatim'); addSuggestion({ name: c.name, subtitle: 'OpenStreetMap · ' + (c.snippet || ''), snippet: c.snippet, lat: c.lat, lon: c.lon, source: 'nominatim' }); } };
      const addWiki = coords => { for (const c of parseWikipediaCoords(coords)) { sourcesUsed.push('wikipedia'); addSuggestion({ name: c.name, subtitle: 'Wikipedia', snippet: c.snippet, lat: c.lat, lon: c.lon, source: 'wikipedia' }); } };
      for (const term of webTerms) {
        const [nom, wiki] = await Promise.all([tryL('nominatim', term), tryL('wikipedia_search', term)]);
        addNom(nom);
        const wTitles = parseWikipediaSearch(wiki);
        if (wTitles.length) addWiki(await tryL('wikipedia_coords', wTitles.slice(0, 4).map(t => t.title).join('|')));
        if (suggestions.length < 3) {
          const wdIds = parseWikidataSearch(await tryL('wikidata_search', term)).slice(0, 4).map(x => x.id);
          if (wdIds.length) {
            for (const c of parseWikidataEntities(await tryL('wikidata_entities', wdIds.join('|')))) {
              sourcesUsed.push('wikidata');
              addSuggestion({ name: c.name, subtitle: 'Wikidata' + (c.snippet ? ' · ' + c.snippet : ''), snippet: c.snippet, lat: c.lat, lon: c.lon, source: 'wikidata' });
            }
          }
        }
        if (suggestions.length < 3) {
          // DuckDuckGo Instant Answer has no coordinates: use its heading as another grounded lookup term.
          const ddg = parseDuckDuckGo(await tryL('duckduckgo', term));
          if (ddg.length) {
            sourcesUsed.push('duckduckgo');
            const heading = sanitizeText(ddg[0].name || '', 100);
            if (heading && heading.toLowerCase() !== term.toLowerCase() && heading !== 'Instant Answer') {
              const [n2, w2] = await Promise.all([tryL('nominatim', heading), tryL('wikipedia_coords', heading)]);
              addNom(n2);
              addWiki(w2);
            }
          }
        }
      }
    }

    return {
      query: q,
      suggestions: suggestions.slice(0, 30),
      sourcesUsed: Array.from(new Set(sourcesUsed)),
    };
  }


  function safeRoute(h) {
    return typeof h === 'string' && /^#\/\S+$/.test(h) && h.length > 2 ? h : null;
  }
  // Guarantee every edition on the primary sheet carries usable overlay/sheet routes (overlay falls back to the sheet page).
  function normalizeSheetLinks(group) {
    const editions = (Array.isArray(group.editions) ? group.editions : []).map(e => {
      const links = Object.assign({}, e && e.links);
      const sheet = safeRoute(links.sheet) || (e && e.id != null && e.id !== '' ? '#/sheet/' + encodeURIComponent(e.id) : null);
      links.sheet = sheet;
      links.overlay = safeRoute(links.overlay) || sheet;
      return Object.assign({}, e, { links });
    }).filter(e => e.links.sheet);
    return Object.assign({}, group, { editions });
  }
  // Builds the brief confirmation summary card after the user selects a suggestion from #q.
  function buildConfirmationSummary(suggestion, D, GR) {
    if (!suggestion) return null;
    const card = resolveCandidate(suggestion, D, GR);
    if (!card) return null;
    const allSheets = D.sheetsAt(card.lat, card.lon).slice().sort((a, b) => (OV_RANK[a.src] ?? 9) - (OV_RANK[b.src] ?? 9));
    const primary = card.sheets[0] || null;
    return {
      name: card.name,
      subtitle: sanitizeText(suggestion.subtitle || '', 160),
      description: card.snippet || suggestion.description || '',
      lat: card.lat,
      lon: card.lon,
      source: card.source,
      // resolveCandidate() exposes the location link as card.links.at (there is no card.atHref).
      atHref: safeRoute(card.links && card.links.at) || ('#/at/' + card.lat.toFixed(6) + ',' + card.lon.toFixed(6)),
      primarySheet: primary ? normalizeSheetLinks(primary) : null,
      sheets: card.sheets,
      totalSheets: allSheets.length,
    };
  }

  G.RIM_SMART = Object.freeze({
    sanitizeText,
    normalizeName,
    parseWikipediaSearch,
    parseWikipediaCoords,
    parseWikidataSearch,
    parseWikidataEntities,
    parseNominatim,
    parseDuckDuckGo,
    resolveCandidate,
    MODEL_MANIFEST,
    nativeApi,
    ingestModelProgress,
    subscribeModelProgress,
    formatDlBytes,
    formatEta,
    formatProgressLine,
    progressPercent,
    isIndeterminate,
    shortSha,
    searchSuggestions,
    samePlace,
    buildConfirmationSummary,
  });
})(typeof window !== 'undefined' ? window : globalThis);
