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
      const run = () => {
        const ll = C.parse(inp.value);
        if (!ll) { p.querySelector('#gotoErr').textContent = 'Could not read those coordinates. Try e.g. 24.869, 92.578'; return; }
        // Prevent a quick touch tap on Go right after opening the panel from triggering Leaflet double-tap zoom on #vMap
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
      crosshairLL,
      setCoord(lat, lon) { cur = {lat, lon}; paintCoord(); },
    };
  }


  /* ----- v23: Inspect tap / under-crosshair reads ONLY the single label directly under the point -----
     OCR returns every detected line of the spot crop with bbox_px in crop-image pixels. For a spot we keep only the
     label whose box contains the tapped point / crosshair centre. Words of the same printed label (same baseline,
     separated by no more than a normal word space) are joined; neighbouring labels are never added, and there is no
     fallback to other detected text. Nothing directly under the point -> ''. Drag-area selection is unchanged. */
  function spotPointInCrop(crop) {
    if (!crop || !Array.isArray(crop.rect) || !Array.isArray(crop.centerPt) || !(crop.width > 0) || !(crop.height > 0)) return null;
    const [x, y, rw, rh] = crop.rect;
    const w = Math.max(16, rw), h = Math.max(16, rh);   // captureViewportCrop clamps tiny rectangles to 16 px
    return { x: (crop.centerPt[0] - x) / w * crop.width, y: (crop.centerPt[1] - y) / h * crop.height };
  }
  function labelUnderPoint(lines, pt) {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y) || !Array.isArray(lines)) return '';
    const items = [];
    for (const l of lines) {
      if (!l || typeof l === 'string') continue;          // no geometry: cannot tell what is under the point
      const text = String(l.text || '').trim();
      const b = l.bbox_px;
      if (!text || !Array.isArray(b) || b.length < 4) continue;
      const [x0, y0, x1, y1] = b.map(Number);
      if (![x0, y0, x1, y1].every(Number.isFinite)) continue;
      const box = { text, x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
      // The detector pads every box (padY = max(4, 0.25*h), padX = max(6, 0.35*h) of the text height), so padded boxes of
      // neighbouring labels overlap empty space and each other. Undo that padding to get the printed extent.
      const H = box.y1 - box.y0;
      let bh = H / 1.5, padY = 0.25 * bh;
      if (padY < 4) { padY = Math.min(4, H / 4); bh = Math.max(1, H - 2 * padY); }
      const padX = Math.max(6, 0.35 * bh);
      const sx = Math.min(padX, (box.x1 - box.x0) / 4);
      box.tx0 = box.x0 + sx; box.tx1 = box.x1 - sx;
      box.ty0 = box.y0 + Math.min(padY, H / 4); box.ty1 = box.y1 - Math.min(padY, H / 4);
      box.th = Math.max(1, bh);
      items.push(box);
    }
    const inside = it => pt.x >= it.tx0 && pt.x <= it.tx1 && pt.y >= it.ty0 && pt.y <= it.ty1;
    const hits = items.filter(inside);
    if (!hits.length) return '';
    // If printed extents still overlap, the label whose centre is nearest is the one under the point.
    const d2 = it => { const dx = pt.x - (it.tx0 + it.tx1) / 2, dy = pt.y - (it.ty0 + it.ty1) / 2; return dx * dx + dy * dy; };
    hits.sort((a, b) => d2(a) - d2(b));
    const seed = hits[0];
    const sameLabel = (a, b) => {
      const ov = Math.min(a.ty1, b.ty1) - Math.max(a.ty0, b.ty0);
      if (ov < 0.5 * Math.min(a.ty1 - a.ty0, b.ty1 - b.ty0)) return false;   // different line / stacked labels
      if (Math.max(a.th, b.th) > 2 * Math.min(a.th, b.th)) return false;
      const gap = Math.max(a.tx0, b.tx0) - Math.min(a.tx1, b.tx1);            // printed gap between the two words
      return gap <= 1.25 * (a.th + b.th) / 2;                                  // a word space, not a gap between labels
    };
    // Grow left/right along the same printed line while the next word belongs to the same label.
    const group = [seed];
    let grew = true;
    while (grew) {
      grew = false;
      const left = group.reduce((m, g) => g.tx0 < m.tx0 ? g : m, group[0]);
      const right = group.reduce((m, g) => g.tx1 > m.tx1 ? g : m, group[0]);
      let best = null, bestGap = Infinity;
      for (const it of items) {
        if (group.includes(it)) continue;
        const cx = (it.tx0 + it.tx1) / 2;
        let gap = null;
        if (cx < (left.tx0 + left.tx1) / 2 && it.tx0 < left.tx0 && sameLabel(left, it)) gap = left.tx0 - it.tx1;
        else if (cx > (right.tx0 + right.tx1) / 2 && it.tx1 > right.tx1 && sameLabel(right, it)) gap = it.tx0 - right.tx1;
        if (gap != null && gap < bestGap) { best = it; bestGap = gap; }
      }
      if (best) { group.push(best); grew = true; }
    }
    group.sort((a, b) => a.tx0 - b.tx0);
    return group.map(g => g.text).join(' ').replace(/\s+/g, ' ').trim();
  }

  /* ----- Localized Spot / Area Inspect (Text & Image Cue Recognition) -----
     Reads ONLY the user's tapped/crosshair spot or dragged selection box.
     Crops directly from the decoded sheet image using exact CRS/Georef inverse coordinates
     (accurate after panning, zooming, rotation, skew, and alignment pins).
     Never scans the whole sheet and never downloads extra tiles. */
  function attachInspect(ctx) {
    const { map, sheet, mode, toast, D, getGeo, getSheetSource, onSearchTerm, onSaveFind, onOpenExternal } = ctx;
    const panelEl = $('#inspectPanel');
    const btnEl = $('#vInspect');
    const xhEl = $('#xhair');
    if (!panelEl || !btnEl) return { open: () => {}, close: () => {}, inspectAt: () => {}, destroy: () => {} };

    let active = false;
    let pickMode = 'spot'; // 'spot' | 'area'
    let picking = false;
    let marker = null;
    let captureEl = null;
    let dragEl = null;
    let dragStart = null;
    let lastCrop = null;
    let xhairWasHidden = null;
    let fibisSeq = 0;          // v21: ignores stale FIBIwiki responses after a new selection
    let fibisState = null;     // { query, results, articles, index, status, error }
    const FB = () => G.RIM_FIBIS;
    const fibisEligible = () => { const F = FB(); return !!(F && typeof F.isPreIndependenceSheet === 'function' && F.isPreIndependenceSheet(sheet)); };
    const cleanups = [];

    const on = (el, ev, fn, opts) => { el.addEventListener(ev, fn, opts); cleanups.push(() => el.removeEventListener(ev, fn, opts)); };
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

    function showCrosshair(show) {
      if (!xhEl) return;
      if (show) {
        if (xhairWasHidden === null) xhairWasHidden = xhEl.classList.contains('hidden');
        xhEl.classList.remove('hidden');
      } else if (xhairWasHidden !== null) {
        if (xhairWasHidden && (mode === 'sheet' || document.body.dataset.input === 'mouse')) {
          xhEl.classList.add('hidden');
        }
        xhairWasHidden = null;
      }
    }

    /** Exact container point (px relative to #vMap) of the visible center crosshair #xhair. */
    function crosshairContainerPoint() {
      const mr = map.getContainer().getBoundingClientRect();
      if (xhEl && !xhEl.classList.contains('hidden')) {
        const xr = xhEl.getBoundingClientRect();
        if (xr.width > 0 && xr.height > 0) {
          return L.point(xr.left + xr.width / 2 - mr.left, xr.top + xr.height / 2 - mr.top);
        }
      }
      const sz = map.getSize();
      return L.point(sz.x / 2, sz.y / 2);
    }

    /**
     * Exact crop of viewport rectangle (x, y, rw, rh) in #vMap container px.
     * Primary path: crops directly from the decoded sheet image using exact inverse CRS / Georef mapping.
     * Fallback path (e.g. desktop tile pyramid): composites visible non-basemap tiles.
     */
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

      // Path 1A: Plain sheet viewer with decoded image (L.CRS.Simple: lng = px_x, lat = -px_y)
      if (srcInfo && srcInfo.kind === 'plain' && srcInfo.img && srcInfo.img.naturalWidth) {
        const im = srcInfo.img;
        const tl = map.containerPointToLatLng(L.point(x, y));
        const br = map.containerPointToLatLng(L.point(x + w, y + h));
        const kx = im.naturalWidth / (srcInfo.w || im.naturalWidth);
        const ky = im.naturalHeight / (srcInfo.h || im.naturalHeight);
        const sx0 = tl.lng * kx, sy0 = -tl.lat * ky;
        const sx1 = br.lng * kx, sy1 = -br.lat * ky;
        const sw = sx1 - sx0, sh = sy1 - sy0;
        if (sw > 1 && sh > 1) {
          // Clamp to image bounds while preserving exact placement inside the crop canvas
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

      // Path 1B: Overlay viewer with decoded image + exact Georef (handles pan, zoom, rotation, skew, pins!)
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
          // Source image coordinates at TL, TR, BL of the destination crop canvas:
          // p(u, v) = P0 + u * U + v * V, where u = dx/cw in [0,1], v = dy/ch in [0,1]
          const x0 = pTL[0] * kx, y0 = pTL[1] * ky;
          const ux = (pTR[0] - pTL[0]) * kx / cw, uy = (pTR[1] - pTL[1]) * ky / cw;
          const vx = (pBL[0] - pTL[0]) * kx / ch, vy = (pBL[1] - pTL[1]) * ky / ch;
          const det = ux * vy - vx * uy;
          if (Math.abs(det) > 1e-8) {
            // Invert 2x2 matrix [[ux, vx], [uy, vy]] to map source image (sx, sy) -> dest crop (dx, dy)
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

      // Path 2: Fallback for tile pyramids (e.g. desktop vTiles without a single decoded <img>)
      if (!drew) {
        const container = map.getContainer();
        const cr = container.getBoundingClientRect();
        const nodes = container.querySelectorAll('.leaflet-sheet-pane canvas, .leaflet-sheet-pane img, .leaflet-tile-pane canvas.rim-sheet-tile, .leaflet-tile-pane img.leaflet-tile');
        nodes.forEach(node => {
          if (node.closest && node.closest('.maplibregl-map')) return;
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
          try { g.drawImage(node, sx, sy, sw, sh, dx, dy, dw, dh); drew = true; } catch (_) {}
        });
      }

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
        if (geo && typeof geo.toLatLng === 'function') {
          const lp = map.containerPointToLatLng(pt);
          // In plain CRS.Simple viewer, lat = -y, lng = x
          const res = geo.toLatLng(lp.lng, -lp.lat);
          if (res && isFinite(res[0]) && isFinite(res[1])) return { lat: res[0], lon: res[1] };
        }
      }
      return null;
    }

    /** Slim floating bar while picking/dragging so the center crosshair & map stay completely unobstructed. */
    function renderPickingBar() {
      picking = true;
      panelEl.classList.add('picking');
      panelEl.classList.remove('hidden');
      const isArea = pickMode === 'area';
      panelEl.innerHTML = `<div class="inspect-pick-row">
        ${!isArea ? '<button type="button" class="chip pri" id="insCrosshairBtn">📍 Read under crosshair</button>' : '<span class="hint">Drag a box over the label or symbol on the map…</span>'}
        <button type="button" class="chip${!isArea ? ' on' : ''}" id="insModeSpot">📍 Crosshair / Tap</button>
        <button type="button" class="chip${isArea ? ' on' : ''}" id="insModeArea">▭ Drag area</button>
        <button type="button" class="x" id="insClose" aria-label="Close">×</button>
      </div>`;
      panelEl.querySelector('#insClose').onclick = close;
      const xhBtn = panelEl.querySelector('#insCrosshairBtn');
      if (xhBtn) xhBtn.onclick = () => selectSpotAtContainerPoint(crosshairContainerPoint());
      panelEl.querySelector('#insModeSpot').onclick = () => startSpotMode();
      panelEl.querySelector('#insModeArea').onclick = () => startAreaMode();
    }

    function renderExpandedPanel(stateHtml) {
      picking = false;
      removeCapture();
      panelEl.classList.remove('picking');
      panelEl.classList.remove('hidden');
      panelEl.innerHTML = `<h3><span>Inspect spot or area</span><button class="x" id="insClose" aria-label="Close">×</button></h3>
        <div class="inspect-modes">
          <button type="button" class="chip${pickMode === 'spot' ? ' on' : ''}" id="insModeSpot">📍 Crosshair / Tap</button>
          <button type="button" class="chip${pickMode === 'area' ? ' on' : ''}" id="insModeArea">▭ Drag area</button>
        </div>
        <div id="insBody">${stateHtml}</div>`;
      panelEl.querySelector('#insClose').onclick = close;
      panelEl.querySelector('#insModeSpot').onclick = () => startSpotMode();
      panelEl.querySelector('#insModeArea').onclick = () => startAreaMode();
    }

    function renderConfirmation(crop) {
      fibisSeq++;   // a new selection invalidates any FIBIwiki lookup still in flight
      lastCrop = crop;
      const coordLine = crop.lat != null ? `<div class="hint">${esc(C.decimal(crop.lat, crop.lon))}</div>` : '';
      const previewHtml = crop.dataUrl
        ? `<div class="inspect-crop-wrap"><img id="insPreviewImg" src="${crop.dataUrl}" alt="Selected map spot"><div><b>Spot selected</b>${coordLine}<div class="hint" style="margin-top:4px">Confirm below to run localized text &amp; symbol recognition on this crop only.</div></div></div>`
        : `<div class="inspect-crop-wrap"><div><b>Spot selected</b>${coordLine}<div class="hint" style="margin-top:4px">Could not snapshot pixels from this tile, or type the label below to explain it.</div></div></div>`;
      renderExpandedPanel(`${previewHtml}
        <div class="row2">
          <button type="button" class="chip pri" id="insRun">🔍 Read &amp; explain this spot</button>
          <button type="button" class="chip" id="insRepick">Pick another</button>
        </div>
        <div id="insResult"></div>`);
      const runBtn = panelEl.querySelector('#insRun');
      if (runBtn) runBtn.onclick = () => runRecognition(crop);
      const repick = panelEl.querySelector('#insRepick');
      if (repick) repick.onclick = () => { clearMarker(); lastCrop = null; if (pickMode === 'area') startAreaMode(); else startSpotMode(); };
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

      const bestTerm = (exp.cleanTerms && exp.cleanTerms.join(' ')) || text.trim() || (crop.kind === 'spot' ? '' : (near[0] && near[0].p.name)) || '';
      const pseUrl = (RES && RES.HISTORY_SEARCH_ENABLED && bestTerm) ? RES.buildHistorySearchUrl(bestTerm) : null;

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
      ${(() => {
        const links = RES && typeof RES.placeSiteSearchLinks === 'function' && bestTerm ? RES.placeSiteSearchLinks(bestTerm) : [];
        if (!links.length) return '';
        const native = !!(G.RIM_STORE && G.RIM_STORE.native);
        return `<div class="hint" style="margin-top:8px">Search history sites for “${esc(bestTerm)}” (opens in your external browser):</div><div class="ext-links site-search">${links.map(m => `<a class="chip" data-site="${esc(m.id)}" href="${esc(/^https:\/\//i.test(m.url) ? m.url : '#')}"${native ? '' : ' target="_blank" rel="noopener"'} title="${esc(m.desc)}">${esc(m.label)} ↗</a>`).join('')}</div>`;
      })()}
      <div class="row2" style="margin-top:8px;flex-wrap:wrap">
        ${crop.lat != null && typeof onSaveFind === 'function' ? `<button type="button" class="chip" id="insSaveSpot">📌 Save find</button>` : ''}
      </div>`;

      if (fibisEligible()) h += '<div id="insFibis" class="fibis-box" aria-live="polite"></div>';
      box.innerHTML = h;
      if (fibisEligible()) startFibis(text);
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

    /* ----- v21: FIBIwiki summary for a name selected on a pre-independence sheet ----- */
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
      // v22: collapsed dropdown; tapping it opens a scrollable list of the matching article titles.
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

    /**
     * v22: "Open full article" shows the original FIBIwiki page (its own images and styling) in a separate,
     * isolated native view: FibisArticleActivity on Android, a separate window on desktop.
     * The web build (no native view) frames the original page in an in-app overlay instead.
     */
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
          if (crop.kind === 'spot') {
            // v23: tap / under crosshair -> only the single label directly under that point.
            text = labelUnderPoint(lines, spotPointInCrop(crop));
            note = text
              ? `Read the label under the crosshair / tap on-device (${r.engine || 'PP-OCRv5'}).`
              : 'No printed text directly under the crosshair / tap. Try again on the label, or type it above.';
          } else {
            text = lines.map(l => typeof l === 'string' ? l : (l && l.text) || '').filter(Boolean).join(' ').trim();
            note = text
              ? `Read ${lines.length} text line${lines.length === 1 ? '' : 's'} on-device (${r.engine || 'PP-OCRv5'}).`
              : 'No clear printed text detected in this crop. Try dragging a tighter box or type the label above.';
          }
        } catch (e) {
          note = 'On-device OCR unavailable (' + (e && e.message || e) + '). Showing visual map cues & nearby places — or type a label above.';
        }
      } else {
        note = 'Showing visual map cues & nearby catalogued places. Download the optional OCR pack in About > Settings for on-device text reading, or type a label above.';
      }
      renderExplanation(crop, text, note);
    }

    function selectSpotAtContainerPoint(pt) {
      const sz = map.getSize();
      const W = Math.min(220, Math.max(120, Math.round(sz.x * 0.45)));
      const H = Math.min(150, Math.max(96, Math.round(sz.y * 0.25)));
      const x = Math.max(0, Math.min(sz.x - W, Math.round(pt.x - W / 2)));
      const y = Math.max(0, Math.min(sz.y - H, Math.round(pt.y - H / 2)));
      const snap = captureViewportCrop(x, y, W, H);
      const ll = latLonForPoint(pt);
      clearMarker();
      const mapLL = map.containerPointToLatLng(pt);
      marker = L.marker(mapLL, { icon: L.divIcon({ className: '', html: '<div class="inspect-mark"></div>' }), interactive: false, keyboard: false }).addTo(map);
      renderConfirmation(Object.assign(snap, { lat: ll ? ll.lat : null, lon: ll ? ll.lon : null, rect: [x, y, W, H], centerPt: [pt.x, pt.y], kind: 'spot' }));
    }

    function selectAreaRect(x0, y0, x1, y1) {
      const x = Math.min(x0, x1), y = Math.min(y0, y1);
      const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
      if (w < 14 || h < 14) {
        selectSpotAtContainerPoint(L.point((x0 + x1) / 2, (y0 + y1) / 2));
        return;
      }
      const snap = captureViewportCrop(x, y, w, h);
      const centerPt = L.point(x + w / 2, y + h / 2);
      const ll = latLonForPoint(centerPt);
      clearMarker();
      marker = L.marker(map.containerPointToLatLng(centerPt), { icon: L.divIcon({ className: '', html: '<div class="inspect-mark"></div>' }), interactive: false, keyboard: false }).addTo(map);
      const c = Object.assign(snap, { lat: ll ? ll.lat : null, lon: ll ? ll.lon : null, rect: [x, y, w, h], centerPt: [centerPt.x, centerPt.y], kind: 'area' });
      renderConfirmation(c);
      // v21: on pre-independence sheets a dragged name is read straight away and looked up on FIBIwiki in the background.
      if (fibisEligible() && c.dataUrl) runRecognition(c);
    }

    function startSpotMode() {
      fibisSeq++;
      pickMode = 'spot';
      removeCapture();
      showCrosshair(true);
      map.getContainer().style.cursor = 'crosshair';
      renderPickingBar();
    }

    function startAreaMode() {
      fibisSeq++;
      pickMode = 'area';
      removeCapture();
      showCrosshair(false);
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
        const s = dragStart;
        const p = relPt(clientX, clientY);
        removeCapture();
        selectAreaRect(s.x, s.y, p.x, p.y);
      };

      // Real Touch events (Android WebView priority: passive:false + preventDefault + stopPropagation stops pan/zoom/long-press!)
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

      // Desktop mouse events
      let mouseDragging = false;
      captureEl.addEventListener('mousedown', e => {
        if (touchDragging || e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        mouseDragging = true;
        beginDrag(e.clientX, e.clientY);
      });
      const onWinMove = e => { if (!mouseDragging) return; e.preventDefault(); moveDrag(e.clientX, e.clientY); };
      const onWinUp = e => {
        if (!mouseDragging) return;
        mouseDragging = false;
        window.removeEventListener('mousemove', onWinMove);
        window.removeEventListener('mouseup', onWinUp);
        endDrag(e.clientX, e.clientY);
      };
      captureEl.addEventListener('mousedown', () => {
        window.addEventListener('mousemove', onWinMove);
        window.addEventListener('mouseup', onWinUp);
      });
    }

    const onMapClick = e => {
      if (!active || !picking || pickMode !== 'spot') return;
      if (e.originalEvent && e.originalEvent.target && e.originalEvent.target.closest && e.originalEvent.target.closest('#inspectPanel,.ovmenu,.panel,.coordbox')) return;
      const pt = e.containerPoint || map.latLngToContainerPoint(e.latlng);
      selectSpotAtContainerPoint(pt);
    };
    map.on('click', onMapClick);

    function open() {
      active = true;
      btnEl.classList.add('on');
      startSpotMode();
    }
    function close() {
      fibisSeq++;
      fibisState = null;
      closeFibisReader();
      active = false;
      picking = false;
      btnEl.classList.remove('on');
      panelEl.classList.add('hidden');
      panelEl.classList.remove('picking');
      removeCapture();
      clearMarker();
      showCrosshair(false);
      map.getContainer().style.cursor = '';
    }
    function inspectAt(ll) {
      active = true;
      pickMode = 'spot';
      btnEl.classList.add('on');
      const pt = map.latLngToContainerPoint(ll);
      selectSpotAtContainerPoint(pt);
    }

    btnEl.classList.remove('hidden');
    btnEl.onclick = () => (active ? close() : open());

    return {
      open,
      close,
      inspectAt,
      getLastCrop: () => lastCrop,
      destroy() {
        close();
        closeFibisReader();
        map.off('click', onMapClick);
        cleanups.forEach(f => f());
        btnEl.onclick = null;
      },
    };
  }

  G.RIM_MAPTOOLS = { attach, attachInspect, saveExport, openInMaps, labelUnderPoint, spotPointInCrop };
})(window);
