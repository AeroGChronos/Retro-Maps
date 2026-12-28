/* Retro India Maps — viewer & overlay tools (MIT):
   base map switch (street/satellite), flicker, live center-crosshair coordinate readout with accuracy,
   desktop right-click (crosshair actions) & middle-click / touch long-press (coordinate menu),
   go-to-coordinates, saved finds with export, Open in Google Earth (KMZ), GPS dot, focus cycling,
   drag-and-select text inspect with FIBIwiki & district/state web search, and distance calculator pencil tool. */
(function (G) {
  'use strict';
  const C = G.RIM_COORDS, EX = G.RIM_EXPORT, BM = G.RIM_BASEMAP, ST = G.RIM_STORE, GEO = G.RIM_GEO;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

  /* ---------- saved finds (stored on the device) ---------- */
  const finds = {
    all: () => { const a = ST.get('rim.finds', []); return Array.isArray(a) ? a : []; },
    add(f) { const a = finds.all(); f.id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); f.at = new Date().toISOString(); a.unshift(f); ST.set('rim.finds', a); return f; },
    update(id, patch) { const a = finds.all().map(f => f.id === id ? Object.assign({}, f, patch) : f); ST.set('rim.finds', a); },
    remove(id) { ST.set('rim.finds', finds.all().filter(f => f.id !== id)); },
  };

  /* ---------- files: save/share an export on each platform ---------- */
  const b64 = async blob => { const u8 = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const safeName = s => String(s || 'export').replace(/[^A-Za-z0-9_\- ()]+/g, '_').replace(/_+/g, '_').slice(0, 80) || 'export';
  async function saveExport(name, blob, open) {
    const DK = G.RIM_DESKTOP;
    if (DK && DK.saveExport) {
      const r = await DK.saveExport(name, await b64(blob), !!open);
      return {where: r.path, opened: !!r.opened, desktop: true};
    }
    const FS = ST.native ? ST.plugin('Filesystem') : null;
    if (FS) {
      await FS.writeFile({path: 'exports/' + name, directory: 'DATA', data: await b64(blob), recursive: true});
      const P = ST.plugin('RimExport'); let opened = false;
      if (open && P) { try { opened = !!(await P.open({name})).opened; } catch (e) { opened = false; } }
      return {where: 'exports/' + name, opened, android: true, name};
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    return {where: name, opened: false, web: true};
  }
  async function shareExport(name) { const P = ST.native ? ST.plugin('RimExport') : null; if (P) { try { await P.share({name}); return true; } catch (e) { return false; } } return false; }

  async function openInMaps(lat, lon, toast) {
    const android = ST.native && !ST.desktop;
    const url = android ? C.geoUri(lat, lon) : C.gmapsUrl(lat, lon);
    try {
      if (ST.desktop && G.RIM_DESKTOP && G.RIM_DESKTOP.openMapLink) { await G.RIM_DESKTOP.openMapLink(url); return; }
      if (android) { const P = ST.plugin('RimExport'); if (P) { const r = await P.openGeo({uri: url}); if (!r.opened) toast('No map app on this phone can open this spot. Use Copy instead.'); return; } }
      G.open(url, '_blank', 'noopener');
    } catch (e) { toast('Could not open a map app: ' + (e && e.message || e)); }
  }

  /* ---------- District & state lookup (native Nominatim reverse + gazetteer fallback) ---------- */
  const regionCache = new Map();
  function parseNominatimAddress(addr) {
    if (!addr || typeof addr !== 'object') return { district: '', state: '' };
    const district = String(addr.state_district || addr.county || addr.district || addr.city_district || addr.city || '').trim().replace(/\s+district$/i, '');
    const state = String(addr.state || addr.region || '').trim();
    return { district, state };
  }
  function gazetteerDistrictState(lat, lon, D) {
    if (!D || typeof D.nearby !== 'function' || !Number.isFinite(lat) || !Number.isFinite(lon)) return { district: '', state: '', source: 'none' };
    const near = D.nearby(lat, lon, 8, -1, 100);
    let best = null;
    for (const item of near) {
      const p = item && item.p;
      if (!p) continue;
      if (p.district && p.state) { best = { district: p.district, state: p.state, source: 'gazetteer' }; break; }
      if (!best && (p.district || p.state)) best = { district: p.district || '', state: p.state || '', source: 'gazetteer' };
    }
    return best || { district: '', state: '', source: 'none' };
  }
  function nativeReverseLookup() {
    const DK = G.RIM_DESKTOP;
    if (DK && typeof DK.lookup === 'function') return q => Promise.resolve(DK.lookup('nominatim_reverse', q)).then(r => (r && typeof r === 'object') ? r.body : r);
    const cap = G.Capacitor && G.Capacitor.Plugins;
    if (cap && cap.Lookup && typeof cap.Lookup.fetch === 'function') {
      return q => cap.Lookup.fetch({ source: 'nominatim_reverse', query: q }).then(r => {
        if (r && r.ok === false) throw new Error(r.error || 'reverse lookup failed');
        return r && typeof r === 'object' ? r.body : r;
      });
    }
    return null;
  }
  async function lookupDistrictState(lat, lon, D, opts) {
    const fallback = gazetteerDistrictState(lat, lon, D);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return fallback;
    const key = lat.toFixed(2) + ',' + lon.toFixed(2);
    if (regionCache.has(key)) return regionCache.get(key);
    const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    const fn = (opts && typeof opts.reverseLookup === 'function') ? opts.reverseLookup : nativeReverseLookup();
    if (online && fn) {
      try {
        const raw = await fn(lat.toFixed(5) + ',' + lon.toFixed(5));
        const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const parsed = parseNominatimAddress(data && data.address);
        if (parsed.district || parsed.state) {
          const out = { district: parsed.district || fallback.district, state: parsed.state || fallback.state, source: 'nominatim' };
          regionCache.set(key, out);
          return out;
        }
      } catch (_) { /* fall back to gazetteer */ }
    }
    if (fallback.district || fallback.state) regionCache.set(key, fallback);
    return fallback;
  }

  /* ---------- Distance calculator pure helpers ---------- */
  function haversineKm(a1, o1, a2, o2) {
    if (GEO && typeof GEO.km === 'function') return GEO.km(a1, o1, a2, o2);
    const R = 6371, dLat = (a2 - a1) * Math.PI / 180, dLon = (o2 - o1) * Math.PI / 180;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a1 * Math.PI / 180) * Math.cos(a2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function polylineDistanceKm(points, toLatLng) {
    if (!Array.isArray(points) || points.length < 2 || typeof toLatLng !== 'function') return null;
    const lls = [];
    for (const p of points) {
      const ll = toLatLng(p);
      if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return null;
      lls.push(ll);
    }
    let total = 0;
    for (let i = 1; i < lls.length; i++) total += haversineKm(lls[i - 1][0], lls[i - 1][1], lls[i][0], lls[i][1]);
    const direct = haversineKm(lls[0][0], lls[0][1], lls[lls.length - 1][0], lls[lls.length - 1][1]);
    return { km: total, directKm: direct };
  }
  function formatDistance(km) {
    if (!Number.isFinite(km) || km < 0) return '0 m';
    const mi = km * 0.621371;
    if (km < 1) return Math.round(km * 1000) + ' m (' + (mi < 0.1 ? Math.round(mi * 5280) + ' ft' : mi.toFixed(2) + ' mi') + ')';
    const kStr = km < 10 ? km.toFixed(2) : km < 100 ? km.toFixed(1) : Math.round(km).toLocaleString('en-US');
    const mStr = mi < 10 ? mi.toFixed(2) : mi < 100 ? mi.toFixed(1) : Math.round(mi).toLocaleString('en-US');
    return kStr + ' km (' + mStr + ' mi)';
  }

  /* ---------- attach to an open overlay ---------- */
  function attach(ctx) {
    const map = ctx.map, toast = ctx.toast, s = ctx.sheet;
    const cleanups = [];
    const on = (el, ev, fn, opts) => { el.addEventListener(ev, fn, opts); cleanups.push(() => el.removeEventListener(ev, fn, opts)); };
    const fmtPref = () => ST.get('rim.coordfmt', 'dec') === 'dms' ? 'dms' : 'dec';
    $('#toolBar').classList.remove('hidden'); $('#coordBox').classList.remove('hidden');

    /* ----- base map: street (default) or satellite ----- */
    let base = ST.get('rim.base', 'street') === 'sat' ? 'sat' : 'street', baseLayer = null, baseSeq = 0;
    const satLayer = BM.satelliteLayer(L);
    async function setBase(kind) {
      base = kind; ST.set('rim.base', kind);
      $('#bmStreet').classList.toggle('on', kind === 'street'); $('#bmSat').classList.toggle('on', kind === 'sat');
      const my = ++baseSeq;
      if (baseLayer) { map.removeLayer(baseLayer); baseLayer = null; }
      const ready = () => { if (my === baseSeq && typeof ctx.onBaseReady === 'function') { try { ctx.onBaseReady(kind); } catch (e) { /* viewer closed */ } } };
      if (kind === 'sat') { baseLayer = satLayer.addTo(map); ready(); return; }
      try {
        const l = await BM.streetLayer(ready); if (my !== baseSeq) return; baseLayer = l.addTo(map);
        ready();
        setTimeout(ready, 250);
        setTimeout(ready, 700);
      }
      catch (e) { if (my === baseSeq) { toast('Street map unavailable (' + (e && e.message || e) + '). Showing satellite.'); setBase('sat'); } }
    }
    $('#bmStreet').onclick = () => setBase('street'); $('#bmSat').onclick = () => setBase('sat');
    setBase(base);

    /* ----- flicker ----- */
    let flick = null;
    function setFlicker(onFlag) {
      if (flick) { clearInterval(flick); flick = null; ctx.pane.style.visibility = ''; }
      if (onFlag) { let vis = true; flick = setInterval(() => { vis = !vis; ctx.pane.style.visibility = vis ? '' : 'hidden'; }, 600); }
      $('#ovFlick').classList.toggle('on', !!flick);
    }
    $('#ovFlick').onclick = () => setFlicker(!flick);

    /* ----- placement error estimate ----- */
    function sheetErr() { const n = ctx.pins(), b = ctx.baseErr || 300; return n >= 3 ? Math.min(60, b) : n >= 1 ? Math.min(120, b) : b; }

    /* ----- single center crosshair & coordinate readout (desktop + touch) ----- */
    const isMouse = () => document.body.dataset.input === 'mouse';
    const llOf = c => ({lat: c.lat, lon: c.lng});
    let cur = null;
    function crosshairLL() {
      const mr = map.getContainer().getBoundingClientRect(), xr = $('#xhair').getBoundingClientRect();
      if (!xr.width || !xr.height) return llOf(map.getCenter());
      return llOf(map.containerPointToLatLng([xr.left + xr.width / 2 - mr.left, xr.top + xr.height / 2 - mr.top]));
    }
    function accuracyText() {
      const parts = ['sheet ±' + C.fmtM(sheetErr())];
      if (gps.pos) parts.push('GPS ±' + C.fmtM(gps.pos.acc));
      const comb = Math.hypot(sheetErr(), gps.pos ? gps.pos.acc : 0);
      return '(' + parts.join(', ') + (gps.pos ? '; together ±' + C.fmtM(comb) : '') + ')';
    }
    function paintCoord() {
      const xh = $('#xhair');
      if (xh) xh.classList.remove('hidden');
      if (!cur) cur = crosshairLL();
      $('#coordTxt').textContent = C.format(cur.lat, cur.lon, fmtPref());
      $('#coordAcc').textContent = accuracyText();
      $('#coordFmt').textContent = fmtPref() === 'dms' ? 'Decimal' : 'DMS';
    }
    // Moving the mouse never moves the map or the coordinate readout: readout tracks the center crosshair on pan/zoom.
    const centre = () => { cur = crosshairLL(); paintCoord(); };
    const syncSize = () => {
      const sz = map.getSize(), el = map.getContainer();
      if (Math.abs(sz.x - el.clientWidth) > 0.5 || Math.abs(sz.y - el.clientHeight) > 0.5) map.invalidateSize({animate: false, pan: false});
      centre();
    };
    map.on('move', centre); map.on('moveend', centre);
    cleanups.push(() => { map.off('move', centre); map.off('moveend', centre); });
    $('#coordFmt').onclick = () => { ST.set('rim.coordfmt', fmtPref() === 'dms' ? 'dec' : 'dms'); paintCoord(); };
    async function copyText(t) { try { await navigator.clipboard.writeText(t); toast('Copied ' + t); } catch (e) { toast(t); } }
    $('#coordCopy').onclick = () => cur && copyText(C.format(cur.lat, cur.lon, fmtPref()));
    $('#coordOpen').onclick = () => cur && openInMaps(cur.lat, cur.lon, toast);
    $('#coordSave').onclick = () => cur && saveFindDialog(cur.lat, cur.lon);

    /* ----- context menus:
       Desktop right-click: actions requiring the center crosshair over a spot.
       Desktop middle-click / Android touch long-press: coordinate menu at the clicked/touched spot. ----- */
    function openCtxMenu(x, y, items) {
      const ctxEl = $('#ctx');
      ctxEl.innerHTML = items.map((it, i) => `<button role="menuitem" data-mi="${i}">${esc(it[0])}</button>`).join('');
      ctxEl.classList.remove('hidden');
      const w = ctxEl.offsetWidth, h = ctxEl.offsetHeight;
      ctxEl.style.left = Math.max(4, Math.min(x, G.innerWidth - w - 4)) + 'px';
      ctxEl.style.top = Math.max(4, Math.min(y, G.innerHeight - h - 4)) + 'px';
      ctxEl.onclick = ev => { const b = ev.target.closest('[data-mi]'); if (!b) return; ctxEl.classList.add('hidden'); items[+b.dataset.mi][1](); };
    }
    function showSpotMenu(x, y, ll) {
      openCtxMenu(x, y, [
        ['Copy ' + C.decimal(ll.lat, ll.lng), () => copyText(C.decimal(ll.lat, ll.lng))],
        ['Copy ' + C.dms(ll.lat, ll.lng), () => copyText(C.dms(ll.lat, ll.lng))],
        [ST.native && !ST.desktop ? 'Open in a map app…' : 'Open in Google Maps', () => openInMaps(ll.lat, ll.lng, toast)],
        ['📌 Save as a find…', () => saveFindDialog(ll.lat, ll.lng)],
      ]);
    }
    function showCrosshairMenu(x, y) {
      const ch = crosshairLL();
      const items = [
        ['📌 Drop pin / Save find at crosshair…', () => saveFindDialog(ch.lat, ch.lon)],
        ['Copy crosshair ' + C.decimal(ch.lat, ch.lon), () => copyText(C.decimal(ch.lat, ch.lon))],
        ['Copy crosshair ' + C.dms(ch.lat, ch.lon), () => copyText(C.dms(ch.lat, ch.lon))],
        [ST.native && !ST.desktop ? 'Open crosshair in a map app…' : 'Open crosshair in Google Maps', () => openInMaps(ch.lat, ch.lon, toast)],
      ];
      if (typeof ctx.onPinAlign === 'function') items.splice(1, 0, ['📍 Pin alignment at crosshair', () => ctx.onPinAlign()]);
      items.push(['Go to coordinates…', () => gotoPanel()]);
      openCtxMenu(x, y, items);
    }
    map.on('contextmenu', e => {
      if (e.originalEvent) e.originalEvent.preventDefault();
      const x = e.originalEvent ? e.originalEvent.clientX : G.innerWidth / 2;
      const y = e.originalEvent ? e.originalEvent.clientY : G.innerHeight / 2;
      if (isMouse()) showCrosshairMenu(x, y);
      else showSpotMenu(x, y, e.latlng);
    });
    const mc = map.getContainer();
    // Desktop middle-click opens the press-and-hold coordinate menu at the clicked spot
    const onMidDown = e => {
      if (e.button !== 1) return;
      if (e.target && e.target.closest && e.target.closest('.panel,.ovmenu,.coordbox,.vdpad,.measure-bar,#ctx')) return;
      e.preventDefault();
      const ll = map.mouseEventToLatLng(e);
      showSpotMenu(e.clientX, e.clientY, ll);
    };
    on(mc, 'mousedown', onMidDown);
    // Touch long-press (Android / touch) preserved
    let lp = null;
    const lpStart = e => { if (e.touches && e.touches.length === 1) { const t = e.touches[0]; lp = {x: t.clientX, y: t.clientY, timer: setTimeout(() => { const ll = map.mouseEventToLatLng({clientX: t.clientX, clientY: t.clientY}); showSpotMenu(t.clientX, t.clientY, ll); lp = null; }, 600)}; } };
    const lpMove = e => { if (lp && e.touches[0] && Math.hypot(e.touches[0].clientX - lp.x, e.touches[0].clientY - lp.y) > 12) { clearTimeout(lp.timer); lp = null; } };
    const lpEnd = () => { if (lp) { clearTimeout(lp.timer); lp = null; } };
    on(mc, 'touchstart', lpStart, {passive: true}); on(mc, 'touchmove', lpMove, {passive: true}); on(mc, 'touchend', lpEnd); on(mc, 'touchcancel', lpEnd);
    cleanups.push(lpEnd);

    /* ----- panels & menus ----- */
    const panels = ['gotoPanel', 'findsPanel', 'earthPanel', 'inspectPanel', 'helpPanel'];
    const menus = ['compareMenu', 'alignMenu', 'exportMenu', 'sheetMenu'];
    function closeMenus(except) {
      let closed = false;
      menus.forEach(id => {
        const el = $('#' + id);
        if (el && id !== except && !el.classList.contains('hidden')) { el.classList.add('hidden'); closed = true; }
      });
      [['ovCompare', 'compareMenu'], ['ovAlign', 'alignMenu'], ['ovExport', 'exportMenu']].forEach(([b, m]) => {
        const btn = $('#' + b), mel = $('#' + m);
        if (btn && mel) btn.setAttribute('aria-expanded', mel.classList.contains('hidden') ? 'false' : 'true');
      });
      return closed;
    }
    function toggleMenu(btnId, menuId) {
      const m = $('#' + menuId), b = $('#' + btnId);
      if (!m || !b) return;
      const opening = m.classList.contains('hidden');
      closeMenus();
      if (!opening) return;
      closePanels();
      m.classList.remove('hidden');
      const vr = $('#vMap').getBoundingClientRect(), br = b.getBoundingClientRect();
      m.style.left = Math.max(8, Math.min(br.left - vr.left, Math.max(8, vr.width - m.offsetWidth - 8))) + 'px';
      b.setAttribute('aria-expanded', 'true');
    }
    if ($('#ovCompare')) $('#ovCompare').onclick = () => toggleMenu('ovCompare', 'compareMenu');
    if ($('#ovAlign')) $('#ovAlign').onclick = () => toggleMenu('ovAlign', 'alignMenu');
    if ($('#ovExport')) $('#ovExport').onclick = () => toggleMenu('ovExport', 'exportMenu');
    const onDocMenu = e => {
      if (!e.target.closest('.ovmenu') && !e.target.closest('#ovCompare') && !e.target.closest('#ovAlign') && !e.target.closest('#ovExport') && !e.target.closest('#ovEra')) closeMenus();
    };
    on(document, 'click', onDocMenu);
    menus.forEach(id => {
      const el = $('#' + id);
      if (el) {
        L.DomEvent.disableClickPropagation(el);
        L.DomEvent.disableScrollPropagation(el);
        on(el, 'click', e => { e.stopPropagation(); if (e.target.closest('button')) setTimeout(() => closeMenus(), 0); });
      }
    });
    const stopMapTouch = el => {
      if (!el) return;
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
      on(el, 'touchstart', e => e.stopPropagation(), {passive: true});
      on(el, 'touchend', e => e.stopPropagation(), {passive: true});
      on(el, 'pointerdown', e => e.stopPropagation());
      on(el, 'pointerup', e => e.stopPropagation());
    };
    stopMapTouch($('#coordBox'));
    panels.forEach(id => stopMapTouch($('#' + id)));
    function closePanels(except) {
      let closed = false;
      panels.forEach(p => {
        const el = $('#' + p);
        if (el && p !== except && !el.classList.contains('hidden')) { el.classList.add('hidden'); closed = true; }
      });
      return closed;
    }
    function panel(id, title, html) {
      closePanels(id); const p = $('#' + id);
      p.innerHTML = `<h3><span>${esc(title)}</span><button class="x" aria-label="Close">×</button></h3>` + html;
      p.classList.remove('hidden'); p.querySelector('.x').onclick = () => p.classList.add('hidden');
      return p;
    }

    /* ----- go to coordinates ----- */
    let gotoMark = null;
    function gotoLL(lat, lon, zoom) {
      if (gotoMark) map.removeLayer(gotoMark);
      gotoMark = L.marker([lat, lon], {icon: L.divIcon({className: '', html: '<div class="gotoMark"></div>'}), interactive: false, keyboard: false}).addTo(map);
      map.setView([lat, lon], Math.max(map.getZoom(), zoom || 14), {animate: false});
      const mr = map.getContainer().getBoundingClientRect(), xr = $('#xhair').getBoundingClientRect(), sz = map.getSize();
      if (xr.width) { const d = [xr.left + xr.width / 2 - mr.left - sz.x / 2, xr.top + xr.height / 2 - mr.top - sz.y / 2]; if (Math.hypot(d[0], d[1]) > 0.5) map.panBy(d, {animate: false}); }
      cur = crosshairLL();
      paintCoord();
    }
    function gotoPanel() {
      const p = panel('gotoPanel', 'Go to coordinates', `<input type="text" id="gotoIn" placeholder="24.869000, 92.578000  or  24°52'08&quot;N 92°34'41&quot;E" aria-label="Coordinates">
        <div class="row2"><button class="chip pri" id="gotoBtn">Go</button><span class="hint">Decimal or degrees-minutes-seconds, WGS84.</span></div><div id="gotoErr" class="hint"></div>`);
      const inp = p.querySelector('#gotoIn'); inp.focus();
      const run = () => {
        const ll = C.parse(inp.value);
        if (!ll) { p.querySelector('#gotoErr').textContent = 'Could not read those coordinates. Try e.g. 24.869, 92.578'; return; }
        if (map.doubleClickZoom && map.doubleClickZoom.enabled()) { map.doubleClickZoom.disable(); setTimeout(() => { try { if (map && map.doubleClickZoom) map.doubleClickZoom.enable(); } catch (_) {} }, 400); }
        gotoLL(ll[0], ll[1]);
        p.classList.add('hidden');
      };
      p.querySelector('#gotoBtn').onclick = run; inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); run(); } if (e.key === 'Escape') p.classList.add('hidden'); };
    }
    if ($('#coordGoto')) $('#coordGoto').onclick = gotoPanel;

    /* ----- saved finds ----- */
    const findLayer = L.layerGroup().addTo(map);
    function drawFinds() {
      findLayer.clearLayers();
      for (const f of finds.all()) {
        const m = L.marker([f.lat, f.lon], {icon: L.divIcon({className: '', html: '<div class="findMark"></div>'}), title: f.name || 'Find', keyboard: false}).addTo(findLayer);
        m.bindTooltip(esc(f.name || 'Find'), {direction: 'top', offset: [0, -14]});
        m.on('click', () => findsPanel(f.id));
      }
    }
    function saveFindDialog(lat, lon, preName, preNote) {
      const p = panel('findsPanel', 'Save a find', `<div class="hint">${esc(C.decimal(lat, lon))} · ${esc(C.dms(lat, lon))}</div>
        <div class="row2"><input type="text" id="findName" placeholder="Name (e.g. old bridge piers)" aria-label="Find name" value="${esc(preName || '')}"></div>
        <div class="row2"><textarea id="findNote" rows="3" placeholder="Note" aria-label="Note">${esc(preNote || '')}</textarea></div>
        <div class="row2"><button class="chip pri" id="findSave">Save find</button></div>`);
      p.querySelector('#findName').focus();
      p.querySelector('#findSave').onclick = () => {
        const name = p.querySelector('#findName').value.trim() || 'Find';
        finds.add({name, note: p.querySelector('#findNote').value.trim(), lat: +lat.toFixed(6), lon: +lon.toFixed(6), acc: Math.round(Math.hypot(sheetErr(), gps.pos ? gps.pos.acc : 0)), sheet: `${s.no} · ${s.name}`});
        drawFinds(); toast('Find saved on this device'); findsPanel();
      };
    }
    function findsPanel(focusId) {
      const all = finds.all();
      const p = panel('findsPanel', `Saved finds (${all.length})`, `
        <div class="row2"><span class="hint">Export all:</span><button class="mini" data-exp="kml">KML</button><button class="mini" data-exp="kmz">KMZ</button><button class="mini" data-exp="gpx">GPX</button><button class="mini" data-exp="csv">CSV</button></div>
        <div id="findList">${all.map(f => `<div class="res" data-fid="${esc(f.id)}"><b>${esc(f.name || 'Find')}</b><small>${esc(C.decimal(f.lat, f.lon))}${f.acc ? ' (±' + C.fmtM(f.acc) + ')' : ''}${f.sheet ? ' · ' + esc(f.sheet) : ''}</small>${f.note ? `<small>${esc(f.note)}</small>` : ''}
          <span class="row2"><button class="mini" data-go="${esc(f.id)}">Show</button><button class="mini" data-copy="${esc(f.id)}">Copy</button><button class="mini" data-open="${esc(f.id)}">Open in…</button><button class="mini" data-del="${esc(f.id)}">Delete</button></span></div>`).join('') || '<div class="hint">No finds yet. Press P, right-click (or long-press on touch), or use 📌 beside the coordinates.</div>'}</div>`);
      p.onclick = async e => {
        const b = e.target.closest('button'); if (!b) return;
        const byId = id => finds.all().find(f => f.id === id);
        if (b.dataset.go) { const f = byId(b.dataset.go); if (f) { gotoLL(f.lat, f.lon, 15); p.classList.add('hidden'); } }
        if (b.dataset.copy) { const f = byId(b.dataset.copy); if (f) copyText(C.format(f.lat, f.lon, fmtPref())); }
        if (b.dataset.open) { const f = byId(b.dataset.open); if (f) openInMaps(f.lat, f.lon, toast); }
        if (b.dataset.del) { finds.remove(b.dataset.del); drawFinds(); findsPanel(); }
        if (b.dataset.exp) {
          if (!all.length) return toast('No finds to export');
          const k = b.dataset.exp, stamp = new Date().toISOString().slice(0, 10);
          const blob = k === 'kml' ? new Blob([EX.findsKml(all)], {type: 'application/vnd.google-earth.kml+xml'}) : k === 'kmz' ? EX.findsKmz(all) : k === 'gpx' ? new Blob([EX.findsGpx(all)], {type: 'application/gpx+xml'}) : new Blob(['\ufeff' + EX.findsCsv(all)], {type: 'text/csv'});
          try { const r = await saveExport(`RetroIndiaMaps-finds-${stamp}.${k}`, blob, false); toast('Saved ' + r.where, 6000); if (r.android) shareExport(r.name); }
          catch (err) { toast('Could not export: ' + (err && err.message || err)); }
        }
      };
      if (focusId) { const el = p.querySelector(`[data-fid="${CSS.escape(focusId)}"]`); if (el) el.scrollIntoView({block: 'nearest'}); }
    }
    $('#ovFinds').onclick = () => findsPanel();
    drawFinds();

    /* ----- GPS dot ----- */
    const gps = {pos: null, watch: null, dot: null, circle: null, on: false};
    const Geo = ST.plugin('Geolocation');
    function paintGps() {
      if (!gps.pos) return;
      const ll = [gps.pos.lat, gps.pos.lon];
      if (!gps.dot) {
        gps.circle = L.circle(ll, {radius: gps.pos.acc || 0, color: '#1a73e8', weight: 1, fillColor: '#1a73e8', fillOpacity: 0.12, interactive: false}).addTo(map);
        gps.dot = L.marker(ll, {icon: L.divIcon({className: '', html: '<div class="gpsDot"></div>'}), interactive: false, keyboard: false, zIndexOffset: 1000}).addTo(map);
      } else { gps.dot.setLatLng(ll); gps.circle.setLatLng(ll); gps.circle.setRadius(gps.pos.acc || 0); }
    }
    function onPos(p) { gps.pos = {lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy || 0}; paintGps(); paintCoord(); }
    async function startGps() {
      gps.on = true; $('#ovGps').classList.add('on');
      const opts = {enableHighAccuracy: true, timeout: 30000, maximumAge: 5000};
      try {
        if (Geo && Geo.watchPosition) gps.watch = {cap: await Geo.watchPosition(opts, (p, err) => { if (err) gpsErr(err); else if (p) onPos(p); })};
        else if (navigator.geolocation) gps.watch = {nav: navigator.geolocation.watchPosition(onPos, gpsErr, opts)};
        else throw new Error('location is not available');
        toast('Looking for your location… The position stays on this device.', 3000);
      } catch (e) { gpsErr(e); }
    }
    function gpsErr(e) {
      const t = String(e && e.message || e || '');
      toast(/denied|permission/i.test(t) ? 'Location permission denied. Allow location for Retro India Maps to see the GPS dot.' : 'Location not available' + (ST.desktop ? ' on this computer (desktop location is often unavailable).' : '.'), 6000);
      stopGps();
    }
    function stopGps() {
      gps.on = false; $('#ovGps').classList.remove('on');
      if (gps.watch) { if (gps.watch.cap != null && Geo && Geo.clearWatch) Geo.clearWatch({id: gps.watch.cap}).catch(() => {}); if (gps.watch.nav != null) navigator.geolocation.clearWatch(gps.watch.nav); gps.watch = null; }
      if (gps.dot) { map.removeLayer(gps.dot); map.removeLayer(gps.circle); gps.dot = gps.circle = null; }
      gps.pos = null; paintCoord();
    }
    $('#ovGps').onclick = () => {
      if (gps.on) return stopGps();
      if (!ST.get('rim.gpsasked', false)) {
        ST.set('rim.gpsasked', true);
        const p = panel('gotoPanel', 'My location', `<p>Shows a “you are here” dot with an accuracy circle on the street map and on the old sheet. The app asks for location permission. Your location is used only on this device and never sent anywhere.</p><div class="row2"><button class="chip pri" id="gpsOk">Show my location</button></div>`);
        p.querySelector('#gpsOk').onclick = () => { p.classList.add('hidden'); startGps(); };
        return;
      }
      startGps();
    };

    /* ----- Focus button: cycle pinned locations, searched location, and current GPS location ----- */
    let focusIdx = -1;
    function focusTargets() {
      const targets = [];
      const b = s && Array.isArray(s.b) && s.b.length === 4 ? s.b : null;
      const onSheet = f => b && f.lat >= b[0] - 0.15 && f.lat <= b[2] + 0.15 && f.lon >= b[1] - 0.15 && f.lon <= b[3] + 0.15;
      const allFinds = finds.all();
      const orderedFinds = allFinds.filter(onSheet).concat(allFinds.filter(f => !onSheet(f)));
      for (const f of orderedFinds) {
        targets.push({ kind: 'pin', label: 'Pin: ' + (f.name || 'Find'), lat: f.lat, lon: f.lon, zoom: 15 });
      }
      const alignPins = typeof ctx.alignPins === 'function' ? ctx.alignPins() : [];
      for (let i = 0; i < alignPins.length; i++) {
        const p = alignPins[i];
        if (p && Array.isArray(p.ll) && Number.isFinite(p.ll[0]) && Number.isFinite(p.ll[1])) {
          targets.push({ kind: 'align-pin', label: 'Alignment pin #' + (i + 1), lat: p.ll[0], lon: p.ll[1], zoom: 15 });
        }
      }
      const sl = ctx.searchLoc || (ctx.jump ? { lat: ctx.jump[0], lon: ctx.jump[1], name: '' } : null);
      if (sl && Number.isFinite(sl.lat) && Number.isFinite(sl.lon)) {
        targets.push({ kind: 'search', label: sl.name ? 'Search: ' + sl.name : 'Searched location', lat: sl.lat, lon: sl.lon, zoom: 14 });
      }
      if (gps.pos && Number.isFinite(gps.pos.lat) && Number.isFinite(gps.pos.lon)) {
        targets.push({ kind: 'gps', label: 'My location', lat: gps.pos.lat, lon: gps.pos.lon, zoom: 15 });
      }
      return targets;
    }
    function cycleFocus() {
      const targets = focusTargets();
      if (!targets.length) {
        if (!gps.on) toast('No pinned, searched, or GPS locations yet. Press P (or 📌) to drop a pin, or tap ◎ Me for GPS.', 4500);
        else toast('Waiting for GPS fix… Or press P (or 📌) to drop a pin.', 3500);
        return null;
      }
      focusIdx = (focusIdx + 1) % targets.length;
      const t = targets[focusIdx];
      gotoLL(t.lat, t.lon, t.zoom);
      toast(`Focus (${focusIdx + 1}/${targets.length}): ${t.label}`, 2600);
      return t;
    }
    if ($('#ovFocus')) $('#ovFocus').onclick = cycleFocus;

    /* ----- Open in Google Earth (KMZ GroundOverlay) ----- */
    async function earthPanel() {
      const p = panel('earthPanel', 'Open in Google Earth', '<div class="hint">Preparing a KMZ of this sheet…</div>');
      try {
        const blob = await ctx.sheetImageBlob();
        const g = ctx.geo();
        const W = ctx.src.width, H = ctx.src.height;
        const quad = [[0, H], [W, H], [W, 0], [0, 0]].map(([x, y]) => { const ll = g.toLatLng(x, y); return [ll[1], ll[0]]; });
        const name = `${s.no} ${s.name}${s.y ? ' ' + s.y : ''}`;
        const kmz = await EX.sheetKmz({name: 'Retro India Maps – ' + name, description: `Old sheet ${name}, placed by Retro India Maps ${ST.VERSION} (WGS84). Placement is typically within a few hundred metres before pin fine-tuning.`, imageData: blob, quad});
        const fname = safeName(`RetroIndiaMaps-${s.no}-${s.name}`) + '.kmz';
        const r = await saveExport(fname, kmz, true);
        if (r.desktop) {
          p.innerHTML = `<h3><span>Open in Google Earth</span><button class="x" aria-label="Close">×</button></h3>
            <p>${r.opened ? 'The KMZ was saved and opened with the default app for .kmz files (Google Earth Pro if installed).' : 'The KMZ was saved.'}</p>
            <p class="hint">${esc(r.where)}</p>
            <p class="hint">If it did not open in Google Earth: open Google Earth Pro and use File → Open on this file. In Google Earth on the web: Projects → Open → Import KML file from computer.</p>
            <div class="row2"><button class="chip" id="earthFolder">Show the folder</button></div>`;
          p.querySelector('#earthFolder').onclick = () => G.RIM_DESKTOP.showExports().catch(e => toast(String(e.message || e)));
        } else if (r.android) {
          p.innerHTML = `<h3><span>Open in Google Earth</span><button class="x" aria-label="Close">×</button></h3>
            <p>${r.opened ? 'Sent to the Google Earth app.' : 'No app on this phone opens KMZ files directly.'}</p>
            <p class="hint">The file stays on this phone (${esc(r.where)}); nothing is uploaded. Use “Share / save” to send it to the Google Earth app, or save it and open it in Google Earth from Files.</p>
            <div class="row2"><button class="chip" id="earthShare">Share / save…</button>${r.opened ? '' : '<button class="chip" id="earthRetry">Try Google Earth again</button>'}</div>`;
          p.querySelector('#earthShare').onclick = () => shareExport(fname);
          const rt = p.querySelector('#earthRetry'); if (rt) rt.onclick = async () => { const P = ST.plugin('RimExport'); try { const x = await P.open({name: fname}); if (!x.opened) toast('Still no app for KMZ files. Use Share / save.'); } catch (e) { toast(String(e.message || e)); } };
        } else {
          p.innerHTML = `<h3><span>Open in Google Earth</span><button class="x">×</button></h3><p>Downloaded ${esc(fname)}. Open it in Google Earth Pro (File → Open) or import it in Google Earth on the web.</p>`;
        }
        p.querySelector('.x').onclick = () => p.classList.add('hidden');
      } catch (e) { p.innerHTML = `<h3><span>Open in Google Earth</span><button class="x">×</button></h3><p>Could not make the KMZ: ${esc(e && e.message || e)}</p>`; p.querySelector('.x').onclick = () => p.classList.add('hidden'); }
    }
    $('#ovEarth').onclick = earthPanel;

    /* ----- place-name jump ----- */
    if (ctx.jump) { gotoLL(ctx.jump[0], ctx.jump[1], 14); }
    if (G.ResizeObserver) { const ro = new ResizeObserver(() => syncSize()); ro.observe(map.getContainer()); ['#ovBar', '#toolBar', '#coordBox'].forEach(q => { const e = $(q); if (e) ro.observe(e); });
      cleanups.push(() => ro.disconnect()); }
    on(G, 'resize', syncSize); if (G.visualViewport) on(G.visualViewport, 'resize', syncSize);
    syncSize();
    centre(); paintCoord();

    return {
      destroy() {
        cleanups.forEach(f => f()); setFlicker(false); stopGps();
        $('#toolBar').classList.add('hidden'); $('#coordBox').classList.add('hidden'); $('#xhair').classList.add('hidden'); closePanels(); closeMenus();
        $('#ctx').classList.add('hidden');
        map.off('contextmenu');
      },
      flicker() { setFlicker(!flick); },
      base: () => base,
      setBase,
      toggleBase() { setBase(base === 'street' ? 'sat' : 'street'); },
      gpsOn: () => gps.on,
      cycleFocus,
      focusTargets,
      dropPinAtCrosshair() { const ch = crosshairLL(); saveFindDialog(ch.lat, ch.lon); },
      openSaveFind: (lat, lon, name, note) => saveFindDialog(lat, lon, name, note),
      closeTransient() {
        const ctxEl = $('#ctx');
        if (ctxEl && !ctxEl.classList.contains('hidden')) { ctxEl.classList.add('hidden'); return true; }
        if (closeMenus()) return true;
        if (closePanels()) return true;
        return false;
      },
      gotoLL,
      crosshairLL,
      setCoord(lat, lon) { cur = {lat, lon}; paintCoord(); },
    };
  }

  /* ----- Drag-and-Select Text Inspect (Localized Crop OCR + FIBIwiki + India Rail Info & Generic District/State Search) -----
     Single visible button enters drag-and-select mode immediately (no spot/crosshair mode, no second menu).
     Reads ONLY the user's dragged selection box. Never scans whole sheets and never falls back to a nearby place when no text is read. */
  function attachInspect(ctx) {
    const { map, sheet, mode, toast, D, getGeo, getSheetSource, onSearchTerm, onSaveFind, onOpenExternal } = ctx;
    const pixelZoom = ctx && Number.isFinite(ctx.pixelZoom) ? ctx.pixelZoom : 0;
    const panelEl = $('#inspectPanel');
    const btnEl = $('#vInspect');
    if (!panelEl || !btnEl) return { open: () => {}, close: () => {}, isActive: () => false, beginDragFromEvent: () => {}, destroy: () => {} };

    let active = false;
    let picking = false;
    let marker = null;
    let captureEl = null;
    let dragEl = null;
    let dragStart = null;
    let lastCrop = null;
    let fibisSeq = 0;
    let fibisState = null;
    let regionSeq = 0;
    const FB = () => G.RIM_FIBIS;
    const fibisEligible = () => { const F = FB(); return !!(F && typeof F.isPreIndependenceSheet === 'function' && F.isPreIndependenceSheet(sheet)); };
    const cleanups = [];

    const clearMarker = () => { if (marker) { try { map.removeLayer(marker); } catch (_) {} marker = null; } };
    const clearDragBox = () => { if (dragEl && dragEl.parentNode) dragEl.parentNode.removeChild(dragEl); dragEl = null; dragStart = null; };

    function setMapInteractive(enabled) {
      if (enabled) {
        if (map.dragging) map.dragging.enable();
        if (map.touchZoom) map.touchZoom.enable();
        if (map.doubleClickZoom) map.doubleClickZoom.enable();
        if (map.boxZoom) map.boxZoom.enable();
      } else {
        if (map.dragging) map.dragging.disable();
        if (map.touchZoom) map.touchZoom.disable();
        if (map.doubleClickZoom) map.doubleClickZoom.disable();
        if (map.boxZoom) map.boxZoom.disable();
      }
    }

    function removeCapture() {
      clearDragBox();
      if (captureEl && captureEl.parentNode) captureEl.parentNode.removeChild(captureEl);
      captureEl = null;
      setMapInteractive(true);
    }

    function captureViewportCrop(x, y, rw, rh) {
      const w = Math.max(16, rw), h = Math.max(16, rh);
      const scaleOut = Math.min(2, Math.max(1, 360 / Math.max(w, h)));
      const cw = Math.max(64, Math.min(640, Math.round(w * scaleOut)));
      const ch = Math.max(64, Math.min(480, Math.round(h * scaleOut)));
      const cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      const g = cv.getContext('2d');
      g.fillStyle = '#f8f5ec';
      g.fillRect(0, 0, cw, ch);
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';

      let drew = false;
      const srcInfo = typeof getSheetSource === 'function' ? getSheetSource() : null;

      if (srcInfo && srcInfo.kind === 'plain' && srcInfo.img && srcInfo.img.naturalWidth) {
        const im = srcInfo.img;
        const tl = map.project(map.containerPointToLatLng(L.point(x, y)), pixelZoom);
        const br = map.project(map.containerPointToLatLng(L.point(x + w, y + h)), pixelZoom);
        const kx = im.naturalWidth / (srcInfo.w || im.naturalWidth);
        const ky = im.naturalHeight / (srcInfo.h || im.naturalHeight);
        const sx0 = tl.x * kx, sy0 = tl.y * ky;
        const sx1 = br.x * kx, sy1 = br.y * ky;
        const sw = sx1 - sx0, sh = sy1 - sy0;
        if (sw > 1 && sh > 1) {
          const cx0 = Math.max(0, sx0), cy0 = Math.max(0, sy0);
          const cx1 = Math.min(im.naturalWidth, sx1), cy1 = Math.min(im.naturalHeight, sy1);
          if (cx1 > cx0 && cy1 > cy0) {
            const dx = ((cx0 - sx0) / sw) * cw;
            const dy = ((cy0 - sy0) / sh) * ch;
            const dw = ((cx1 - cx0) / sw) * cw;
            const dh = ((cy1 - cy0) / sh) * ch;
            try { g.drawImage(im, cx0, cy0, cx1 - cx0, cy1 - cy0, dx, dy, dw, dh); drew = true; } catch (_) {}
          }
        }
      }

      if (!drew && srcInfo && srcInfo.kind === 'overlay' && srcInfo.img && srcInfo.img.naturalWidth && srcInfo.geo && typeof srcInfo.geo.toPx === 'function') {
        const im = srcInfo.img;
        const geo = srcInfo.geo;
        const kx = im.naturalWidth / (srcInfo.srcW || im.naturalWidth);
        const ky = im.naturalHeight / (srcInfo.srcH || im.naturalHeight);
        const llTL = map.containerPointToLatLng(L.point(x, y));
        const llTR = map.containerPointToLatLng(L.point(x + w, y));
        const llBL = map.containerPointToLatLng(L.point(x, y + h));
        const pTL = geo.toPx(llTL.lat, llTL.lng);
        const pTR = geo.toPx(llTR.lat, llTR.lng);
        const pBL = geo.toPx(llBL.lat, llBL.lng);
        if (pTL && pTR && pBL && [pTL[0], pTL[1], pTR[0], pTR[1], pBL[0], pBL[1]].every(Number.isFinite)) {
          const x0 = pTL[0] * kx, y0 = pTL[1] * ky;
          const ux = (pTR[0] - pTL[0]) * kx / cw, uy = (pTR[1] - pTL[1]) * ky / cw;
          const vx = (pBL[0] - pTL[0]) * kx / ch, vy = (pBL[1] - pTL[1]) * ky / ch;
          const det = ux * vy - vx * uy;
          if (Math.abs(det) > 1e-8) {
            const a = vy / det, c = -vx / det;
            const b = -uy / det, d = ux / det;
            const e = -(a * x0 + c * y0);
            const f = -(b * x0 + d * y0);
            try {
              g.save();
              g.setTransform(a, b, c, d, e, f);
              g.drawImage(im, 0, 0);
              g.restore();
              drew = true;
            } catch (_) { g.restore(); }
          }
        }
      }

      if (!drew) {
        const container = map.getContainer();
        const cr = container.getBoundingClientRect();
        const els = container.querySelectorAll('canvas.rim-sheet-tile, canvas.rim-wt, .rim-warp img, .rim-warp canvas, img.leaflet-tile-loaded, img.leaflet-image-layer');
        for (const el of els) {
          if (el.closest && el.closest('.leaflet-tile-pane') && mode === 'overlay') continue;
          if (el.tagName === 'IMG' && (!el.complete || !el.naturalWidth)) continue;
          const er = el.getBoundingClientRect();
          if (er.width <= 0 || er.height <= 0) continue;
          const ex = er.left - cr.left, ey = er.top - cr.top;
          if (ex + er.width < x || ex > x + w || ey + er.height < y || ey > y + h) continue;
          const ew = el.naturalWidth || el.width, eh = el.naturalHeight || el.height;
          if (!ew || !eh) continue;
          const ix0 = Math.max(x, ex), iy0 = Math.max(y, ey);
          const ix1 = Math.min(x + w, ex + er.width), iy1 = Math.min(y + h, ey + er.height);
          if (ix1 <= ix0 || iy1 <= iy0) continue;
          const sx = ((ix0 - ex) / er.width) * ew;
          const sy = ((iy0 - ey) / er.height) * eh;
          const sw = ((ix1 - ix0) / er.width) * ew;
          const sh = ((iy1 - iy0) / er.height) * eh;
          const dx = ((ix0 - x) / w) * cw;
          const dy = ((iy0 - y) / h) * ch;
          const dw = ((ix1 - ix0) / w) * cw;
          const dh = ((iy1 - iy0) / h) * ch;
          try { g.drawImage(el, sx, sy, sw, sh, dx, dy, dw, dh); drew = true; } catch (_) {}
        }
      }

      let dataUrl = null, imageData = null;
      if (drew) {
        try { dataUrl = cv.toDataURL('image/png'); imageData = g.getImageData(0, 0, cw, ch); } catch (_) {}
      }
      return { dataUrl, imageData, drew, width: cw, height: ch };
    }

    function latLonForPoint(pt) {
      if (mode === 'overlay') {
        const ll = map.containerPointToLatLng(pt);
        return ll && isFinite(ll.lat) && isFinite(ll.lng) ? { lat: ll.lat, lon: ll.lng } : null;
      }
      if (typeof getGeo === 'function') {
        const geo = getGeo();
        if (geo && typeof geo.toLatLng === 'function') {
          const lp = map.containerPointToLatLng(pt);
          const px = map.project(lp, pixelZoom);
          const res = geo.toLatLng(px.x, px.y);
          if (res && isFinite(res[0]) && isFinite(res[1])) return { lat: res[0], lon: res[1] };
        }
      }
      return null;
    }

    function renderPickingBar() {
      picking = true;
      panelEl.classList.add('picking');
      panelEl.classList.remove('hidden');
      panelEl.innerHTML = `<div class="inspect-pick-row">
        <span class="hint">Drag a box over a printed label or symbol on the map…</span>
        <button type="button" class="x" id="insClose" aria-label="Close">×</button>
      </div>`;
      panelEl.querySelector('#insClose').onclick = close;
    }

    function renderExpandedPanel(stateHtml) {
      picking = false;
      removeCapture();
      panelEl.classList.remove('picking');
      panelEl.classList.remove('hidden');
      panelEl.innerHTML = `<h3><span>Selected map area</span><button class="x" id="insClose" aria-label="Close">×</button></h3>
        <div id="insBody">${stateHtml}</div>`;
      panelEl.querySelector('#insClose').onclick = close;
    }

    function renderConfirmation(crop) {
      fibisSeq++;
      regionSeq++;
      lastCrop = crop;
      const coordLine = crop.lat != null ? `<div class="hint">${esc(C.decimal(crop.lat, crop.lon))}</div>` : '';
      const previewHtml = crop.dataUrl
        ? `<div class="inspect-crop-wrap"><img id="insPreviewImg" src="${crop.dataUrl}" alt="Selected map area"><div><b>Area selected</b>${coordLine}<div class="hint ins-confirm-hint" style="margin-top:4px">Confirm below to run localized text &amp; symbol recognition on this selection only.</div></div></div>`
        : `<div class="inspect-crop-wrap"><div><b>Area selected</b>${coordLine}<div class="hint" style="margin-top:4px">Could not snapshot pixels from this tile, or type the label below to explain it.</div></div></div>`;
      renderExpandedPanel(`${previewHtml}
        <div class="row2">
          <button type="button" class="chip pri" id="insRun">🔍 Read &amp; explain this selection</button>
          <button type="button" class="chip" id="insRepick">Select another</button>
        </div>
        <div id="insResult"></div>`);
      const runBtn = panelEl.querySelector('#insRun');
      if (runBtn) runBtn.onclick = () => runRecognition(crop);
      const repick = panelEl.querySelector('#insRepick');
      if (repick) repick.onclick = () => { clearMarker(); lastCrop = null; startAreaMode(); };
    }

    function renderSiteLinksHtml(bestTerm, region) {
      const RES = G.RIM_RESOURCES;
      if (!RES || typeof RES.placeSiteSearchLinks !== 'function' || !bestTerm) return '';
      const links = RES.placeSiteSearchLinks(bestTerm, region);
      if (!links.length) return '';
      const native = !!(G.RIM_STORE && G.RIM_STORE.native);
      const generic = links.find(l => l.id === 'generic');
      const hintQuery = generic && generic.query ? generic.query : bestTerm;
      return `<div class="hint" style="margin-top:8px">Search in your external browser (web query: <b>${esc(hintQuery)}</b>):</div><div class="ext-links site-search">${links.map(m => `<a class="chip" data-site="${esc(m.id)}" href="${esc(/^https:\/\//i.test(m.url) ? m.url : '#')}"${native ? '' : ' target="_blank" rel="noopener"'} title="${esc(m.desc)}">${esc(m.label)} ↗</a>`).join('')}</div>`;
    }

    function renderExplanation(crop, text, ocrNote) {
      const box = panelEl.querySelector('#insResult');
      if (!box) return;
      const IDX = G.RIM_INDEX;
      const RES = G.RIM_RESOURCES;
      const exp = IDX ? IDX.explainText(text) : { abbrs: [], names: [], cleanTerms: [] };
      const cues = IDX && crop.imageData ? IDX.analyzeCropVisuals(crop.imageData) : [];

      const near = (D && crop.lat != null) ? D.nearby(crop.lat, crop.lon, 4, -1, 15) : [];
      const nameHits = (D && text.trim().length >= 3) ? (() => {
        const r = D.search(text.trim());
        return (r.stations || []).concat(r.places || []).slice(0, 4);
      })() : [];

      // Never fall back to a nearby catalogued place when no text was read from the selection.
      const bestTerm = (exp.cleanTerms && exp.cleanTerms.join(' ')) || text.trim() || '';
      const pseUrl = (RES && RES.HISTORY_SEARCH_ENABLED && bestTerm) ? RES.buildHistorySearchUrl(bestTerm) : null;
      const initRegion = crop.lat != null ? gazetteerDistrictState(crop.lat, crop.lon, D) : { district: '', state: '' };

      let h = `<div style="margin-top:8px">
        <label class="hint" for="insText" style="display:block;margin-bottom:4px">Recognized text (editable):</label>
        <div class="row2">
          <input type="text" id="insText" value="${esc(text)}" placeholder="Type or refine printed label (e.g. R.S., D.B., Gauhati)…" style="flex:1;padding:6px 10px;border-radius:10px;border:1px solid var(--input-border);background:var(--input-bg);color:var(--ink)">
          <button type="button" class="chip" id="insExplainBtn">Explain</button>
        </div>
        ${ocrNote ? `<div class="hint" style="margin-top:4px">${esc(ocrNote)}</div>` : ''}
      </div>`;

      if (exp.abbrs.length) {
        h += `<h4 style="margin:10px 0 4px;font-size:13px">Map abbreviations</h4><div class="inspect-cues">${exp.abbrs.map(a => `<div class="inspect-cue"><div><b>${esc(a.code)}</b> — ${esc(a.meaning)}<br><small>${esc(a.note)}</small></div></div>`).join('')}</div>`;
      }
      if (exp.names.length) {
        h += `<h4 style="margin:10px 0 4px;font-size:13px">Historical → Current place names</h4><div class="inspect-cues">${exp.names.map(n => `<div class="inspect-cue"><div><b>${esc(n.oldName)}</b> → <b>${esc(n.currentName)}</b> (${esc(n.region)})<br><small>${esc(n.note)}</small></div></div>`).join('')}</div>`;
      }
      if (cues.length) {
        h += `<h4 style="margin:10px 0 4px;font-size:13px">Visual map cues in this crop</h4><div class="inspect-cues">${cues.map(c => `<div class="inspect-cue">${c.symbol ? c.symbol.svg : ''}<div><b>${esc(c.symbol ? c.symbol.name : c.label)}</b><br><small>${esc(c.label)}</small></div></div>`).join('')}</div>`;
      }
      if (nameHits.length || near.length) {
        const list = nameHits.length ? nameHits.map(p => ({ p, d: null })) : near;
        h += `<h4 style="margin:10px 0 4px;font-size:13px">${nameHits.length ? 'Matching catalogued places' : 'Nearest catalogued places'}</h4><div class="inspect-cues">${list.map(x => `<a class="inspect-cue" href="#/place/${x.p.i}" style="text-decoration:none;color:inherit"><div><b>${esc(x.p.name)}</b> <small>(${esc([x.p.kind, x.p.state].filter(Boolean).join(' · '))}${x.d != null ? ' · ' + (x.d < 1 ? '<1 km' : Math.round(x.d) + ' km') : ''})</small></div></a>`).join('')}</div>`;
      }

      h += `<div class="row2" style="margin-top:8px;flex-wrap:wrap">
        ${bestTerm ? `<button type="button" class="chip" id="insSearchApp">Search “${esc(bestTerm)}”</button>` : ''}
        ${pseUrl ? `<button type="button" class="chip" id="insHistoryExt">Google History Search ↗</button>` : ''}
      </div>
      <div id="insSiteLinks">${renderSiteLinksHtml(bestTerm, initRegion)}</div>
      <div class="row2" style="margin-top:8px;flex-wrap:wrap">
        ${crop.lat != null && typeof onSaveFind === 'function' ? `<button type="button" class="chip" id="insSaveSpot">📌 Save find</button>` : ''}
      </div>`;

      if (fibisEligible()) h += '<div id="insFibis" class="fibis-box" aria-live="polite"></div>';
      box.innerHTML = h;
      if (fibisEligible()) startFibis(text);

      // Refine district/state from the underlying street map (Nominatim reverse geocode) when coordinates are known
      if (bestTerm && crop.lat != null && crop.lon != null) {
        const mySeq = ++regionSeq;
        lookupDistrictState(crop.lat, crop.lon, D).then(reg => {
          if (mySeq !== regionSeq) return;
          const host = box.querySelector('#insSiteLinks');
          if (host && (reg.district || reg.state)) host.innerHTML = renderSiteLinksHtml(bestTerm, reg);
        }).catch(() => {});
      }

      const inp = box.querySelector('#insText');
      const reBtn = box.querySelector('#insExplainBtn');
      const reExplain = () => renderExplanation(crop, inp ? inp.value : '', '');
      if (reBtn) reBtn.onclick = reExplain;
      if (inp) inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); reExplain(); } };
      const sBtn = box.querySelector('#insSearchApp');
      if (sBtn && typeof onSearchTerm === 'function') sBtn.onclick = () => { close(); onSearchTerm(bestTerm); };
      const hBtn = box.querySelector('#insHistoryExt');
      if (hBtn && pseUrl) hBtn.onclick = () => { if (typeof onOpenExternal === 'function') onOpenExternal(pseUrl); else window.open(pseUrl, '_blank', 'noopener'); };
      const svBtn = box.querySelector('#insSaveSpot');
      if (svBtn && typeof onSaveFind === 'function') svBtn.onclick = () => { close(); onSaveFind(crop.lat, crop.lon, bestTerm, 'Selected on ' + sheet.no); };
    }

    /* ----- FIBIwiki summary for names selected on pre-independence sheets ----- */
    const fibisCredit = a => {
      const F = FB();
      const blank = !(G.RIM_STORE && G.RIM_STORE.native);
      const tgt = blank ? ' target="_blank" rel="noopener"' : '';
      return '<div class="fibis-credit hint">From <a href="' + esc(a && a.url ? a.url : F.searchUrl(fibisState ? fibisState.query : '')) + '"' + tgt + '>FIBIwiki</a> · text licensed <a href="' + esc(F.LICENSE_URL) + '"' + tgt + '>' + esc(F.LICENSE) + '</a></div>';
    };

    function renderFibis() {
      const host = panelEl.querySelector('#insFibis');
      if (!host || !fibisState) return;
      const st = fibisState;
      const head = '<div class="fibis-head"><b>FIBIS</b> <span class="hint">for “' + esc(st.query) + '” on this pre-1947 sheet</span></div>';
      if (st.status === 'loading') { host.innerHTML = head + '<div class="hint">Looking up FIBIwiki…</div>'; return; }
      if (st.status === 'error') { host.innerHTML = head + '<div class="hint">Could not reach FIBIwiki (' + esc(st.error || 'network error') + '). Check your connection and tap Explain to retry.</div>'; return; }
      if (!st.results.length) { host.innerHTML = head + '<div class="hint">No FIBIwiki article found for “' + esc(st.query) + '”.</div>' + fibisCredit(null); return; }
      const cur = st.results[st.index] || st.results[0];
      const a = st.articles[cur.title];
      let h = head;
      if (st.results.length > 1) {
        const open = !!st.pickOpen;
        h += '<div class="hint fibis-pick-label">' + st.results.length + ' matching FIBIwiki articles:</div>'
          + '<div class="fibis-dd">'
          + '<button type="button" class="fibis-dd-btn" id="insFibisPick" aria-haspopup="listbox" aria-expanded="' + open + '" aria-controls="insFibisList">'
          + '<span class="fibis-dd-label">' + esc(cur.title) + '</span><span class="fibis-dd-caret" aria-hidden="true">' + (open ? '▴' : '▾') + '</span></button>'
          + (open ? '<div class="fibis-dd-list" id="insFibisList" role="listbox" aria-label="Matching FIBIwiki articles">'
            + st.results.map((r, i) => '<button type="button" class="fibis-dd-item' + (i === st.index ? ' sel' : '') + '" role="option" aria-selected="' + (i === st.index) + '" data-i="' + i + '">' + esc(r.title) + '</button>').join('')
            + '</div>' : '')
          + '</div>';
      }
      if (st.articleStatus === 'loading') h += '<div class="hint">Loading “' + esc(cur.title) + '”…</div>';
      else if (st.articleStatus === 'error') h += '<div class="hint">Could not load “' + esc(cur.title) + '” from FIBIwiki (' + esc(st.error || 'network error') + ').</div>';
      else if (a) {
        h += '<div class="fibis-summary"><div class="fibis-title">' + esc(a.title) + '</div><p class="fibis-text">' + esc(a.summary || 'This FIBIwiki article has no opening text; open it to read the full page.') + '</p>'
          + '<div class="row2" style="flex-wrap:wrap"><button type="button" class="chip" id="insFibisOpen">📖 Open full article</button></div>' + fibisCredit(a) + '</div>';
      }
      host.innerHTML = h;
      const pick = host.querySelector('#insFibisPick');
      if (pick) pick.onclick = () => { st.pickOpen = !st.pickOpen; renderFibis(); const b = panelEl.querySelector('#insFibisPick'); if (b) b.focus({ preventScroll: true }); };
      host.querySelectorAll('.fibis-dd-item').forEach(b => { b.onclick = () => { st.pickOpen = false; selectFibisArticle(+b.dataset.i); }; });
      const list = host.querySelector('#insFibisList');
      if (list) list.onkeydown = e => { if (e.key === 'Escape') { st.pickOpen = false; renderFibis(); } };
      const ob = host.querySelector('#insFibisOpen');
      if (ob && a) ob.onclick = () => openFibisArticle(a);
    }

    async function selectFibisArticle(i) {
      const st = fibisState;
      if (!st || !st.results[i]) return;
      st.index = i;
      const cur = st.results[i];
      if (st.articles[cur.title]) { st.articleStatus = 'ready'; renderFibis(); return; }
      const seq = fibisSeq;
      st.articleStatus = 'loading';
      renderFibis();
      try {
        const a = await FB().article(cur.title);
        if (seq !== fibisSeq || fibisState !== st) return;
        st.articles[cur.title] = a;
        st.articleStatus = 'ready';
      } catch (e) {
        if (seq !== fibisSeq || fibisState !== st) return;
        st.articleStatus = 'error';
        st.error = (e && e.message) || String(e);
      }
      renderFibis();
    }

    async function startFibis(text) {
      const seq = ++fibisSeq;
      const q = String(text || '').trim().replace(/\s+/g, ' ');
      if (!q) { fibisState = null; const host = panelEl.querySelector('#insFibis'); if (host) host.innerHTML = '<div class="fibis-head"><b>FIBIS</b></div><div class="hint">No name was read from this selection. Type the printed name above and tap Explain to look it up on FIBIwiki.</div>'; return; }
      fibisState = { query: q, results: [], articles: {}, index: 0, status: 'loading', articleStatus: 'loading', pickOpen: false };
      renderFibis();
      try {
        const r = await FB().lookup(q);
        if (seq !== fibisSeq) return;
        fibisState.results = r.results || [];
        fibisState.articles = Object.assign({}, r.articles || {});
        fibisState.status = 'ready';
        renderFibis();
        if (fibisState.results.length) await selectFibisArticle(0);
      } catch (e) {
        if (seq !== fibisSeq) return;
        fibisState.status = 'error';
        fibisState.error = (e && e.message) || String(e);
        renderFibis();
      }
    }

    const isFibisPageUrl = u => /^https:\/\/(wiki\.fibis\.org|www\.fibis\.org|fibis\.org)\//i.test(String(u || ''));
    async function openFibisArticle(a) {
      const url = a && a.url;
      if (!isFibisPageUrl(url)) { if (typeof toast === 'function') toast('This FIBIwiki link cannot be opened'); return; }
      const cap = G.Capacitor && G.Capacitor.Plugins && G.Capacitor.Plugins.FibisView;
      if (cap && typeof cap.open === 'function') {
        try { await cap.open({ url, title: a.title || '' }); return; }
        catch (e) { if (typeof toast === 'function') toast('Could not open the FIBIwiki article'); return; }
      }
      const DK = G.RIM_DESKTOP;
      if (DK && typeof DK.openFibisArticle === 'function') {
        try { await DK.openFibisArticle(url, a.title || ''); return; }
        catch (e) { if (typeof toast === 'function') toast('Could not open the FIBIwiki article'); return; }
      }
      openFibisFrame(a);
    }

    function openFibisFrame(a) {
      closeFibisReader();
      const tgt = (G.RIM_STORE && G.RIM_STORE.native) ? '' : ' target="_blank" rel="noopener"';
      const rd = document.createElement('div');
      rd.id = 'fibisReader';
      rd.className = 'fibis-reader';
      rd.setAttribute('role', 'dialog');
      rd.setAttribute('aria-label', 'FIBIwiki article: ' + a.title);
      rd.innerHTML = '<div class="fibis-reader-bar"><button type="button" class="chip" id="fibisBack">‹ Back</button><b class="fibis-reader-title">' + esc(a.title) + '</b><a class="chip" id="fibisExt" href="' + esc(a.url) + '"' + tgt + '>Open in browser ↗</a></div>'
        + '<iframe class="fibis-frame" id="fibisFrame" src="' + esc(a.url) + '" title="FIBIwiki article: ' + esc(a.title) + '" referrerpolicy="no-referrer"></iframe>';
      document.body.appendChild(rd);
      rd.querySelector('#fibisBack').onclick = closeFibisReader;
    }
    function closeFibisReader() {
      const rd = document.getElementById('fibisReader');
      if (rd && rd.parentNode) rd.parentNode.removeChild(rd);
    }

    function clearConfirmPrompt() {
      const hint = panelEl.querySelector('.ins-confirm-hint');
      if (hint) hint.remove();
      const runBtn = panelEl.querySelector('#insRun');
      if (runBtn) runBtn.remove();
    }

    async function runRecognition(crop) {
      clearConfirmPrompt();
      const box = panelEl.querySelector('#insResult');
      if (box) box.innerHTML = '<div class="hint" style="margin-top:8px">Reading selected area…</div>';
      let text = '';
      let note = '';
      const SM = G.RIM_SMART;
      const api = SM && SM.nativeApi ? SM.nativeApi() : null;
      if (crop.dataUrl && api && typeof api.ocrRecognizeImage === 'function') {
        try {
          const b64Img = crop.dataUrl.split(',')[1] || '';
          const r = await api.ocrRecognizeImage(b64Img);
          const lines = (r && Array.isArray(r.lines)) ? r.lines : [];
          text = lines.map(l => typeof l === 'string' ? l : (l && l.text) || '').filter(Boolean).join(' ').trim();
          note = text
            ? `Read ${lines.length} text line${lines.length === 1 ? '' : 's'} on-device (${r.engine || 'PP-OCRv5'}).`:
              'No clear printed text detected in this selection. Try dragging a tighter box or type the label above.';
        } catch (e) {
          note = 'On-device OCR unavailable (' + (e && e.message || e) + '). Showing visual map cues & nearby places — or type a label above.';
        }
      } else {
        note = 'Showing visual map cues & nearby catalogued places. Download the optional OCR pack in About > Settings for on-device text reading, or type a label above.';
      }
      renderExplanation(crop, text, note);
    }

    function selectAreaRect(x0, y0, x1, y1) {
      const x = Math.min(x0, x1), y = Math.min(y0, y1);
      const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
      if (w < 14 || h < 14) {
        if (typeof toast === 'function') toast('Drag a box around the label you want to read', 2500);
        startAreaMode();
        return;
      }
      const snap = captureViewportCrop(x, y, w, h);
      const centerPt = L.point(x + w / 2, y + h / 2);
      const ll = latLonForPoint(centerPt);
      clearMarker();
      marker = L.marker(map.containerPointToLatLng(centerPt), { icon: L.divIcon({ className: '', html: '<div class="inspect-mark"></div>' }), interactive: false, keyboard: false }).addTo(map);
      const c = Object.assign(snap, { lat: ll ? ll.lat : null, lon: ll ? ll.lon : null, rect: [x, y, w, h], centerPt: [centerPt.x, centerPt.y], kind: 'area' });
      renderConfirmation(c);
      if (fibisEligible() && c.dataUrl) runRecognition(c);
    }

    let mouseBeginHook = null;
    function startAreaMode() {
      fibisSeq++;
      removeCapture();
      setMapInteractive(false);
      renderPickingBar();

      const mc = map.getContainer();
      captureEl = document.createElement('div');
      captureEl.id = 'inspectCapture';
      captureEl.className = 'inspect-capture';
      mc.appendChild(captureEl);

      const relPt = (clientX, clientY) => {
        const r = mc.getBoundingClientRect();
        return { x: Math.max(0, Math.min(r.width, clientX - r.left)), y: Math.max(0, Math.min(r.height, clientY - r.top)) };
      };
      const beginDrag = (clientX, clientY) => {
        clearDragBox();
        dragStart = relPt(clientX, clientY);
        dragEl = document.createElement('div');
        dragEl.className = 'inspect-box';
        dragEl.style.left = dragStart.x + 'px';
        dragEl.style.top = dragStart.y + 'px';
        dragEl.style.width = '0px';
        dragEl.style.height = '0px';
        captureEl.appendChild(dragEl);
      };
      const moveDrag = (clientX, clientY) => {
        if (!dragStart || !dragEl) return;
        const p = relPt(clientX, clientY);
        dragEl.style.left = Math.min(dragStart.x, p.x) + 'px';
        dragEl.style.top = Math.min(dragStart.y, p.y) + 'px';
        dragEl.style.width = Math.abs(p.x - dragStart.x) + 'px';
        dragEl.style.height = Math.abs(p.y - dragStart.y) + 'px';
      };
      const endDrag = (clientX, clientY) => {
        if (!dragStart) return;
        const s0 = dragStart;
        const p = relPt(clientX, clientY);
        removeCapture();
        selectAreaRect(s0.x, s0.y, p.x, p.y);
      };

      let touchDragging = false;
      captureEl.addEventListener('touchstart', e => {
        if (!e.touches || !e.touches.length) return;
        e.preventDefault(); e.stopPropagation();
        touchDragging = true;
        beginDrag(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: false });
      captureEl.addEventListener('touchmove', e => {
        if (!touchDragging || !e.touches || !e.touches.length) return;
        e.preventDefault(); e.stopPropagation();
        moveDrag(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: false });
      captureEl.addEventListener('touchend', e => {
        if (!touchDragging) return;
        e.preventDefault(); e.stopPropagation();
        touchDragging = false;
        const t = (e.changedTouches && e.changedTouches[0]) || null;
        if (t) endDrag(t.clientX, t.clientY); else removeCapture();
      }, { passive: false });
      captureEl.addEventListener('touchcancel', e => {
        if (!touchDragging) return;
        e.preventDefault(); e.stopPropagation();
        touchDragging = false;
        clearDragBox();
      }, { passive: false });

      let mouseDragging = false;
      const onWinMove = e => { if (!mouseDragging) return; e.preventDefault(); moveDrag(e.clientX, e.clientY); };
      const onWinUp = e => {
        if (!mouseDragging) return;
        mouseDragging = false;
        window.removeEventListener('mousemove', onWinMove);
        window.removeEventListener('mouseup', onWinUp);
        endDrag(e.clientX, e.clientY);
      };
      const startMouseDrag = (clientX, clientY) => {
        if (touchDragging) return;
        mouseDragging = true;
        beginDrag(clientX, clientY);
        window.addEventListener('mousemove', onWinMove);
        window.addEventListener('mouseup', onWinUp);
      };
      mouseBeginHook = startMouseDrag;
      captureEl.addEventListener('mousedown', e => {
        if (touchDragging || e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        startMouseDrag(e.clientX, e.clientY);
      });
    }

    function open() {
      if (typeof ctx.onOpen === 'function') ctx.onOpen();
      active = true;
      btnEl.classList.add('on');
      startAreaMode();
    }
    function close() {
      fibisSeq++;
      regionSeq++;
      fibisState = null;
      mouseBeginHook = null;
      closeFibisReader();
      active = false;
      picking = false;
      btnEl.classList.remove('on');
      panelEl.classList.add('hidden');
      panelEl.classList.remove('picking');
      panelEl.innerHTML = '';
      removeCapture();
      clearMarker();
      map.getContainer().style.cursor = '';
    }
    function beginDragFromEvent(e) {
      if (!active || !picking) open();
      if (mouseBeginHook && e) mouseBeginHook(e.clientX, e.clientY);
    }

    btnEl.classList.remove('hidden');
    btnEl.onclick = () => (active ? close() : open());

    return {
      open,
      close,
      isActive: () => active,
      beginDragFromEvent,
      getLastCrop: () => lastCrop,
      destroy() {
        close();
        closeFibisReader();
        cleanups.forEach(f => f());
        btnEl.onclick = null;
      },
    };
  }

  /* ----- Distance Calculator (Pencil Tool) for both plain & overlay viewers ----- */
  function attachMeasure(ctx) {
    const { map, sheet, mode, D, getGeo, onOpen } = ctx;
    const pixelZoom = ctx && Number.isFinite(ctx.pixelZoom) ? ctx.pixelZoom : 0;
    const btnEl = $('#vMeasure');
    const barEl = $('#measureBar');
    if (!btnEl || !barEl || !map) return { open: () => {}, close: () => {}, toggle: () => {}, isActive: () => false, destroy: () => {} };

    let active = false;
    let captureEl = null;
    let drawing = false;
    let pts = [];        // container points {x, y}
    let layerGroup = L.layerGroup().addTo(map);
    let line = null;
    let endDot = null;

    const seriesScale = () => {
      const src = D && D.src && sheet ? D.src[sheet.src] : null;
      return src && src.scale ? src.scale : '';
    };

    function ptToLatLng(pt) {
      if (mode === 'overlay') {
        const ll = map.containerPointToLatLng(L.point(pt.x, pt.y));
        return ll && Number.isFinite(ll.lat) && Number.isFinite(ll.lng) ? [ll.lat, ll.lng] : null;
      }
      const geo = typeof getGeo === 'function' ? getGeo() : null;
      if (geo && typeof geo.toLatLng === 'function') {
        const lp = map.containerPointToLatLng(L.point(pt.x, pt.y));
        const px = map.project(lp, pixelZoom);
        const res = geo.toLatLng(px.x, px.y);
        return res && Number.isFinite(res[0]) && Number.isFinite(res[1]) ? [res[0], res[1]] : null;
      }
      return null;
    }

    function setMapInteractive(enabled) {
      if (enabled) {
        if (map.dragging) map.dragging.enable();
        if (map.touchZoom) map.touchZoom.enable();
        if (map.doubleClickZoom) map.doubleClickZoom.enable();
        if (map.boxZoom) map.boxZoom.enable();
      } else {
        if (map.dragging) map.dragging.disable();
        if (map.touchZoom) map.touchZoom.disable();
        if (map.doubleClickZoom) map.doubleClickZoom.disable();
        if (map.boxZoom) map.boxZoom.disable();
      }
    }

    function clearLine() {
      pts = [];
      layerGroup.clearLayers();
      line = null; endDot = null;
      renderBar();
    }

    function pixelLength() {
      let px = 0;
      for (let i = 1; i < pts.length; i++) px += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      return px;
    }

    function renderBar() {
      if (!active) return;
      const sc = seriesScale();
      let readout = '';
      if (pts.length < 2) {
        const hasScale = mode === 'overlay' || !!(typeof getGeo === 'function' && getGeo());
        readout = hasScale
          ? `<span class="hint">Draw a line on the map to measure distance${sc ? ' (' + esc(sc) + ')' : ''}…</span>`
          : '<span class="hint">Scale unknown for this sheet — drawing shows pixel length only.</span>';
      } else {
        const dist = polylineDistanceKm(pts, ptToLatLng);
        if (dist) {
          const curved = dist.km > dist.directKm * 1.05 && dist.km >= 0.05;
          readout = `<b>📏 ${esc(formatDistance(dist.km))}</b>`
            + (curved ? `<span class="hint">straight: ${esc(formatDistance(dist.directKm))}</span>` : '')
            + (sc ? `<span class="hint">· ${esc(sc)}</span>` : '');
        } else {
          readout = `<b>Scale unknown</b> <span class="hint">(${Math.round(pixelLength())} px drawn — this sheet has no calibrated scale)</span>`;
        }
      }
      barEl.innerHTML = `${readout}
        ${pts.length >= 2 ? '<button type="button" class="mini" id="measClear">Clear</button>' : ''}
        <button type="button" class="x" id="measClose" aria-label="Close measure tool">×</button>`;
      const cl = barEl.querySelector('#measClear');
      if (cl) cl.onclick = clearLine;
      barEl.querySelector('#measClose').onclick = close;
    }

    function redrawPath() {
      if (!pts.length) return;
      const latlngs = pts.map(p => map.containerPointToLatLng(L.point(p.x, p.y)));
      if (!line) {
        line = L.polyline(latlngs, { color: '#d92626', weight: 3.5, opacity: 0.92, interactive: false }).addTo(layerGroup);
        L.circleMarker(latlngs[0], { radius: 5, color: '#fff', weight: 2, fillColor: '#d92626', fillOpacity: 1, interactive: false }).addTo(layerGroup);
        endDot = L.circleMarker(latlngs[latlngs.length - 1], { radius: 5, color: '#fff', weight: 2, fillColor: '#0b6fb8', fillOpacity: 1, interactive: false }).addTo(layerGroup);
      } else {
        line.setLatLngs(latlngs);
        endDot.setLatLng(latlngs[latlngs.length - 1]);
      }
      renderBar();
    }

    function removeCapture() {
      drawing = false;
      if (captureEl && captureEl.parentNode) captureEl.parentNode.removeChild(captureEl);
      captureEl = null;
      setMapInteractive(true);
    }

    function mountCapture() {
      removeCapture();
      setMapInteractive(false);
      const mc = map.getContainer();
      captureEl = document.createElement('div');
      captureEl.id = 'measureCapture';
      captureEl.className = 'measure-capture';
      mc.appendChild(captureEl);

      const relPt = (cx, cy) => {
        const r = mc.getBoundingClientRect();
        return { x: Math.max(0, Math.min(r.width, cx - r.left)), y: Math.max(0, Math.min(r.height, cy - r.top)) };
      };
      const begin = (cx, cy) => {
        clearLine();
        drawing = true;
        pts = [relPt(cx, cy)];
        redrawPath();
      };
      const move = (cx, cy) => {
        if (!drawing) return;
        const p = relPt(cx, cy);
        const prev = pts[pts.length - 1];
        if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) >= 4) {
          pts.push(p);
          redrawPath();
        }
      };
      const end = (cx, cy) => {
        if (!drawing) return;
        drawing = false;
        const p = relPt(cx, cy);
        const prev = pts[pts.length - 1];
        if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) >= 2) pts.push(p);
        redrawPath();
      };

      let touchOn = false;
      captureEl.addEventListener('touchstart', e => {
        if (!e.touches || !e.touches.length) return;
        e.preventDefault(); e.stopPropagation();
        touchOn = true;
        begin(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: false });
      captureEl.addEventListener('touchmove', e => {
        if (!touchOn || !e.touches || !e.touches.length) return;
        e.preventDefault(); e.stopPropagation();
        move(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: false });
      captureEl.addEventListener('touchend', e => {
        if (!touchOn) return;
        e.preventDefault(); e.stopPropagation();
        touchOn = false;
        const t = e.changedTouches && e.changedTouches[0];
        if (t) end(t.clientX, t.clientY); else drawing = false;
      }, { passive: false });
      captureEl.addEventListener('touchcancel', () => { touchOn = false; drawing = false; }, { passive: false });

      let mouseOn = false;
      const onWinMove = e => { if (!mouseOn) return; e.preventDefault(); move(e.clientX, e.clientY); };
      const onWinUp = e => {
        if (!mouseOn) return;
        mouseOn = false;
        window.removeEventListener('mousemove', onWinMove);
        window.removeEventListener('mouseup', onWinUp);
        end(e.clientX, e.clientY);
      };
      captureEl.addEventListener('mousedown', e => {
        if (touchOn || e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        mouseOn = true;
        begin(e.clientX, e.clientY);
        window.addEventListener('mousemove', onWinMove);
        window.addEventListener('mouseup', onWinUp);
      });
    }

    function open() {
      if (typeof onOpen === 'function') onOpen();
      active = true;
      btnEl.classList.add('on');
      barEl.classList.remove('hidden');
      mountCapture();
      renderBar();
    }
    function close() {
      active = false;
      btnEl.classList.remove('on');
      barEl.classList.add('hidden');
      removeCapture();
      clearLine();
    }
    function toggle() { if (active) close(); else open(); }

    btnEl.classList.remove('hidden');
    btnEl.onclick = toggle;
    L.DomEvent.disableClickPropagation(barEl);
    L.DomEvent.disableScrollPropagation(barEl);

    return {
      open,
      close,
      toggle,
      isActive: () => active,
      destroy() {
        close();
        try { map.removeLayer(layerGroup); } catch (_) {}
        btnEl.onclick = null;
      },
    };
  }

  G.RIM_MAPTOOLS = {
    attach,
    attachInspect,
    attachMeasure,
    saveExport,
    openInMaps,
    parseNominatimAddress,
    gazetteerDistrictState,
    lookupDistrictState,
    polylineDistanceKm,
    formatDistance,
  };
})(window);
