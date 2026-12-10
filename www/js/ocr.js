/* Retro India Maps — find text on an old sheet (MIT).
   Each sheet is read once, in the background, in overlapping pieces at full resolution; the words and where they are (scan
   pixels) are kept in a small index on the device (IndexedDB), so searching works offline afterwards.
   Engine: PP-OCRv3 (PaddleOCR models, Apache-2.0) run by ONNX Runtime Web through eSearch-OCR (Apache-2.0), all bundled.
   Old maps are hard for OCR (small type, village dots, hatching), so the search is fuzzy and knows old spellings. */
(function (G) {
  'use strict';
  const BASE = 'vendor/ocr/';
  let engineP = null;
  function loadScript(src) {
    return new Promise((ok, no) => {
      if ([...document.scripts].some(s => s.getAttribute('src') === src)) return ok();
      const e = document.createElement('script'); e.src = src; e.onload = () => ok(); e.onerror = () => no(new Error('could not load ' + src)); document.head.appendChild(e);
    });
  }
  async function engine() {
    if (engineP) return engineP;
    engineP = (async () => {
      // WebKitGTK on Linux has no SharedArrayBuffer unless the page is cross-origin isolated; eSearch-OCR only uses the name in
      // an instanceof check, so a stub is enough (threads stay off: numThreads = 1).
      if (typeof SharedArrayBuffer === 'undefined') G.SharedArrayBuffer = function SharedArrayBuffer() {};
      await loadScript(BASE + 'ort.wasm.min.js'); await loadScript(BASE + 'esearch-ocr.js');
      const ort = G.ort, ocr = G['esearch-ocr'];
      ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL(BASE, location.href).href;
      const [dic, det, rec] = await Promise.all([
        fetch(BASE + 'models/keys.txt').then(r => r.text()),
        fetch(BASE + 'models/det.onnx').then(r => r.arrayBuffer()),
        fetch(BASE + 'models/rec.onnx').then(r => r.arrayBuffer()),
      ]);
      return ocr.init({ort, det: {input: new Uint8Array(det)}, rec: {input: new Uint8Array(rec), decodeDic: dic}});
    })().catch(e => { engineP = null; throw e; });
    return engineP;
  }

  /* ---------- index storage (IndexedDB) ---------- */
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => { const r = indexedDB.open('rim-ocr', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('idx'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return dbp;
  }
  const tx = (mode, fn) => db().then(d => new Promise((res, rej) => { const t = d.transaction('idx', mode), s = t.objectStore('idx'); const q = fn(s);
    t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }));
  const loadIndex = id => tx('readonly', s => s.get(id)).then(v => v || null).catch(() => null);
  const saveIndex = (id, v) => tx('readwrite', s => s.put(v, id)).catch(() => {});
  const dropIndex = id => tx('readwrite', s => s.delete(id)).catch(() => {});

  /* ---------- reading the scan in pieces ---------- */
  const loadImg = url => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => no(new Error('could not read a piece of the scan')); i.src = url; });
  // Pieces of about TILE full-resolution pixels, overlapping so labels cut by an edge are whole in the next piece.
  const TILE = 1280, OVER = 160;
  function pieces(W, H) {
    const xs = [], ys = [], step = TILE - OVER;
    for (let x = 0; x < W; x += step) { xs.push(Math.min(x, Math.max(0, W - TILE))); if (x + TILE >= W) break; }
    for (let y = 0; y < H; y += step) { ys.push(Math.min(y, Math.max(0, H - TILE))); if (y + TILE >= H) break; }
    const out = []; for (const y of ys) for (const x of xs) out.push({x, y, w: Math.min(TILE, W - x), h: Math.min(TILE, H - y)});
    return out;
  }
  // src: overlay source ({kind:'tiles', url, tileSize, maxZoom, width, height} or {kind:'image', url, width, height})
  async function pieceImage(src, p) {
    const c = document.createElement('canvas'); c.width = p.w; c.height = p.h; const x = c.getContext('2d', {willReadFrequently: true});
    x.fillStyle = '#fff'; x.fillRect(0, 0, p.w, p.h);
    if (src.kind === 'tiles') {
      const z = src.maxZoom, ts = src.tileSize;
      const tx0 = Math.floor(p.x / ts), tx1 = Math.floor((p.x + p.w - 1) / ts), ty0 = Math.floor(p.y / ts), ty1 = Math.floor((p.y + p.h - 1) / ts);
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
        const im = await loadImg(src.url.replace('{z}', z).replace('{x}', tx).replace('{y}', ty));
        x.drawImage(im, tx * ts - p.x, ty * ts - p.y); im.src = '';
      }
    } else {
      const im = src._img || (src._img = await loadImg(src.url));
      const k = im.naturalWidth / src.width;   // the displayed copy may be smaller than the full scan
      x.drawImage(im, p.x * k, p.y * k, p.w * k, p.h * k, 0, 0, p.w, p.h);
    }
    // Ink boost: lettering is black; coloured printing (green woods, blue rivers, red roads) is lighter in its darkest channel.
    const d = x.getImageData(0, 0, p.w, p.h), a = d.data;
    for (let i = 0; i < a.length; i += 4) {
      const mx = Math.max(a[i], a[i + 1], a[i + 2]);
      const v = mx < 70 ? 0 : mx > 190 ? 255 : Math.round((mx - 70) * 255 / 120);
      a[i] = a[i + 1] = a[i + 2] = v;
    }
    x.putImageData(d, 0, 0);
    const id = x.getImageData(0, 0, p.w, p.h);
    c.width = c.height = 0;
    return id;
  }

  /* ---------- jobs: one per sheet, in the background ---------- */
  const jobs = new Map();   // id -> job
  function status(id) { const j = jobs.get(id); return j ? {state: j.state, done: j.done, total: j.total, words: j.words.length} : null; }

  // Start (or resume) indexing. onProgress({state, done, total, words}). Returns the job.
  function start(id, src, onProgress) {
    let j = jobs.get(id);
    if (j && (j.state === 'running')) return j;
    const W = src.width, H = src.height, ps = pieces(W, H);
    j = j && j.state === 'cancelled' ? j : {id, state: 'running', done: 0, total: ps.length, words: [], cancel: false, listeners: new Set()};
    j.state = 'running'; j.cancel = false; j.total = ps.length;
    if (onProgress) j.listeners.add(onProgress);
    const emit = () => j.listeners.forEach(f => { try { f({state: j.state, done: j.done, total: j.total, words: j.words.length}); } catch (e) {} });
    jobs.set(id, j);
    j.promise = (async () => {
      const saved = await loadIndex(id);
      if (saved && saved.complete && saved.w === W) { j.words = saved.words; j.done = j.total; j.state = 'done'; emit(); return j; }
      if (saved && saved.w === W && Array.isArray(saved.pieces)) { j.words = saved.words || []; j.doneSet = new Set(saved.pieces); } else j.doneSet = new Set();
      const eng = await engine();
      for (let i = 0; i < ps.length; i++) {
        if (j.cancel) break;
        if (j.doneSet.has(i)) { j.done = Math.max(j.done, j.doneSet.size); continue; }
        const p = ps[i];
        let res;
        try { const img = await pieceImage(src, p); res = await eng.ocr(img); }
        catch (e) { j.error = String(e && e.message || e); continue; }
        for (const s of (res && res.src) || []) {
          const text = String(s.text || '').trim(); if (!text || (s.mean != null && s.mean < 0.45)) continue;
          const xs = s.box.map(q => q[0] + p.x), ys = s.box.map(q => q[1] + p.y);
          const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
          // duplicates from the overlap: same text in nearly the same place
          if (j.words.some(w => w.t === text && Math.abs((w.b[0] + w.b[2]) / 2 - (x0 + x1) / 2) < 30 && Math.abs((w.b[1] + w.b[3]) / 2 - (y0 + y1) / 2) < 30)) continue;
          j.words.push({t: text, b: [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)], c: Math.round((s.mean || 0) * 100) / 100});
        }
        j.doneSet.add(i); j.done = j.doneSet.size; emit();
        if (j.done % 3 === 0) await saveIndex(id, {w: W, h: H, words: j.words, pieces: [...j.doneSet], complete: false});
        await new Promise(r => setTimeout(r, 0));
      }
      const complete = !j.cancel && j.doneSet.size === ps.length;
      j.state = j.cancel ? 'cancelled' : complete ? 'done' : 'partial';
      await saveIndex(id, {w: W, h: H, words: j.words, pieces: [...j.doneSet], complete});
      emit();
      return j;
    })().catch(e => { j.state = 'error'; j.error = String(e && e.message || e); emit(); return j; });
    return j;
  }
  function cancel(id) { const j = jobs.get(id); if (j && j.state === 'running') j.cancel = true; }
  async function indexOf(id) { const j = jobs.get(id); if (j && j.words.length) return {words: j.words, complete: j.state === 'done'}; return loadIndex(id); }

  /* ---------- matching: fuzzy + old spellings ---------- */
  const OLD = [
    ['pore', 'pur'], ['poor', 'pur'], ['poora', 'pur'], ['puram', 'pur'],
    ['gaon', 'gaun'], ['gram', 'gaon'],
    ['cawn', 'kan'], ['cal', 'kol'], ['bomb', 'mumb'], ['madr', 'chenn'], ['bangal', 'bengal'],
    ['oo', 'u'], ['ee', 'i'], ['aa', 'a'],
    ['v', 'b'], ['w', 'v'], ['sh', 's'], ['th', 't'], ['dh', 'd'], ['kh', 'k'], ['gh', 'g'], ['bh', 'b'], ['ph', 'f'], ['chh', 'ch'],
    ['z', 'j'], ['y', 'i'],
  ];
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  function oldForm(s) { let t = norm(s); for (const [a, b] of OLD) t = t.split(a).join(b); return t.replace(/(.)\1+/g, '$1'); }
  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({length: b.length + 1}, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let rowMin = i;
      for (let k = 1; k <= b.length; k++) { cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1)); rowMin = Math.min(rowMin, cur[k]); }
      if (rowMin > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  // Score 0..1 of a query against an OCR line (which may hold several words, e.g. "SyedpurManikhola").
  function score(q, t) {
    const a = norm(q), b = norm(t); if (!a || !b) return 0;
    if (b.includes(a)) return 1;
    const ao = oldForm(q), bo = oldForm(t);
    if (ao.length >= 3 && bo.includes(ao)) return 0.95;
    const tol = a.length <= 4 ? 1 : a.length <= 7 ? 2 : 3;
    // compare with windows of the line about as long as the query
    let best = 0;
    for (const [x, y] of [[a, b], [ao, bo]]) {
      for (let len = Math.max(1, x.length - 1); len <= x.length + 2; len++) {
        for (let i = 0; i + len <= y.length + 1 && i < y.length; i++) {
          const w = y.substr(i, len), d = lev(x, w, tol);
          if (d <= tol) best = Math.max(best, 1 - d / (Math.max(x.length, 1) + 1) - 0.05);
        }
      }
    }
    return best;
  }
  function search(words, q, limit = 50) {
    const out = [];
    for (const w of words || []) { const s = score(q, w.t); if (s >= 0.6) out.push(Object.assign({score: s}, w)); }
    out.sort((a, b) => b.score - a.score || b.c - a.c);
    return out.slice(0, limit);
  }

  G.RIM_OCR = {engine, start, cancel, status, indexOf, loadIndex, dropIndex, search, score, norm, oldForm, pieces};
})(typeof window !== 'undefined' ? window : globalThis);
