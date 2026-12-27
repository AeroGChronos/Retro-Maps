/* Retro India Maps 1.3.3 — tools on the "sheet on modern map" view (MIT):
   base map switch (street/satellite), flicker, live coordinate readout with accuracy, copy / open in other map apps,
   go-to-coordinates, saved finds with export, Open in Google Earth (KMZ), GPS dot, place-name jump. */
(function (G) {
  'use strict';
  const C = G.RIM_COORDS, EX = G.RIM_EXPORT, BM = G.RIM_BASEMAP, ST = G.RIM_STORE;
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
  // Returns {where, opened, fallback}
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
    // web build: a normal browser download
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

  /* ---------- attach to an open overlay ---------- */
  // ctx: {map, sheet, src, geo:()=>geo, pane, toast, placement: {found, pins:()=>n}, jump:[lat,lon]|null}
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
        setTimeout(ready, 250);   // fallbacks if the street map never reports a frame (ready ignores a replaced base map)
        setTimeout(ready, 700);
      }
      catch (e) { if (my === baseSeq) { toast('Street map unavailable (' + (e && e.message || e) + '). Showing satellite.'); setBase('sat'); } }
    }
    $('#bmStreet').onclick = () => setBase('street'); $('#bmSat').onclick = () => setBase('sat');
    setBase(base);

    /* ----- flicker ----- */
    let flick = null;
    function setFlicker(on) {
      if (flick) { clearInterval(flick); flick = null; ctx.pane.style.visibility = ''; }
      if (on) { let vis = true; flick = setInterval(() => { vis = !vis; ctx.pane.style.visibility = vis ? '' : 'hidden'; }, 600); }
      $('#ovFlick').classList.toggle('on', !!flick);
    }
    $('#ovFlick').onclick = () => setFlicker(!flick);

    /* ----- placement error estimate ----- */
    // 1.3.1 measurement: typically 150–350 m in Assam and North Bengal before pins. With pins the sheet is fitted to them.
    function sheetErr() { const n = ctx.pins(), b = ctx.baseErr || 300; return n >= 3 ? Math.min(60, b) : n >= 1 ? Math.min(120, b) : b; }

    /* ----- coordinate readout ----- */
    const touch = () => document.body.dataset.input !== 'mouse';
    let cur = null;   // {lat, lon} under the cursor (mouse) or at the crosshair (touch)
    function accuracyText() {
      const parts = ['sheet ±' + C.fmtM(sheetErr())];
      if (gps.pos) parts.push('GPS ±' + C.fmtM(gps.pos.acc));
      const comb = Math.hypot(sheetErr(), gps.pos ? gps.pos.acc : 0);
      return '(' + parts.join(', ') + (gps.pos ? '; together ±' + C.fmtM(comb) : '') + ')';
    }
    function paintCoord() {
      const xh = $('#xhair'); xh.classList.toggle('hidden', !touch());
      if (!cur) cur = touch() ? crosshairLL() : llOf(map.getCenter());
      $('#coordTxt').textContent = C.format(cur.lat, cur.lon, fmtPref());
      $('#coordAcc').textContent = accuracyText();
      $('#coordFmt').textContent = fmtPref() === 'dms' ? 'Decimal' : 'DMS';
    }
    // touch: the readout is the crosshair; a tap on Copy / Open in… / 📌 is followed by a compatibility mousemove on that button,
    // which must not move the reported point to the button (it did: Open in… then opened the button's spot, not the crosshair's)
    const fromMouse = e => { if (touch()) return; cur = {lat: e.latlng.lat, lon: e.latlng.lng}; paintCoord(); };
    map.on('mousemove', fromMouse);
    const llOf = c => ({lat: c.lat, lon: c.lng});
    // The crosshair is drawn at the centre of #vMap (CSS 50%/50%). Its coordinate is read from where it is actually drawn, not from
    // map.getCenter(): Leaflet's cached size can be stale when the tool bars appear after the map is made (the bars shrink #vMap
    // without a window resize), and then getCenter() is half the bars' height below the drawn crosshair.
    function crosshairLL() {
      const mr = map.getContainer().getBoundingClientRect(), xr = $('#xhair').getBoundingClientRect();
      if (!xr.width || !xr.height) return llOf(map.getCenter());
      return llOf(map.containerPointToLatLng([xr.left + xr.width / 2 - mr.left, xr.top + xr.height / 2 - mr.top]));
    }
    const centre = () => { if (touch()) { cur = crosshairLL(); paintCoord(); } };
    // keep Leaflet's size in step with the container whenever the layout changes (tool bars, panels, rotation, splitters)
    const syncSize = () => {
      const sz = map.getSize(), el = map.getContainer();
      if (Math.abs(sz.x - el.clientWidth) > 0.5 || Math.abs(sz.y - el.clientHeight) > 0.5) map.invalidateSize({animate: false, pan: false});
      if (touch()) centre(); else paintCoord();
    };
    map.on('move', centre); map.on('moveend', centre);
    cleanups.push(() => { map.off('mousemove', fromMouse); map.off('move', centre); map.off('moveend', centre); });
    $('#coordFmt').onclick = () => { ST.set('rim.coordfmt', fmtPref() === 'dms' ? 'dec' : 'dms'); paintCoord(); };
    async function copyText(t) { try { await navigator.clipboard.writeText(t); toast('Copied ' + t); } catch (e) { toast(t); } }
    $('#coordCopy').onclick = () => cur && copyText(C.format(cur.lat, cur.lon, fmtPref()));
    $('#coordOpen').onclick = () => cur && openInMaps(cur.lat, cur.lon, toast);
    $('#coordSave').onclick = () => cur && saveFindDialog(cur.lat, cur.lon);

    // right-click (mouse) or long-press (touch) on the map: coordinate menu
    const menuAt = (latlng, x, y) => showMenu(x, y, latlng);
    map.on('contextmenu', e => { if (e.originalEvent) e.originalEvent.preventDefault(); menuAt(e.latlng, e.originalEvent.clientX, e.originalEvent.clientY); });
    let lp = null;
    const lpStart = e => { if (e.touches && e.touches.length === 1) { const t = e.touches[0]; lp = {x: t.clientX, y: t.clientY, timer: setTimeout(() => { const ll = map.mouseEventToLatLng({clientX: t.clientX, clientY: t.clientY}); menuAt(ll, t.clientX, t.clientY); lp = null; }, 600)}; } };
    const lpMove = e => { if (lp && e.touches[0] && Math.hypot(e.touches[0].clientX - lp.x, e.touches[0].clientY - lp.y) > 12) { clearTimeout(lp.timer); lp = null; } };
    const lpEnd = () => { if (lp) { clearTimeout(lp.timer); lp = null; } };
    const mc = map.getContainer();
    on(mc, 'touchstart', lpStart, {passive: true}); on(mc, 'touchmove', lpMove, {passive: true}); on(mc, 'touchend', lpEnd); on(mc, 'touchcancel', lpEnd);
    cleanups.push(lpEnd);   // 1.3.3 audit: a long-press still pending when the overlay closes must not open a menu on the removed map
    function showMenu(x, y, ll) {
      const ctxEl = $('#ctx'); const f = fmtPref();
      const items = [
        ['Copy ' + C.decimal(ll.lat, ll.lng), () => copyText(C.decimal(ll.lat, ll.lng))],
        ['Copy ' + C.dms(ll.lat, ll.lng), () => copyText(C.dms(ll.lat, ll.lng))],
        [ST.native && !ST.desktop ? 'Open in a map app…' : 'Open in Google Maps', () => openInMaps(ll.lat, ll.lng, toast)],
        ['🔍 Inspect this spot', () => { if (typeof ctx.onInspectSpot === 'function') ctx.onInspectSpot(ll); }],
        ['📌 Save as a find…', () => saveFindDialog(ll.lat, ll.lng)],
      ];
      void f;
      ctxEl.innerHTML = items.map((it, i) => `<button role="menuitem" data-mi="${i}">${esc(it[0])}</button>`).join('');
      ctxEl.classList.remove('hidden');
      const w = ctxEl.offsetWidth, h = ctxEl.offsetHeight; ctxEl.style.left = Math.min(x, G.innerWidth - w - 4) + 'px'; ctxEl.style.top = Math.min(y, G.innerHeight - h - 4) + 'px';
      ctxEl.onclick = ev => { const b = ev.target.closest('[data-mi]'); if (!b) return; ctxEl.classList.add('hidden'); items[+b.dataset.mi][1](); };
    }

    /* ----- panels ----- */
    const panels = ['gotoPanel', 'findsPanel', 'earthPanel', 'inspectPanel'];
    const menus = ['compareMenu', 'alignMenu', 'exportMenu'];
    function closeMenus(except) {
      menus.forEach(id => {
        const el = $('#' + id);
        if (el && id !== except) el.classList.add('hidden');
      });
      [['ovCompare', 'compareMenu'], ['ovAlign', 'alignMenu'], ['ovExport', 'exportMenu']].forEach(([b, m]) => {
        const btn = $('#' + b), mel = $('#' + m);
        if (btn && mel) btn.setAttribute('aria-expanded', mel.classList.contains('hidden') ? 'false' : 'true');
      });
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
      if (!e.target.closest('.ovmenu') && !e.target.closest('#ovCompare') && !e.target.closest('#ovAlign') && !e.target.closest('#ovExport')) closeMenus();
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
    if ($('#coordBox')) { L.DomEvent.disableClickPropagation($('#coordBox')); L.DomEvent.disableScrollPropagation($('#coordBox')); on($('#coordBox'), 'touchstart', e => e.stopPropagation(), {passive: true}); }
    if ($('#inspectPanel')) {
      L.DomEvent.disableClickPropagation($('#inspectPanel'));
      L.DomEvent.disableScrollPropagation($('#inspectPanel'));
    }
    function closePanels(except) { panels.forEach(p => { if (p !== except) $('#' + p).classList.add('hidden'); }); }
    function panel(id, title, html) {
      closePanels(id); const p = $('#' + id);
      p.innerHTML = `<h3><span>${esc(title)}</span><button class="x" aria-label="Close">×</button></h3>` + html;
      p.classList.remove('hidden'); p.querySelector('.x').onclick = () => p.classList.add('hidden');
      return p;
    }

    // centre a spot in the part of the map not covered by an open panel (panels sit on the right on wide screens)
    function showBesidePanel(ll, zoom) {
      map.setView(ll, zoom, {animate: false});
      const open = panels.map(id => document.getElementById(id)).find(p => p && !p.classList.contains('hidden'));
      if (!open) return;
      const mr = map.getContainer().getBoundingClientRect(), pr = open.getBoundingClientRect();
      if (pr.left > mr.left + mr.width * 0.3 && pr.top < mr.top + mr.height * 0.6) map.panBy([(mr.right - pr.left) / 2, 0], {animate: false});
    }
    /* ----- go to coordinates ----- */
    let gotoMark = null;
    function gotoLL(lat, lon, zoom) {
      if (gotoMark) map.removeLayer(gotoMark);
      gotoMark = L.marker([lat, lon], {icon: L.divIcon({className: '', html: '<div class="gotoMark"></div>'}), interactive: false, keyboard: false}).addTo(map);
      map.setView([lat, lon], Math.max(map.getZoom(), zoom || 14), {animate: false});
      // touch: put the spot under the drawn crosshair (the same pixel the readout reports), then read it back from there
      if (touch()) { const mr = map.getContainer().getBoundingClientRect(), xr = $('#xhair').getBoundingClientRect(), sz = map.getSize();
        if (xr.width) { const d = [xr.left + xr.width / 2 - mr.left - sz.x / 2, xr.top + xr.height / 2 - mr.top - sz.y / 2]; if (Math.hypot(d[0], d[1]) > 0.5) map.panBy(d, {animate: false}); }
        cur = crosshairLL(); } else cur = {lat, lon};
      paintCoord();
    }
    function gotoPanel() {
      const p = panel('gotoPanel', 'Go to coordinates', `<input type="text" id="gotoIn" placeholder="24.869000, 92.578000  or  24°52'08&quot;N 92°34'41&quot;E" aria-label="Coordinates">
        <div class="row2"><button class="chip pri" id="gotoBtn">Go</button><span class="hint">Decimal or degrees-minutes-seconds, WGS84.</span></div><div id="gotoErr" class="hint"></div>`);
      const inp = p.querySelector('#gotoIn'); inp.focus();
      const run = () => { const ll = C.parse(inp.value); if (!ll) { p.querySelector('#gotoErr').textContent = 'Could not read those coordinates. Try e.g. 24.869, 92.578'; return; } gotoLL(ll[0], ll[1]); p.classList.add('hidden'); };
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
          <span class="row2"><button class="mini" data-go="${esc(f.id)}">Show</button><button class="mini" data-copy="${esc(f.id)}">Copy</button><button class="mini" data-open="${esc(f.id)}">Open in…</button><button class="mini" data-del="${esc(f.id)}">Delete</button></span></div>`).join('') || '<div class="hint">No finds yet. Right-click (or long-press) a spot on the map and choose “Save as a find”, or use 📌 beside the coordinates.</div>'}</div>`);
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

    /* ----- Open in Google Earth (KMZ GroundOverlay) ----- */
    async function earthPanel() {
      const p = panel('earthPanel', 'Open in Google Earth', '<div class="hint">Preparing a KMZ of this sheet…</div>');
      try {
        const blob = await ctx.sheetImageBlob();
        const g = ctx.geo();
        const W = ctx.src.width, H = ctx.src.height;
        // image corners, KML order: lower-left, lower-right, upper-right, upper-left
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
    // (after everything above is set up: the readout shows the GPS accuracy too)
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
      gpsOn: () => gps.on,
      openSaveFind: (lat, lon, name, note) => saveFindDialog(lat, lon, name, note),
      gotoLL,
      setCoord(lat, lon) { cur = {lat, lon}; paintCoord(); },
    };
  }

  /* ----- Localized Spot / Area Inspect (Text & Image Cue Recognition) -----
     Reads ONLY the user's tapped spot or dragged selection box. Never scans the whole sheet
     and never downloads extra tiles. Runs OCR only after the user confirms the selected crop. */
  function attachInspect(ctx) {
    const { map, sheet, mode, toast, D, getGeo, onSearchTerm, onSaveFind, onOpenExternal } = ctx;
    const panelEl = $('#inspectPanel');
    const btnEl = $('#vInspect');
    if (!panelEl || !btnEl) return { open: () => {}, close: () => {}, inspectAt: () => {}, destroy: () => {} };

    let active = false;
    let pickMode = 'spot'; // 'spot' | 'area'
    let marker = null;
    let dragEl = null;
    let dragStart = null;
    let lastCrop = null; // { dataUrl, imageData, lat, lon, rect }
    const cleanups = [];

    const on = (el, ev, fn, opts) => { el.addEventListener(ev, fn, opts); cleanups.push(() => el.removeEventListener(ev, fn, opts)); };
    const clearMarker = () => { if (marker) { try { map.removeLayer(marker); } catch (_) {} marker = null; } };
    const clearDrag = () => { if (dragEl && dragEl.parentNode) dragEl.parentNode.removeChild(dragEl); dragEl = null; dragStart = null; };

    /** Capture ONLY the specified viewport rectangle (x, y, w, h in container px) from already-rendered sheet layers. */
    function captureViewportCrop(x, y, w, h) {
      const container = map.getContainer();
      const cr = container.getBoundingClientRect();
      const cw = Math.max(40, Math.min(480, Math.round(w)));
      const ch = Math.max(40, Math.min(360, Math.round(h)));
      const cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      const g = cv.getContext('2d');
      g.fillStyle = '#f8f5ec';
      g.fillRect(0, 0, cw, ch);

      // Draw already-rendered sheet images/canvases that intersect the chosen rectangle (never fetches new tiles)
      const nodes = container.querySelectorAll('.leaflet-pane canvas, .leaflet-pane img.leaflet-image-layer, .leaflet-pane img.leaflet-tile');
      let drew = false;
      nodes.forEach(node => {
        if (node.closest && node.closest('.maplibregl-map')) return; // focus on the historical sheet pane
        const nr = node.getBoundingClientRect();
        if (!nr.width || !nr.height) return;
        const ix0 = Math.max(cr.left + x, nr.left);
        const iy0 = Math.max(cr.top + y, nr.top);
        const ix1 = Math.min(cr.left + x + w, nr.right);
        const iy1 = Math.min(cr.top + y + h, nr.bottom);
        if (ix1 <= ix0 || iy1 <= iy0) return;
        const nw = node.naturalWidth || node.width || nr.width;
        const nh = node.naturalHeight || node.height || nr.height;
        if (!nw || !nh) return;
        const sx = ((ix0 - nr.left) / nr.width) * nw;
        const sy = ((iy0 - nr.top) / nr.height) * nh;
        const sw = ((ix1 - ix0) / nr.width) * nw;
        const sh = ((iy1 - iy0) / nr.height) * nh;
        const dx = ((ix0 - (cr.left + x)) / w) * cw;
        const dy = ((iy0 - (cr.top + y)) / h) * ch;
        const dw = ((ix1 - ix0) / w) * cw;
        const dh = ((iy1 - iy0) / h) * ch;
        try { g.drawImage(node, sx, sy, sw, sh, dx, dy, dw, dh); drew = true; } catch (_) { /* tainted cross-origin tile skipped */ }
      });

      let imageData = null;
      let dataUrl = '';
      try {
        imageData = g.getImageData(0, 0, cw, ch);
        dataUrl = cv.toDataURL('image/jpeg', 0.92);
      } catch (_) {
        dataUrl = '';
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
        if (geo && typeof geo.pxToLatLon === 'function') {
          const lp = map.containerPointToLatLng(pt);
          // In plain CRS.Simple viewer, lat = -y, lng = x
          const res = geo.pxToLatLon(lp.lng, -lp.lat);
          if (res && isFinite(res[0]) && isFinite(res[1])) return { lat: res[0], lon: res[1] };
        }
      }
      return null;
    }

    function renderPanel(stateHtml) {
      panelEl.innerHTML = `<h3><span>Inspect spot or area</span><button class="x" id="insClose" aria-label="Close">×</button></h3>
        <p class="hint" style="margin:0 0 6px">Reads only the spot or area you pick — never scans the whole sheet.</p>
        <div class="inspect-modes">
          <button type="button" class="chip${pickMode === 'spot' ? ' on' : ''}" id="insModeSpot">📍 Drop marker</button>
          <button type="button" class="chip${pickMode === 'area' ? ' on' : ''}" id="insModeArea">▭ Select area</button>
        </div>
        <div id="insBody">${stateHtml}</div>`;
      panelEl.classList.remove('hidden');
      panelEl.querySelector('#insClose').onclick = close;
      panelEl.querySelector('#insModeSpot').onclick = () => { pickMode = 'spot'; setMapCursor(); renderIdle(); };
      panelEl.querySelector('#insModeArea').onclick = () => { pickMode = 'area'; setMapCursor(); renderIdle(); };
    }

    function renderIdle() {
      const msg = pickMode === 'spot'
        ? 'Tap or click any place, abbreviation, or symbol on the map to crop just that spot.'
        : 'Drag a small box over a label or symbol on the map to crop just that area.';
      renderPanel(`<div class="hint">${esc(msg)}</div>`);
    }

    function renderConfirmation(crop) {
      lastCrop = crop;
      const coordLine = crop.lat != null ? `<div class="hint">${esc(C.decimal(crop.lat, crop.lon))}</div>` : '';
      const previewHtml = crop.dataUrl
        ? `<div class="inspect-crop-wrap"><img src="${crop.dataUrl}" alt="Selected map spot"><div><b>Spot selected</b>${coordLine}<div class="hint" style="margin-top:4px">Confirm below to run localized text &amp; symbol recognition on this crop only.</div></div></div>`
        : `<div class="inspect-crop-wrap"><div><b>Spot selected</b>${coordLine}<div class="hint" style="margin-top:4px">Could not snapshot pixels from this tile (try zooming or saving the sheet offline), or type the label below to explain it.</div></div></div>`;
      renderPanel(`${previewHtml}
        <div class="row2">
          <button type="button" class="chip pri" id="insRun">🔍 Read &amp; explain this spot</button>
          <button type="button" class="chip" id="insRepick">Pick another</button>
        </div>
        <div id="insResult"></div>`);
      const runBtn = panelEl.querySelector('#insRun');
      if (runBtn) runBtn.onclick = () => runRecognition(crop);
      const repick = panelEl.querySelector('#insRepick');
      if (repick) repick.onclick = () => { clearMarker(); lastCrop = null; renderIdle(); };
    }

    function renderExplanation(crop, text, ocrNote) {
      const box = panelEl.querySelector('#insResult');
      if (!box) return;
      const IDX = G.RIM_INDEX;
      const RES = G.RIM_RESOURCES;
      const exp = IDX ? IDX.explainText(text) : { abbrs: [], names: [], cleanTerms: [] };
      const cues = IDX && crop.imageData ? IDX.analyzeCropVisuals(crop.imageData) : [];

      // Nearby catalog places if georeferenced, plus name search if we have text
      const near = (D && crop.lat != null) ? D.nearby(crop.lat, crop.lon, 4, -1, 15) : [];
      const nameHits = (D && text.trim().length >= 3) ? (() => {
        const r = D.search(text.trim());
        return (r.stations || []).concat(r.places || []).slice(0, 4);
      })() : [];

      const bestTerm = (exp.cleanTerms && exp.cleanTerms.join(' ')) || text.trim() || (near[0] && near[0].p.name) || '';
      const pseUrl = RES && bestTerm ? RES.buildHistorySearchUrl(bestTerm) : null;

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
        ${pseUrl ? `<button type="button" class="chip" id="insHistoryExt">Google History Search ↗</button>` : (bestTerm ? `<span class="hint">Configure Google Search ID in About to search 42 history sites.</span>` : '')}
        ${crop.lat != null && typeof onSaveFind === 'function' ? `<button type="button" class="chip" id="insSaveSpot">📌 Save find</button>` : ''}
      </div>`;

      box.innerHTML = h;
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
      if (svBtn && typeof onSaveFind === 'function') svBtn.onclick = () => { close(); onSaveFind(crop.lat, crop.lon, bestTerm, 'Inspected on ' + sheet.no); };
    }

    async function runRecognition(crop) {
      const box = panelEl.querySelector('#insResult');
      if (box) box.innerHTML = '<div class="hint" style="margin-top:8px">Reading selected crop…</div>';
      let text = '';
      let note = '';
      const SM = G.RIM_SMART;
      const api = SM && SM.nativeApi ? SM.nativeApi() : null;
      if (crop.dataUrl && api && typeof api.ocrRecognizeImage === 'function') {
        try {
          const b64 = crop.dataUrl.split(',')[1] || '';
          const r = await api.ocrRecognizeImage(b64);
          const lines = (r && Array.isArray(r.lines)) ? r.lines : [];
          text = lines.map(l => typeof l === 'string' ? l : (l && l.text) || '').filter(Boolean).join(' ').trim();
          note = text
            ? `Read ${lines.length} text line${lines.length === 1 ? '' : 's'} on-device (${r.engine || 'PP-OCRv5'}).${lines.length ? '' : ''}`
            : 'No clear printed text detected in this crop. Try selecting a tighter area or type the label above.';
        } catch (e) {
          note = 'On-device OCR unavailable (' + (e && e.message || e) + '). Showing visual map cues & nearby places — or type a label above.';
        }
      } else {
        note = 'Showing visual map cues & nearby catalogued places. Download the optional OCR pack in About > Settings for on-device text reading, or type a label above.';
      }
      renderExplanation(crop, text, note);
    }

    function selectSpotAtContainerPoint(pt) {
      const W = 240, H = 160;
      const x = Math.max(0, Math.round(pt.x - W / 2));
      const y = Math.max(0, Math.round(pt.y - H / 2));
      const snap = captureViewportCrop(x, y, W, H);
      const ll = latLonForPoint(pt);
      clearMarker();
      const mapLL = map.containerPointToLatLng(pt);
      marker = L.marker(mapLL, { icon: L.divIcon({ className: '', html: '<div class="inspect-mark"></div>' }), interactive: false, keyboard: false }).addTo(map);
      renderConfirmation(Object.assign(snap, { lat: ll ? ll.lat : null, lon: ll ? ll.lon : null, rect: [x, y, W, H] }));
    }

    function setMapCursor() {
      const el = map.getContainer();
      el.style.cursor = active ? 'crosshair' : '';
      if (active && pickMode === 'area') map.dragging.disable();
      else map.dragging.enable();
    }

    const onMapClick = e => {
      if (!active || pickMode !== 'spot') return;
      if (e.originalEvent && e.originalEvent.target && e.originalEvent.target.closest && e.originalEvent.target.closest('#inspectPanel,.ovmenu,.panel,.coordbox')) return;
      const pt = map.latLngToContainerPoint(e.latlng);
      selectSpotAtContainerPoint(pt);
    };
    map.on('click', onMapClick);

    const mc = map.getContainer();
    on(mc, 'pointerdown', e => {
      if (!active || pickMode !== 'area') return;
      if (e.target.closest && e.target.closest('#inspectPanel,.ovmenu,.panel,.coordbox')) return;
      const r = mc.getBoundingClientRect();
      dragStart = { x: e.clientX - r.left, y: e.clientY - r.top };
      clearDrag();
      dragEl = document.createElement('div');
      dragEl.className = 'inspect-box';
      dragEl.style.left = dragStart.x + 'px';
      dragEl.style.top = dragStart.y + 'px';
      dragEl.style.width = '0px';
      dragEl.style.height = '0px';
      mc.appendChild(dragEl);
    });
    on(mc, 'pointermove', e => {
      if (!active || pickMode !== 'area' || !dragStart || !dragEl) return;
      const r = mc.getBoundingClientRect();
      const cx = e.clientX - r.left, cy = e.clientY - r.top;
      dragEl.style.left = Math.min(dragStart.x, cx) + 'px';
      dragEl.style.top = Math.min(dragStart.y, cy) + 'px';
      dragEl.style.width = Math.abs(cx - dragStart.x) + 'px';
      dragEl.style.height = Math.abs(cy - dragStart.y) + 'px';
    });
    on(mc, 'pointerup', e => {
      if (!active || pickMode !== 'area' || !dragStart) return;
      const r = mc.getBoundingClientRect();
      const cx = e.clientX - r.left, cy = e.clientY - r.top;
      const x = Math.min(dragStart.x, cx), y = Math.min(dragStart.y, cy);
      const w = Math.abs(cx - dragStart.x), h = Math.abs(cy - dragStart.y);
      clearDrag();
      if (w < 16 || h < 16) {
        selectSpotAtContainerPoint(L.point(cx, cy));
        return;
      }
      const snap = captureViewportCrop(x, y, w, h);
      const centerPt = L.point(x + w / 2, y + h / 2);
      const ll = latLonForPoint(centerPt);
      clearMarker();
      marker = L.marker(map.containerPointToLatLng(centerPt), { icon: L.divIcon({ className: '', html: '<div class="inspect-mark"></div>' }), interactive: false, keyboard: false }).addTo(map);
      renderConfirmation(Object.assign(snap, { lat: ll ? ll.lat : null, lon: ll ? ll.lon : null, rect: [x, y, w, h] }));
    });

    function open() {
      active = true;
      btnEl.classList.add('on');
      setMapCursor();
      renderIdle();
    }
    function close() {
      active = false;
      btnEl.classList.remove('on');
      panelEl.classList.add('hidden');
      clearMarker();
      clearDrag();
      setMapCursor();
    }
    function inspectAt(ll) {
      active = true;
      pickMode = 'spot';
      btnEl.classList.add('on');
      setMapCursor();
      const pt = map.latLngToContainerPoint(ll);
      selectSpotAtContainerPoint(pt);
    }

    btnEl.classList.remove('hidden');
    btnEl.onclick = () => (active ? close() : open());

    return {
      open,      close,
      inspectAt,
      destroy() {
        close();
        map.off('click', onMapClick);
        cleanups.forEach(f => f());
        btnEl.onclick = null;
      },
    };
  }

  G.RIM_MAPTOOLS = { attach, attachInspect, saveExport, openInMaps };
})(window);
