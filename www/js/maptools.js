/* Retro India Maps 1.3.2 — tools on the "sheet on modern map" view (MIT):
   base map switch (street/satellite), flicker, live coordinate readout with accuracy, copy / open in other map apps,
   go-to-coordinates, saved finds with export, Open in Google Earth (KMZ), GPS dot, OCR text search, place-name jump. */
(function (G) {
  'use strict';
  const C = G.RIM_COORDS, EX = G.RIM_EXPORT, OCR = G.RIM_OCR, BM = G.RIM_BASEMAP, ST = G.RIM_STORE;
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
      if (kind === 'sat') { baseLayer = satLayer.addTo(map); return; }
      try { const l = await BM.streetLayer(); if (my !== baseSeq) return; baseLayer = l.addTo(map); }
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
    function sheetErr() { const n = ctx.pins(); return n >= 3 ? 60 : n >= 1 ? 120 : 300; }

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
      if (!cur) { const c = map.getCenter(); cur = {lat: c.lat, lon: c.lng}; }
      $('#coordTxt').textContent = C.format(cur.lat, cur.lon, fmtPref());
      $('#coordAcc').textContent = accuracyText();
      $('#coordFmt').textContent = fmtPref() === 'dms' ? 'Decimal' : 'DMS';
    }
    const fromMouse = e => { cur = {lat: e.latlng.lat, lon: e.latlng.lng}; paintCoord(); };
    map.on('mousemove', fromMouse);
    const centre = () => { if (touch()) { const c = map.getCenter(); cur = {lat: c.lat, lon: c.lng}; paintCoord(); } };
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
    const panels = ['ocrPanel', 'gotoPanel', 'findsPanel', 'earthPanel'];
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
      cur = {lat, lon}; paintCoord();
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
    function saveFindDialog(lat, lon) {
      const p = panel('findsPanel', 'Save a find', `<div class="hint">${esc(C.decimal(lat, lon))} · ${esc(C.dms(lat, lon))}</div>
        <div class="row2"><input type="text" id="findName" placeholder="Name (e.g. old bridge piers)" aria-label="Find name"></div>
        <div class="row2"><textarea id="findNote" rows="3" placeholder="Note" aria-label="Note"></textarea></div>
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

    /* ----- OCR text search ----- */
    const hitLayer = L.layerGroup().addTo(map);
    let ocrWords = null;
    const wordLL = w => { const g = ctx.geo(); return g.toLatLng((w.b[0] + w.b[2]) / 2, (w.b[1] + w.b[3]) / 2); };
    function drawHits(list) {
      hitLayer.clearLayers();
      const g = ctx.geo();
      for (const w of list) {
        const c = [[w.b[0], w.b[1]], [w.b[2], w.b[1]], [w.b[2], w.b[3]], [w.b[0], w.b[3]]].map(([x, y]) => g.toLatLng(x, y));
        L.polygon(c, {className: 'ocrhit', color: '#c98a00', weight: 2, fillColor: '#ffd84a', fillOpacity: 0.35, interactive: false}).addTo(hitLayer);
      }
    }
    async function ocrPanel() {
      const p = panel('ocrPanel', 'Find text on this sheet', `
        <div class="row2"><input type="search" id="ocrQ" placeholder="A name printed on the old sheet…" aria-label="Text to find"></div>
        <div id="ocrStat" class="hint"></div><div class="prog" id="ocrProg"><i></i></div>
        <div class="row2" id="ocrCtl"></div>
        <div id="ocrGaz"></div>
        <div id="ocrRes"></div>`);
      const q = p.querySelector('#ocrQ'); q.focus();
      const stat = p.querySelector('#ocrStat'), prog = p.querySelector('#ocrProg i'), ctl = p.querySelector('#ocrCtl');
      const refreshIdx = async () => { const ix = await OCR.indexOf(s.id); ocrWords = ix ? ix.words : null; return ix; };
      const paintStatus = st => {
        if (!p.isConnected || p.classList.contains('hidden')) return;
        if (!st) { stat.textContent = 'This sheet has not been read yet. Reading it finds the printed names on this device (a few minutes for a full sheet).'; prog.style.width = '0'; ctl.innerHTML = '<button class="chip pri" id="ocrStart">Read this sheet</button>'; }
        else if (st.state === 'running') { stat.textContent = `Reading the sheet… ${Math.round(100 * st.done / Math.max(1, st.total))}% · ${st.words} text lines found`; prog.style.width = (100 * st.done / Math.max(1, st.total)) + '%'; ctl.innerHTML = '<button class="chip" id="ocrCancel">Cancel</button>'; }
        else if (st.state === 'cancelled' || st.state === 'partial') { stat.textContent = `Stopped at ${Math.round(100 * st.done / Math.max(1, st.total))}% · ${st.words} text lines found. Search works on what was read.`; prog.style.width = (100 * st.done / Math.max(1, st.total)) + '%'; ctl.innerHTML = '<button class="chip pri" id="ocrStart">Continue reading</button>'; }
        else if (st.state === 'error') { stat.textContent = 'Could not read the sheet: ' + (OCR.status(s.id) && '' || 'error'); ctl.innerHTML = '<button class="chip" id="ocrStart">Try again</button>'; }
        else { stat.textContent = `Sheet read · ${st.words} text lines indexed (kept on this device).`; prog.style.width = '100%'; ctl.innerHTML = '<button class="chip" id="ocrDrop">Delete this index</button>'; }
        const st1 = ctl.querySelector('#ocrStart'); if (st1) st1.onclick = () => { OCR.start(s.id, ctx.src, onProg); };
        const c1 = ctl.querySelector('#ocrCancel'); if (c1) c1.onclick = () => OCR.cancel(s.id);
        const d1 = ctl.querySelector('#ocrDrop'); if (d1) d1.onclick = async () => { await OCR.dropIndex(s.id); ocrWords = null; paintStatus(null); runSearch(); };
      };
      const onProg = st => { paintStatus(st); if (st.state !== 'running' || st.done % 2 === 0) { OCR.indexOf(s.id).then(ix => { ocrWords = ix ? ix.words : ocrWords; runSearch(); }); } };
      const ix = await refreshIdx();
      const live = OCR.status(s.id);
      paintStatus(live || (ix ? {state: ix.complete ? 'done' : 'partial', done: (ix.pieces || []).length, total: OCR.pieces(ctx.src.width, ctx.src.height).length, words: (ix.words || []).length} : null));
      function runSearch() {
        const v = q.value.trim(); const res = p.querySelector('#ocrRes'), gaz = p.querySelector('#ocrGaz');
        if (v.length < 2) { res.innerHTML = ''; gaz.innerHTML = ''; drawHits([]); return; }
        // gazetteer places on this sheet (town/station lists)
        const inSheet = ctx.placesOnSheet(v).slice(0, 6);
        gaz.innerHTML = inSheet.length ? '<div class="hint">From the place and station lists:</div>' + inSheet.map((pl, i) => `<button class="res" data-gz="${i}"><b>${esc(pl.name)}</b><small>${esc(pl.sub)}</small></button>`).join('') : '';
        gaz._items = inSheet;
        const hits = ocrWords ? OCR.search(ocrWords, v, 40) : [];
        res.innerHTML = (ocrWords ? `<div class="hint">Printed on the sheet (OCR)${hits.length ? '' : ': no match'}:</div>` : '') + hits.map((w, i) => `<button class="res" data-ocr="${i}"><b>${esc(w.t)}</b><small>${esc(C.decimal(...wordLL(w)))} · match ${Math.round(w.score * 100)}%</small></button>`).join('');
        res._items = hits; drawHits(hits);
      }
      q.oninput = runSearch;
      p.onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.ocr != null) { const w = p.querySelector('#ocrRes')._items[+b.dataset.ocr]; const ll = wordLL(w); drawHits([w]); showBesidePanel(ll, Math.max(map.getZoom(), 14)); cur = {lat: ll[0], lon: ll[1]}; paintCoord(); }
        if (b.dataset.gz != null) { const pl = p.querySelector('#ocrGaz')._items[+b.dataset.gz]; gotoLL(pl.lat, pl.lon, 14); showBesidePanel([pl.lat, pl.lon], map.getZoom()); }
      };
      runSearch();
    }
    $('#ovFind').onclick = ocrPanel;

    /* ----- place-name jump ----- */
    if (ctx.jump) { gotoLL(ctx.jump[0], ctx.jump[1], 14); }
    centre(); paintCoord();

    return {
      destroy() {
        cleanups.forEach(f => f()); setFlicker(false); stopGps();
        $('#toolBar').classList.add('hidden'); $('#coordBox').classList.add('hidden'); $('#xhair').classList.add('hidden'); closePanels();
        $('#ctx').classList.add('hidden');
        map.off('contextmenu');
      },
      flicker() { setFlicker(!flick); },
      search: ocrPanel,
      base: () => base,
      setBase,
      gpsOn: () => gps.on,
    };
  }

  G.RIM_MAPTOOLS = {attach, finds, saveExport, openInMaps};
})(typeof window !== 'undefined' ? window : globalThis);
