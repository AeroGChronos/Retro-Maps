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
        ['📌 Save as a find…', () => saveFindDialog(ll.lat, ll.lng)],
      ];
      void f;
      ctxEl.innerHTML = items.map((it, i) => `<button role="menuitem" data-mi="${i}">${esc(it[0])}</button>`).join('');
      ctxEl.classList.remove('hidden');
      const w = ctxEl.offsetWidth, h = ctxEl.offsetHeight; ctxEl.style.left = Math.min(x, G.innerWidth - w - 4) + 'px'; ctxEl.style.top = Math.min(y, G.innerHeight - h - 4) + 'px';
      ctxEl.onclick = ev => { const b = ev.target.closest('[data-mi]'); if (!b) return; ctxEl.classList.add('hidden'); items[+b.dataset.mi][1](); };
    }

    /* ----- panels ----- */
    const panels = ['gotoPanel', 'findsPanel', 'earthPanel'];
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
      map.setView([lat, lon], Math.max(map.getZoom(), zoom || 14));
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
    $('#ovGoto').onclick = gotoPanel;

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
        $('#toolBar').classList.add('hidden'); $('#coordBox').classList.add('hidden'); $('#xhair').classList.add('hidden'); closePanels();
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

  /* ----- 2.0.0-beta.2: Auto-OCR Find bar for both plain sheet viewer (vView) and overlay viewer (vOverlay) ----- */
  function attachFind(ctx) {
    const {map, sheet, mode, toast} = ctx;
    const panelEl = $('#ocrPanel');
    const btnEl = $('#vFind');
    if (!panelEl || !map || !sheet) return null;

    const hlLayer = L.layerGroup().addTo(map);
    const pinLayer = L.layerGroup().addTo(map);
    let matches = [], idx = -1, lastQuery = '', busy = false, dead = false, pollTimer = null;

    const scannedMap = () => ST.get('rim.ocr.scanned', {});
    const isScanned = id => !!(scannedMap()[id] && scannedMap()[id].done);
    const markScanned = (id, tilesDone, tilesTotal) => {
      const m = scannedMap();
      m[id] = {done: true, tilesDone: Number(tilesDone) || 0, tilesTotal: Number(tilesTotal) || 0, at: Date.now()};
      ST.set('rim.ocr.scanned', m);
    };

    const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };

    function renderShell() {
      panelEl.innerHTML = `
        <div class="ocr-row">
          <input id="ocrQ" type="search" placeholder="Find place name on this sheet…" aria-label="Find place name on this sheet" autocomplete="off">
          <button id="ocrGo" class="chip pri" type="button">Find</button>
          <button id="ocrClose" class="x" type="button" aria-label="Close">×</button>
        </div>
        <div id="ocrNav" class="ocr-nav hidden">
          <button id="ocrPrev" class="mini ocr-arrow" type="button" aria-label="Previous result" title="Previous result (Shift+Enter)">◀</button>
          <span id="ocrCount" class="ocr-count"></span>
          <button id="ocrNext" class="mini ocr-arrow" type="button" aria-label="Next result" title="Next result (Enter)">▶</button>
          <span id="ocrLabel" class="ocr-label"></span>
          <button id="ocrMark" class="mini pri" type="button" title="Mark and save this location">📌 Mark</button>
          <button id="ocrSat" class="mini hidden" type="button" title="Open this spot on the satellite overlay">🛰</button>
        </div>
        <div id="ocrStatus" class="ocr-status hidden"></div>`;
      const qIn = panelEl.querySelector('#ocrQ');
      panelEl.querySelector('#ocrGo').onclick = () => runSearch(qIn.value, false);
      panelEl.querySelector('#ocrClose').onclick = () => close();
      panelEl.querySelector('#ocrPrev').onclick = () => step(-1);
      panelEl.querySelector('#ocrNext').onclick = () => step(1);
      panelEl.querySelector('#ocrMark').onclick = () => markCurrent();
      panelEl.querySelector('#ocrSat').onclick = () => openSatCurrent();
      qIn.onkeydown = e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const curQ = qIn.value.trim();
          if (curQ && curQ === lastQuery && matches.length > 1 && !busy) step(e.shiftKey ? -1 : 1);
          else runSearch(curQ, false);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          close();
        }
      };
    }

    function setStatus(html) {
      const el = panelEl.querySelector('#ocrStatus');
      if (!el) return;
      if (!html) { el.innerHTML = ''; el.classList.add('hidden'); return; }
      el.innerHTML = html;
      el.classList.remove('hidden');
      const cancelBtn = el.querySelector('#ocrCancel');
      if (cancelBtn) cancelBtn.onclick = async () => {
        const SM = G.RIM_SMART, api = SM && SM.nativeApi();
        if (api && api.ocrCancel) { try { await api.ocrCancel(); } catch (_) {} }
        stopPoll(); busy = false;
        setStatus('<span>OCR scan cancelled.</span>');
      };
      const rescanBtn = el.querySelector('#ocrRescan');
      if (rescanBtn) rescanBtn.onclick = () => runSearch(panelEl.querySelector('#ocrQ').value, true);
      const setBtn = el.querySelector('#ocrSettings');
      if (setBtn) setBtn.onclick = () => { close(); location.hash = '#/about'; };
    }

    function normFold(s) {
      return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function dedupeAndSort(items, query) {
      const fq = normFold(query);
      const kept = [];
      for (const it of items) {
        if (!it || !it.center) continue;
        const nt = normFold(it.text);
        const dup = kept.some(k => {
          if (normFold(k.text) !== nt) return false;
          if (k.pxCenter && it.pxCenter) return Math.hypot(k.pxCenter[0] - it.pxCenter[0], k.pxCenter[1] - it.pxCenter[1]) < 90;
          if (Number.isFinite(k.lat) && Number.isFinite(it.lat)) return Math.hypot(k.lat - it.lat, k.lon - it.lon) < 0.004;
          return false;
        });
        if (!dup) kept.push(it);
      }
      const rank = it => {
        const nt = normFold(it.text);
        const exact = nt === fq ? 0 : nt.startsWith(fq) ? 1 : nt.includes(fq) ? 2 : 3;
        const srcRank = it.source === 'OCR' ? 0 : 1;
        return exact * 10 + srcRank;
      };
      kept.sort((a, b) => rank(a) - rank(b) || (b.confidence || 0) - (a.confidence || 0));
      return kept;
    }

    async function queryIndex(api, query) {
      if (!api || typeof api.ocrSearch !== 'function') return [];
      const SM = G.RIM_SMART;
      const terms = [query];
      if (SM && typeof SM.expandVariants === 'function') {
        for (const v of SM.expandVariants(query).slice(0, 4)) {
          if (v && !terms.some(t => t.toLowerCase() === v.toLowerCase())) terms.push(v);
        }
      }
      const all = [];
      for (const t of terms) {
        try {
          const hs = await api.ocrSearch(t, sheet.id, 50);
          if (Array.isArray(hs)) all.push(...hs);
        } catch (_) {}
      }
      return all;
    }

    function buildMatches(ocrHits, query) {
      const out = [];
      for (const h of ocrHits) {
        if (!h || !h.text) continue;
        const mapped = ctx.hitToMap ? ctx.hitToMap(h) : null;
        if (!mapped || !mapped.center) continue;
        const box = h.bbox_px || h.bboxPx;
        const pxCenter = Array.isArray(box) && box.length === 4 ? [(+box[0] + +box[2]) / 2, (+box[1] + +box[3]) / 2] : null;
        out.push(Object.assign({text: h.text, source: 'OCR', confidence: Number(h.confidence) || 0, hit: h, pxCenter}, mapped));
      }
      if (typeof ctx.placesOnSheet === 'function' && typeof ctx.placeToMap === 'function') {
        for (const p of ctx.placesOnSheet(query).slice(0, 20)) {
          const mapped = ctx.placeToMap(p);
          if (!mapped || !mapped.center) continue;
          out.push(Object.assign({text: p.name, sub: p.sub || '', source: 'Catalogue', confidence: 0.5, place: p}, mapped));
        }
      }
      return dedupeAndSort(out, query);
    }

    function paintNav() {
      const nav = panelEl.querySelector('#ocrNav');
      if (!nav) return;
      if (!matches.length || idx < 0) { nav.classList.add('hidden'); return; }
      nav.classList.remove('hidden');
      const m = matches[idx];
      const prevBtn = panelEl.querySelector('#ocrPrev');
      const nextBtn = panelEl.querySelector('#ocrNext');
      prevBtn.disabled = matches.length <= 1;
      nextBtn.disabled = matches.length <= 1;
      panelEl.querySelector('#ocrCount').textContent = `${idx + 1} / ${matches.length}`;
      panelEl.querySelector('#ocrLabel').innerHTML = `<b>${esc(m.text)}</b><span class="ocr-badge">${esc(m.source)}</span>`;
      const satBtn = panelEl.querySelector('#ocrSat');
      if (satBtn) satBtn.classList.toggle('hidden', !(mode === 'sheet' && ctx.canOverlay && Number.isFinite(m.lat) && Number.isFinite(m.lon)));
    }

    function focusMatch(i) {
      if (!matches.length) return;
      idx = ((i % matches.length) + matches.length) % matches.length;
      const m = matches[idx];
      hlLayer.clearLayers();
      if (m.poly && m.poly.length >= 3) {
        L.polygon(m.poly, {color: '#d92d20', weight: 2.5, fillColor: '#ffd700', fillOpacity: 0.25, interactive: false}).addTo(hlLayer);
      } else if (m.bounds) {
        L.rectangle(m.bounds, {color: '#d92d20', weight: 2.5, fillColor: '#ffd700', fillOpacity: 0.25, interactive: false}).addTo(hlLayer);
      }
      L.marker(m.center, {icon: L.divIcon({className: '', html: '<div class="ocrMark"></div>'}), interactive: false, keyboard: false})
        .bindTooltip(esc(m.text), {direction: 'top', offset: [0, -12]})
        .addTo(hlLayer);
      const targetZoom = Number.isFinite(m.zoom) ? Math.max(map.getZoom(), m.zoom) : map.getZoom();
      map.setView(m.center, targetZoom, {animate: false});
      if (typeof ctx.onJump === 'function') ctx.onJump(m);
      paintNav();
    }

    function step(delta) {
      if (matches.length <= 1) return;
      focusMatch(idx + delta);
    }

    function markCurrent() {
      if (idx < 0 || !matches[idx]) return;
      const m = matches[idx];
      // Always place a visible pin marker on the viewer map
      L.marker(m.center, {icon: L.divIcon({className: '', html: '<div class="ocrPin"></div>'}), title: m.text})
        .bindTooltip(esc(m.text), {direction: 'top', offset: [0, -10]})
        .addTo(pinLayer);
      if (typeof ctx.onMark === 'function') ctx.onMark(m);
      else if (toast) toast(`Marked “${m.text}” on ${sheet.no}`);
    }

    function openSatCurrent() {
      if (idx < 0 || !matches[idx]) return;
      const m = matches[idx];
      if (!Number.isFinite(m.lat) || !Number.isFinite(m.lon)) return;
      location.hash = `#/overlay/${encodeURIComponent(sheet.id)}?lat=${m.lat.toFixed(5)}&lon=${m.lon.toFixed(5)}`;
    }

    async function runSearch(rawQ, forceRescan) {
      const q = String(rawQ || '').trim();
      if (!q) { matches = []; idx = -1; hlLayer.clearLayers(); paintNav(); setStatus(''); return; }
      if (busy) return;
      lastQuery = q;
      const SM = G.RIM_SMART;
      const api = SM && typeof SM.nativeApi === 'function' ? SM.nativeApi() : null;

      let ocrHits = !forceRescan ? await queryIndex(api, q) : [];
      if (dead) return;

      let scanErr = '';
      // Auto-run OCR on this selected sheet whenever the user searches and it hasn't been scanned yet
      if (api && typeof api.ocrScanSheet === 'function' && (forceRescan || (ocrHits.length === 0 && !isScanned(sheet.id)))) {
        busy = true;
        try {
          if (!ST.isDownloaded(sheet.id)) {
            setStatus(`<span>Saving ${esc(sheet.no)} for OCR…</span>`);
            await ST.download(sheet, (got, tot) => {
              if (dead) return;
              const pct = tot ? Math.round(100 * got / tot) + '%' : (got / 1048576).toFixed(1) + ' MB';
              setStatus(`<span>Saving ${esc(sheet.no)} for OCR… ${esc(pct)}</span>`);
            });
            if (typeof ctx.onSaved === 'function') ctx.onSaved();
          }
          if (dead) return;
          setStatus(`<span>Reading sheet text (OCR)…</span><button id="ocrCancel" class="mini" type="button">Cancel</button>`);
          if (typeof api.ocrStatus === 'function') {
            pollTimer = setInterval(async () => {
              if (dead || !busy) return stopPoll();
              try {
                const st = await api.ocrStatus();
                if (st && st.tiles_total > 0) {
                  setStatus(`<span>Reading sheet text (OCR)… ${st.tiles_done || 0} / ${st.tiles_total} tiles</span><button id="ocrCancel" class="mini" type="button">Cancel</button>`);
                }
              } catch (_) {}
            }, 500);
          }
          const st = await api.ocrScanSheet(sheet.id, 'DATA', 'sheets/' + ST.fname(sheet.id), ctx.fullW || sheet.w || 4000, ctx.fullH || sheet.h || 4000);
          stopPoll();
          if (dead) return;
          if (st && (!st.last_error || st.tiles_done > 0)) {
            markScanned(sheet.id, st.tiles_done, st.tiles_total);
          }
          ocrHits = await queryIndex(api, q);
        } catch (e) {
          stopPoll();
          scanErr = ST.errText(e);
        } finally {
          busy = false;
        }
      }
      if (dead) return;

      matches = buildMatches(ocrHits, q);
      if (matches.length) {
        focusMatch(0);
        const note = scanErr ? `<span>${esc(scanErr)}</span>` : '<span>Printed names sit near, not directly on, the actual location.</span>';
        setStatus(note);
      } else {
        idx = -1; hlLayer.clearLayers(); paintNav();
        if (scanErr) {
          const needsPack = /pack|runtime|download|model|missing|not found/i.test(scanErr);
          setStatus(`<span>${esc(scanErr)}</span>${needsPack ? '<button id="ocrSettings" class="mini pri" type="button">Settings</button>' : ''}`);
        } else if (!api) {
          setStatus(`<span>No match for “${esc(q)}”. Full OCR scanning runs in the Android ARM64 and Desktop apps.</span>`);
        } else {
          setStatus(`<span>No match for “${esc(q)}” on this sheet.</span><button id="ocrRescan" class="mini" type="button">Re-scan OCR</button>`);
        }
      }
    }

    function open(initialQuery) {
      if (!panelEl.querySelector('#ocrQ')) renderShell();
      panelEl.classList.remove('hidden');
      if (btnEl) btnEl.classList.add('on');
      const qIn = panelEl.querySelector('#ocrQ');
      if (typeof initialQuery === 'string' && initialQuery.trim()) {
        qIn.value = initialQuery.trim();
        runSearch(qIn.value, false);
      } else {
        qIn.focus();
        qIn.select();
      }
    }

    function close() {
      stopPoll();
      panelEl.classList.add('hidden');
      if (btnEl) btnEl.classList.remove('on');
      hlLayer.clearLayers();
    }

    function toggle() {
      if (panelEl.classList.contains('hidden')) open();
      else close();
    }

    if (btnEl) btnEl.onclick = toggle;

    return {
      open,
      close,
      toggle,
      search: (q, force) => { if (!panelEl.querySelector('#ocrQ')) renderShell(); panelEl.classList.remove('hidden'); panelEl.querySelector('#ocrQ').value = q || ''; return runSearch(q, !!force); },
      next: () => step(1),
      prev: () => step(-1),
      matches: () => matches.slice(),
      destroy() {
        dead = true;
        stopPoll();
        panelEl.classList.add('hidden');
        panelEl.innerHTML = '';
        if (btnEl) { btnEl.classList.remove('on'); btnEl.onclick = null; }
        try { map.removeLayer(hlLayer); map.removeLayer(pinLayer); } catch (_) {}
      },
    };
  }

  G.RIM_MAPTOOLS = {attach, attachFind, finds, saveExport, shareExport, openInMaps};
})(typeof window !== 'undefined' ? window : globalThis);
