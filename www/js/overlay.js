/* Retro India Maps — an old sheet laid over satellite imagery (MIT).
   The scan is cut into tiles (the desktop's Rust tile pyramid, or pieces of one downscaled image on Android), and each
   tile is bent onto the map with a CSS matrix3d, so the polyconic sheet follows the Web-Mercator map to well under a pixel.
   The collar outside the neatline is clipped away. */
(function (G) {
  'use strict';
  const GR = G.RIM_GEOREF;
  // EOxCloudless 2016 (Sentinel-2): CC BY 4.0, so pictures and videos made with the overlay can be shared freely, with credit.
  const SAT = {
    url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
    attribution: 'Satellite: EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 &amp; 2017), CC BY 4.0',
    maxNativeZoom: 15,
  };
  const KEY = 'rim.ov.';
  const load = (ST, id) => { const v = ST.get(KEY + id, null); return v && typeof v === 'object' ? v : {}; };
  const save = (ST, id, v) => ST.set(KEY + id, v);

  // Source description → uniform "levels" of tiles.
  //  tiles: {kind:'tiles', url:'…/{z}/{x}_{y}.jpg', tileSize, maxZoom, width, height}
  //  image: {kind:'image', url, width, height (full scan size), dispW, dispH (the downscaled picture), img (the decoded picture, Android)}
  function levels(src) {
    if (src.kind === 'tiles') {
      const Z = src.maxZoom;
      return {
        pick(r) { return Math.max(0, Math.min(Z, Z - Math.floor(Math.log2(Math.max(r, 1))))); },
        level(z) { const f = Math.pow(2, Z - z); return {f, ts: src.tileSize, w: Math.ceil(src.width / f), h: Math.ceil(src.height / f)}; },
        el(z, x, y, tw, th) { const i = document.createElement('img'); i.alt = ''; i.draggable = false; i.decoding = 'async'; if (!/^blob:|^data:/.test(src.url)) i.crossOrigin = 'anonymous'; i.src = src.url.replace('{z}', z).replace('{x}', x).replace('{y}', y); i.style.width = tw + 'px'; i.style.height = th + 'px'; return i; },
      };
    }
    const f = src.width / src.dispW, ts = 512;
    return {
      pick() { return 0; },
      level() { return {f, ts, w: src.dispW, h: src.dispH}; },
      // Android: a small <canvas> per tile with the cropped piece of the already decoded picture drawn into it. Android
      // WebView leaves huge (up to 4096 px) <img> elements inside matrix3d-transformed, clip-path'ed tiles unpainted until
      // a touch-drag repaints the layer; small canvases are rasterized like the basemap tiles, which show at once.
      el(z, x, y, tw, th) {
        if (src.img && src.img.naturalWidth) {
          const c = document.createElement('canvas'); c.width = tw; c.height = th; c.style.width = tw + 'px'; c.style.height = th + 'px';
          const ctx = c.getContext('2d');
          // crop in the picture's own pixels (normally the picture is exactly dispW x dispH)
          const kx = src.img.naturalWidth / src.dispW, ky = src.img.naturalHeight / src.dispH;
          if (ctx) { try { ctx.drawImage(src.img, x * ts * kx, y * ts * ky, tw * kx, th * ky, 0, 0, tw, th); } catch (e) { /* not decoded: blank tile */ } }
          return c;
        }
        // no decoded picture supplied: a real <img> (cropped by the tile box)
        const d = document.createElement('div'); d.style.width = tw + 'px'; d.style.height = th + 'px'; d.style.overflow = 'hidden';
        const i = document.createElement('img'); i.alt = ''; i.draggable = false; i.decoding = 'sync'; if (!/^blob:|^data:/.test(src.url)) i.crossOrigin = 'anonymous'; i.src = src.url;
        i.style.position = 'absolute'; i.style.left = `${-x * ts}px`; i.style.top = `${-y * ts}px`; i.style.width = `${src.dispW}px`; i.style.height = `${src.dispH}px`; i.style.maxWidth = 'none'; i.style.maxHeight = 'none';
        d.appendChild(i); return d; },
    };
  }

  function makeLayer(L) {
    return L.Layer.extend({
      initialize(src, geo, opts) { this._src = src; this._lv = levels(src); this._geo = geo; this._tiles = new Map(); L.setOptions(this, opts); },
      // Swipe: show the sheet only left of a vertical line at container x (null: whole sheet). Combined with the neatline clip.
      setSwipe(cx) { this._swipe = cx == null ? null : cx; this._clip(); },
      // Show the whole scan, collar included (detail printed past the neatline, or marking the corners by hand).
      setFull(on) { this._full = !!on; this._update(); },
      _clip() {
        if (!this._el || !this._nl || !this._map) return;
        const M = this._M || 0; let poly = (this._full ? this._sc : this._nl).map(p => [p[0] + M, p[1] + M]);
        if (this._swipe != null) {
          // the swipe line in this container's coordinates (the container sits where the view's top-left was at the last update)
          const lx = this._map.containerPointToLayerPoint([this._swipe, 0]).x - this._A.x + M;
          const out = [];
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i], b = poly[(i + 1) % poly.length], ain = a[0] <= lx, bin = b[0] <= lx;
            if (ain) out.push(a);
            if (ain !== bin) { const t = (lx - a[0]) / (b[0] - a[0]); out.push([lx, a[1] + t * (b[1] - a[1])]); }
          }
          poly = out.length >= 3 ? out : [[0, 0], [0, 0], [0, 0]];
        }
        this._el.style.clipPath = 'polygon(' + poly.map(p => p[0].toFixed(1) + 'px ' + p[1].toFixed(1) + 'px').join(',') + ')';
      },
      setGeoref(geo) { this._geo = geo; this._tiles.forEach(t => { t.key = null; }); this._update(); },
      // 2.0.0-beta.2: redraw on demand (after the viewer is laid out) without waiting for a move/zoom
      redraw() { this._update(); },
      getEvents() { return {moveend: this._update, zoomend: this._update, resize: this._update, viewreset: this._update, zoomanim: this._anim}; },
      onAdd(map) {
        this._el = L.DomUtil.create('div', 'rim-warp leaflet-zoom-animated');
        this.getPane().appendChild(this._el); this._update();
      },
      onRemove() { this._tiles.forEach(t => this._drop(t)); this._tiles.clear(); L.DomUtil.remove(this._el); this._el = null; },
      _drop(t) { if (t.el.tagName === 'CANVAS') { t.el.width = 0; t.el.height = 0; } else if (t.el.tagName === 'IMG') t.el.removeAttribute('src'); else { t.el.style.backgroundImage = ''; t.el.querySelectorAll('img').forEach(i => i.removeAttribute('src')); } t.el.remove(); },
      _anim(e) { if (!this._anchor) return; L.DomUtil.setTransform(this._el, this._map._latLngToNewLayerPoint(this._anchor, e.zoom, e.center), this._map.getZoomScale(e.zoom)); },
      _update() {
        const map = this._map, g = this._geo; if (!map || !this._el) return;
        const size = map.getSize(); this._anchor = map.containerPointToLatLng([0, 0]); const A = map.latLngToLayerPoint(this._anchor);
        L.DomUtil.setPosition(this._el, A);
        const toCP = (x, y) => { const ll = g.toLatLng(x, y); return map.latLngToContainerPoint(ll); };
        // scan pixels per screen pixel, measured at the screen centre
        const cc = map.containerPointToLatLng([size.x / 2, size.y / 2]), cpx = g.toPx(cc.lat, cc.lng);
        const p0 = toCP(cpx[0], cpx[1]), p1 = toCP(cpx[0] + 64, cpx[1]), r = 64 / Math.max(1e-6, p0.distanceTo(p1));
        const z = this._lv.pick(r * (window.devicePixelRatio > 1.5 ? 0.6 : 1)), lv = this._lv.level(z), F = lv.f * lv.ts;
        // the part of the scan on screen (with a margin), limited to the neatline
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
          const ll = map.containerPointToLatLng([size.x * (-0.15 + 1.3 * i / 4), size.y * (-0.15 + 1.3 * j / 4)]), q = g.toPx(ll.lat, ll.lng);
          x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]);
        }
        const C = this._full ? [[0, 0], [this._src.width, 0], [this._src.width, this._src.height], [0, this._src.height]] : g.corners; x0 = Math.max(x0, Math.min(...C.map(c => c[0])) - 2); y0 = Math.max(y0, Math.min(...C.map(c => c[1])) - 2);
        x1 = Math.min(x1, Math.max(...C.map(c => c[0])) + 2); y1 = Math.min(y1, Math.max(...C.map(c => c[1])) + 2);
        const want = new Set(), cols = Math.ceil(lv.w / lv.ts), rows = Math.ceil(lv.h / lv.ts);
        const tx0 = Math.max(0, Math.floor(x0 / F)), tx1 = Math.min(cols - 1, Math.floor(x1 / F)), ty0 = Math.max(0, Math.floor(y0 / F)), ty1 = Math.min(rows - 1, Math.floor(y1 / F));
        const vtx = new Map(), V = (vx, vy) => { const k = vx + ',' + vy; let p = vtx.get(k); if (!p) { const cp = map.latLngToLayerPoint(g.toLatLng(vx, vy)); p = [cp.x - A.x, cp.y - A.y]; vtx.set(k, p); } return p; };
        if (x1 > x0 && y1 > y0 && (tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 400) {
          for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
            const id = z + '/' + tx + '/' + ty; want.add(id);
            const tw = Math.min(lv.ts, lv.w - tx * lv.ts), th = Math.min(lv.ts, lv.h - ty * lv.ts);
            // corners in full-scan pixels; tiles overlap by a hair so no seams show between them
            const fx0 = tx * F, fy0 = ty * F, fx1 = fx0 + tw * lv.f, fy1 = fy0 + th * lv.f;
            const q = [V(fx0, fy0), V(fx1, fy0), V(fx1, fy1), V(fx0, fy1)], m = GR.cssQuad(tw, th, q);
            let t = this._tiles.get(id);
            if (!t) { t = {el: this._lv.el(z, tx, ty, tw, th)}; t.el.className = 'rim-wt'; this._el.appendChild(t.el); this._tiles.set(id, t); }
            if (m) t.el.style.transform = m;
          }
        }
        this._tiles.forEach((t, id) => { if (!want.has(id)) { this._drop(t); this._tiles.delete(id); } });
        // trim the collar: clip to the neatline
        this._nl = g.corners.map(c => V(c[0], c[1])); this._sc = C.map(c => V(c[0], c[1])); this._A = A;
        // Older WebKitGTK (the AppImage's) clips to the element's own box, so the container must really cover the view
        // (plus a margin for panning); the tiles are shifted back by the same margin (--m).
        const M = Math.round(Math.max(size.x, size.y) * 0.6);
        this._M = M; this._el.style.left = -M + 'px'; this._el.style.top = -M + 'px';
        this._el.style.width = (size.x + 2 * M) + 'px'; this._el.style.height = (size.y + 2 * M) + 'px'; this._el.style.setProperty('--m', M + 'px');
        this._clip();
        this._el.dataset.tiles = String(this._tiles.size); this._el.dataset.level = String(z);
      },
    });
  }

  // A small RGBA copy of the scan (about 2500 px wide) for finding the neatline. Returns {data, width, height, scale} (scale: full px per copy px).
  async function sampleImage(src, maxW) {
    maxW = maxW || 2600;
    const draw = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', {willReadFrequently: true}); paint(x); const d = x.getImageData(0, 0, w, h); c.width = c.height = 0; return d; };
    const img = url => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.decoding = 'async'; i.onload = () => ok(i); i.onerror = () => no(new Error('tile failed')); i.src = url; });
    if (src.kind === 'tiles') {
      // 1.3.3: the smallest pyramid level at least maxW wide, drawn down to maxW (a level of half the width loses the thin neatline)
      const Z = src.maxZoom; let z = Z; while (z > 0 && Math.ceil(src.width / Math.pow(2, Z - z + 1)) >= maxW) z--;
      const f = Math.pow(2, Z - z), lw = Math.ceil(src.width / f), lh = Math.ceil(src.height / f), ts = src.tileSize, cols = Math.ceil(lw / ts), rows = Math.ceil(lh / ts);
      const k = Math.min(1, maxW / lw), w = Math.round(lw * k), h = Math.round(lh * k);
      const jobs = []; for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) jobs.push([x, y]);
      const got = [];
      for (let i = 0; i < jobs.length; i += 8) got.push(...await Promise.all(jobs.slice(i, i + 8).map(([x, y]) => img(src.url.replace('{z}', z).replace('{x}', x).replace('{y}', y)).then(im => [x, y, im]))));
      const d = draw(w, h, c => { c.imageSmoothingQuality = 'high'; for (const [x, y, im] of got) c.drawImage(im, x * ts * k, y * ts * k, im.naturalWidth * k, im.naturalHeight * k); });
      got.forEach(g => { g[2].src = ''; });
      return {data: d.data, width: w, height: h, scale: f / k};
    }
    const im = await img(src.url), s = Math.min(1, maxW / im.naturalWidth), w = Math.round(im.naturalWidth * s), h = Math.round(im.naturalHeight * s);
    const d = draw(w, h, c => { c.imageSmoothingQuality = 'high'; c.drawImage(im, 0, 0, w, h); });
    return {data: d.data, width: w, height: h, scale: src.width / w};
  }

  // Where the sheet goes: corners the user marked, else the neatline found in the scan (saved), else the whole scan (no trim).
  // AMS sheets use the AMS neatline finder; Survey of India / Pakistan sheets the SoI one (deep collars, printed frame).
  // opts.sample: the scan sampler (tests); default sampleImage.
  // 1.3.3 audit: bump DET when a neatline finder changes, so scans it refused before are looked at again once.
  const DET = 4;   // 4: 2.0.0-beta.2 relaxed frame pass for combined sheets
  // four finite [x, y] corners making a convex outline with some area (stored data can be stale or damaged)
  function goodCorners(c) {
    if (!Array.isArray(c) || c.length !== 4 || !c.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) return false;
    const cr = c.map((a, i) => { const b = c[(i + 1) % 4], d = c[(i + 2) % 4]; return (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]); });
    return (cr.every(v => v > 0) || cr.every(v => v < 0));
  }
  async function place(ST, s, src, opts) {
    const sample = (opts && opts.sample) || sampleImage;
    let b = GR.sheetBounds(s);
    const saved = load(ST, s.id), soi = GR.isSoi(s);
    // 2.0.0-beta.2: bounds read from the printed corner ticks by Auto-align (kept per sheet) replace the catalogue block
    const autoBounds = Array.isArray(saved.ab) && saved.ab.length === 4 && saved.ab.every(Number.isFinite) && GR.saneBounds(saved.ab, b) ? saved.ab.slice() : null;
    if (autoBounds) b = autoBounds;
    const combined = soi && GR.isCombinedNo && (GR.isCombinedNo(s.no) || GR.isCombinedNo(s.id));
    let partialFrame = false;
    let corners = null, found = false, manual = false;
    if (goodCorners(saved.c) && saved.w > 0) {
      if (saved.m) { const f = src.width / saved.w; corners = saved.c.map(([x, y]) => [x * f, y * f]); found = manual = true; }   // marked by hand: any copy of the scan
      else if (saved.w === src.width) { corners = saved.c; found = true; }
    }
    let why = '';
    // 1.3.3 audit: a scan whose border was not found is not searched again on every open (two passes over a 4096 px copy cost
    // time and, on phones, memory). The memory is per scan size and finder version; Reset / ⌗ Corners clear it.
    const nfTag = (soi ? 'soi' : 'ams') + DET + ':' + src.width;
    if (!corners && saved.nf === nfTag) why = saved.nfWhy || 'the sheet border was not found';
    else if (!corners) {
      let ran = false;
      try {
        const detect = soi ? GR.detectSoiNeatline : GR.detectNeatline;
        const im = await sample(src); let r = detect(im, {ratio: GR.blockRatio(GR.sheetBounds(s) || b), combined}); ran = true;
        if (!r.ok && soi) {
          // 1.3.3 test2: a 2600 px copy can blur a thin neatline until the detector misses it (78 B/5 1923 Preliminary at Sevoke:
          // top neatline lost at 2600 px, found from 2800 px). Look again at up to 4096 px before giving up; the same shape/frame
          // checks decide, so a sheet that is refused stays refused. Android: the display copy at its own size; desktop (1.3.3
          // audit): the tile pyramid level of at least that width, which had no second look before.
          const big = Math.min(src.width || 0, 4096);
          if (big >= im.width * 1.05) {
            let im2 = null;
            try { im2 = await sample(src, big); const r2 = detect(im2, {ratio: GR.blockRatio(GR.sheetBounds(s) || b), combined});
              if (r2.ok) { r = r2; r.corners = r2.corners.map(([x, y]) => [x * im2.scale / im.scale, y * im2.scale / im.scale]); }
            } catch (e) { /* keep the first result */ }
            if (im2) im2.data = null;
          }
        }
        if (r.ok && goodCorners(r.corners)) { corners = r.corners.map(([x, y]) => [x * im.scale, y * im.scale]); found = true; partialFrame = !!r.partialFrame; } else why = r.why || 'unexpected shape';
        im.data = null;
      } catch (e) { why = 'could not read the scan'; }
      if (corners) { saved.c = corners.map(c => c.map(v => Math.round(v * 10) / 10)); saved.w = src.width; delete saved.m; delete saved.nf; delete saved.nfWhy; if (partialFrame) saved.pf = 1; else delete saved.pf; save(ST, s.id, saved); }
      else if (ran) { saved.nf = nfTag; saved.nfWhy = String(why).slice(0, 120); save(ST, s.id, saved); }   // not when the scan could not be read (try again)
    }
    if (!corners) corners = [[0, 0], [src.width, 0], [src.width, src.height], [0, src.height]];
    if (saved.pf && found && !manual) partialFrame = true;
    return {bounds: b, corners, found, manual, why, datum: GR.sheetDatum(s), pins: saved.pins || [], partialFrame, autoBounds: !!autoBounds, combined: !!combined, nominal: GR.sheetBounds(s)};
  }
  // The user marked the neatline's 4 corners (TL, TR, BR, BL, in scan pixels of this copy of the scan): kept per sheet.
  function saveCorners(ST, id, corners, width) { const v = load(ST, id); v.c = corners.map(c => c.map(x => Math.round(x * 10) / 10)); v.w = width; v.m = 1; save(ST, id, v); }
  // Forget marked or found corners: the next open looks for the border again.
  function clearCorners(ST, id) { const v = load(ST, id); delete v.c; delete v.w; delete v.m; delete v.nf; delete v.nfWhy; save(ST, id, v); }

  G.RIM_OVERLAY = {SAT, makeLayer, sampleImage, place, goodCorners, DET, saveCorners, clearCorners, load, save, levels};
})(typeof window !== 'undefined' ? window : globalThis);
