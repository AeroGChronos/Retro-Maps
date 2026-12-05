/* Retro India Maps — main app (MIT licence). Leaflet + plain JS, no build step. */
(function () {
  'use strict';
  const GEO = window.RIM_GEO, ST = window.RIM_STORE, IMG = window.RIM_IMAGE || {}, $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const SRC_ORDER = ['soi-1', 'soi-h', 'soi-q', 'ams', 'soi-m', 'dsal'];
  let CAT = null, SHEETS = [], SRC = {}, GAZ = [], byId = {};
  const state = {enabled: ST.get('rim.enabled', null), online: navigator.onLine, overlay: null, swipe: false, align: false, me: null};
  const toast = (m, ms = 3200) => { const t = $('#toast'); t.textContent = m; t.classList.remove('hidden'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms); };
  const fmtMB = mb => mb == null ? '' : (mb >= 1 ? mb.toFixed(mb < 10 ? 1 : 0) + ' MB' : Math.round(mb * 1024) + ' KB');
  const fmtLL = (la, lo) => Math.abs(la).toFixed(4) + '°' + (la >= 0 ? 'N' : 'S') + ' ' + Math.abs(lo).toFixed(4) + '°' + (lo >= 0 ? 'E' : 'W');

  /* ---------------- map ---------------- */
  const map = L.map('map', {zoomControl: false, attributionControl: true, minZoom: 3, maxZoom: 18, worldCopyJump: true}).setView(ST.get('rim.view', [23.5, 82.5, 5]).slice(0, 2), ST.get('rim.view', [0, 0, 5])[2]);
  L.control.zoom({position: 'bottomleft'}).addTo(map);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
  const applyLook = () => document.body.classList.toggle('oldlook', ST.get('rim.sepia', true));
  applyLook();
  map.createPane('sheets').style.zIndex = 350;
  map.createPane('foot').style.zIndex = 420;
  const footLayer = L.layerGroup().addTo(map), dlLayer = L.layerGroup().addTo(map);
  map.on('moveend', () => { const c = map.getCenter(); ST.set('rim.view', [c.lat, c.lng, map.getZoom()]); });
  let tapPin = null;
  map.on('click', e => { if (state.align) return; showHits(e.latlng.lat, e.latlng.lng); });

  /* ---------------- network ---------------- */
  function setOnline(v) { state.online = v; $('#netBadge').classList.toggle('hidden', v); drawDownloaded(); }
  window.addEventListener('online', () => setOnline(true)); window.addEventListener('offline', () => setOnline(false));

  /* ---------------- data ---------------- */
  async function load() {
    const [c, g] = await Promise.all([fetch('data/catalog.json').then(r => r.json()), fetch('data/gazetteer.json').then(r => r.json())]);
    CAT = c; SHEETS = c.sheets; GAZ = g.places;
    c.sources.forEach(s => SRC[s.id] = s); SHEETS.forEach(s => byId[s.id] = s);
    if (!state.enabled) state.enabled = Object.fromEntries(c.sources.map(s => [s.id, true]));
    window.RIM = {CAT, SHEETS, byId, map, showHits, openOverlay, closeOverlay, ST, state, search, downloadSheet};
    setOnline(navigator.onLine); drawDownloaded();
    document.body.dataset.ready = '1';
  }
  const enabled = s => state.enabled[s.src] !== false;

  /* ---------------- hits at a point ---------------- */
  function sheetsAt(lat, lon) { return SHEETS.filter(s => enabled(s) && GEO.contains(s.b, lat, lon)); }
  function groupSheets(list) {
    const g = {};
    list.forEach(s => { const a = g[s.src] = g[s.src] || {}; (a[s.sc] = a[s.sc] || []).push(s); });
    return SRC_ORDER.filter(k => g[k]).map(k => ({src: k, scales: Object.entries(g[k]).map(([sc, arr]) => ({sc, arr: arr.sort((a, b) => a.no.localeCompare(b.no, 'en', {numeric: true}) || (a.y || 0) - (b.y || 0))}))}));
  }
  function showHits(lat, lon, title) {
    if (tapPin) tapPin.remove();
    tapPin = L.marker([lat, lon], {icon: L.divIcon({className: '', html: '<div class="tapPin"></div>'}), interactive: false}).addTo(map);
    const list = sheetsAt(lat, lon);
    renderList(title || fmtLL(lat, lon), list, `${list.length} sheet${list.length === 1 ? '' : 's'} cover this point`);
  }
  function renderList(title, list, sub) {
    footLayer.clearLayers();
    $('#dTitle').textContent = title;
    let h = `<div class="hint">${esc(sub)}${state.online ? '' : ' · offline: only downloaded sheets can be opened'}</div>`;
    groupSheets(list).forEach(gr => {
      const S = SRC[gr.src];
      h += `<div class="src">${esc(S ? (S.short ? 'Survey of India — ' + S.short : 'US Army Map Service — 1:250,000') : gr.src)}</div>`;
      gr.scales.forEach(sc => {
        h += `<div class="scale">${esc(sc.sc)} · ${sc.arr.length} file${sc.arr.length > 1 ? 's' : ''}</div>`;
        sc.arr.forEach(s => h += sheetRow(s));
      });
    });
    if (!list.length) h += '<p>No sheets in the catalogue cover this point (check Sources &amp; filters).</p>';
    $('#dBody').innerHTML = h; $('#drawer').classList.remove('hidden');
  }
  function sheetRow(s) {
    const dl = ST.isDownloaded(s.id), can = dl || state.online;
    return `<div class="sh" data-id="${esc(s.id)}"><div class="tx"><b>${esc(s.no)}</b><span class="yr">${s.y || '—'}</span>
      <small>${esc(s.name)}${s.pub ? ' · ' + esc(s.pub) : ''}${s.mb ? ' · ' + fmtMB(s.mb) : ''}${dl ? ' · ✓ on device' : ''}</small></div>
      <div class="acts"><button class="chip" data-act="ov" ${can ? '' : 'disabled'}>Overlay</button><button class="chip" data-act="view" ${can ? '' : 'disabled'}>View</button>
      <button class="chip dl ${dl ? 'on' : ''}" data-act="dl" title="${dl ? 'Delete from device' : 'Download for offline use'}">${dl ? '✓' : '⬇'}</button></div></div>`;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const row = b.closest('[data-id]'), s = row && byId[row.dataset.id]; if (!s) return;
    const a = b.dataset.act;
    if (a === 'ov') { openOverlay(s); $('#drawer').classList.add('hidden'); hidePage(); }
    else if (a === 'view') openViewer(s);
    else if (a === 'dl') { if (ST.isDownloaded(s.id)) { if (confirm(`Delete ${s.no} (${s.y}) from this device?`)) ST.remove(s.id).then(() => { refreshRow(row, s); drawDownloaded(); if (!$('#page').classList.contains('hidden') && pageKind === 'dl') showDownloads(); }); }
      else downloadSheet(s, row); }
    else if (a === 'fit') { map.fitBounds([[s.b[0], s.b[1]], [s.b[2], s.b[3]]]); hidePage(); }
  });
  $('#dBody').addEventListener('pointerover', e => { const r = e.target.closest('.sh'); if (!r) return; const s = byId[r.dataset.id]; footLayer.clearLayers();
    L.rectangle([[s.b[0], s.b[1]], [s.b[2], s.b[3]]], {className: 'foot foot-hl', pane: 'foot', interactive: false}).addTo(footLayer); });
  function refreshRow(row, s) { const n = document.createElement('div'); n.innerHTML = sheetRow(s); row.replaceWith(n.firstElementChild); }
  $('#dClose').onclick = () => { $('#drawer').classList.add('hidden'); footLayer.clearLayers(); if (tapPin) { tapPin.remove(); tapPin = null; } };

  async function downloadSheet(s, row) {
    if (!state.online) return toast('You are offline');
    const btn = row && row.querySelector('[data-act=dl]'); if (btn) { btn.disabled = true; btn.textContent = '0%'; }
    try {
      await ST.download(s, (got, tot) => { if (btn) btn.textContent = tot ? Math.round(100 * got / tot) + '%' : (got / 1048576).toFixed(1) + 'M'; });
      toast(`Saved ${s.no} (${s.y}) for offline use`);
    } catch (err) {
      toast('Download failed: ' + ST.errText(err), 7000);
    }
    if (row && row.isConnected) refreshRow(row, s);
    drawDownloaded();
  }
  function drawDownloaded() {
    dlLayer.clearLayers(); if (!CAT) return;
    Object.keys(ST.downloads()).forEach(id => { const s = byId[id]; if (!s) return;
      L.rectangle([[s.b[0], s.b[1]], [s.b[2], s.b[3]]], {className: 'foot foot-dl', pane: 'foot', interactive: false}).addTo(dlLayer); });
  }

  /* ---------------- georeferenced overlay (4-corner projective warp) ---------------- */
  const Warp = L.Layer.extend({
    initialize(url, sheet) { this.url = url; this.sheet = sheet; this.opacity = 0.8; },
    onAdd(m) {
      const img = this.img = L.DomUtil.create('img', 'ovImg leaflet-zoom-animated', m.getPane('sheets'));
      img.alt = ''; img.style.opacity = this.opacity;
      img.onload = () => { this.nat = [img.naturalWidth, img.naturalHeight]; this.update(); this.fire('load'); };
      img.onerror = () => this.fire('error');
      img.src = this.url;
      m.on('zoomanim', this.anim, this); m.on('viewreset zoomend moveend', this.update, this);
    },
    onRemove(m) { m.off('zoomanim', this.anim, this); m.off('viewreset zoomend moveend', this.update, this); this.img.remove(); },
    geoCorners() { const o = ST.align(this.sheet.id); if (o) return o; const b = this.sheet.b; return {tl: [b[2], b[1]], tr: [b[2], b[3]], br: [b[0], b[3]], bl: [b[0], b[1]]}; },
    srcCorners() { const n = GEO.neatline(this.sheet), [w, h] = this.nat; return ['tl', 'tr', 'br', 'bl'].map(k => [n[k][0] * w, n[k][1] * h]); },
    transform(toPt) {
      if (!this.nat) return;
      const g = this.geoCorners(), src = this.srcCorners(), dst = ['tl', 'tr', 'br', 'bl'].map(k => { const p = toPt(L.latLng(g[k])); return [p.x, p.y]; });
      this.img.style.transform = GEO.cssMatrix3d(GEO.homography(src, dst));
      this.img.style.clipPath = 'polygon(' + src.map(p => p[0].toFixed(1) + 'px ' + p[1].toFixed(1) + 'px').join(',') + ')';
    },
    update() { if (this._map) this.transform(ll => this._map.latLngToLayerPoint(ll)); },
    anim(e) { this.transform(ll => this._map._latLngToNewLayerPoint(ll, e.zoom, e.center)); },
    setOpacity(o) { this.opacity = o; if (this.img) this.img.style.opacity = o; },
  });
  async function prepare(url) {
    if (!url || !IMG.displayUrl) return url;
    try { return await IMG.displayUrl(url); } catch (e) { return url; }
  }
  async function sheetUrl(s) {
    const local = await ST.localUrl(s.id);
    if (local) return prepare(local);
    if (!state.online) return null;
    if (!ST.native) return prepare(s.u);
    toast(`Fetching ${s.no} (${fmtMB(s.mb) || 'sheet'})…`, 60000);
    try {
      const u = await ST.fetchTemp(s, (got, tot) => toast(`Fetching ${s.no}: ${tot ? Math.round(100 * got / tot) + '%' : (got / 1048576).toFixed(1) + ' MB'}`, 60000));
      $('#toast').classList.add('hidden');
      return prepare(u);
    } catch (e) {
      toast('Could not fetch the sheet: ' + ST.errText(e), 8000);
      return false;
    }
  }
  async function openOverlay(s) {
    closeOverlay();
    if (state.overlay && state.overlay._display && IMG.release) IMG.release(state.overlay._display);
    const url = await sheetUrl(s); if (url === false) return; if (!url) return toast('Not downloaded, and you are offline');
    const local = ST.isDownloaded(s.id) || ST.native;
    const w = state.overlay = new Warp(url, s);
    w.setOpacity($('#ovOpacity').value / 100);
    $('#ovName').textContent = `${s.no} · ${s.y || ''} · ${s.name}`; $('#ovBar').classList.remove('hidden');
    toast(local ? 'Opening from device…' : `Loading ${fmtMB(s.mb) || 'sheet'} from ${s.src === 'ams' ? 'UT Austin' : 'Zenodo'}…`, 2500);
    w.on('load', () => { toast(s.c ? 'Aligned with measured neatline corners' : 'Placed by sheet number. Use Align to fine-tune.', 2600); });
    w.on('error', () => toast(s.src === 'ams' && !local ? 'UT Austin shows a bot-check page to in-app image loads. Tap ⬇ to download this sheet to the device, then open it.' : 'Could not load the sheet image', 7000));
    w._display = url; w.addTo(map); document.body.dataset.overlay = s.id;
    map.fitBounds([[s.b[0], s.b[1]], [s.b[2], s.b[3]]], {padding: [10, 10], maxZoom: 13});
  }
  function closeOverlay() {
    if (state.overlay) { if (state.overlay._display && IMG.release) IMG.release(state.overlay._display); state.overlay.remove(); state.overlay = null; }
    setSwipe(false); setAlign(false); $('#ovBar').classList.add('hidden'); delete document.body.dataset.overlay;
  }
  $('#ovClose').onclick = closeOverlay;
  $('#ovOpacity').oninput = e => state.overlay && state.overlay.setOpacity(e.target.value / 100);
  $('#ovView').onclick = () => state.overlay && openViewer(state.overlay.sheet);

  /* swipe / compare */
  let swipeX = null;
  function setSwipe(v) {
    state.swipe = v; $('#ovSwipe').classList.toggle('on', v); $('#swipeBar').classList.toggle('hidden', !v);
    if (v && swipeX == null) swipeX = window.innerWidth / 2;
    $('#swipeBar').style.left = swipeX + 'px'; clipSwipe();
  }
  function clipSwipe() {
    const pane = map.getPane('sheets');
    if (!state.swipe) { pane.style.clipPath = ''; return; }
    const top = $('#map').getBoundingClientRect().top;
    const p = map.containerPointToLayerPoint([swipeX, 0]), q = map.containerPointToLayerPoint([0, 0]);
    void top; const B = 1e6;
    pane.style.clipPath = `polygon(${p.x}px ${q.y - B}px, ${p.x + B}px ${q.y - B}px, ${p.x + B}px ${q.y + B}px, ${p.x}px ${q.y + B}px)`;
  }
  map.on('move zoom zoomend viewreset', clipSwipe);
  $('#ovSwipe').onclick = () => setSwipe(!state.swipe);
  (function () { const bar = $('#swipeBar'); let drag = false;
    bar.addEventListener('pointerdown', e => { drag = true; bar.setPointerCapture(e.pointerId); });
    bar.addEventListener('pointermove', e => { if (!drag) return; swipeX = Math.max(10, Math.min(window.innerWidth - 10, e.clientX)); bar.style.left = swipeX + 'px'; clipSwipe(); });
    bar.addEventListener('pointerup', () => drag = false);
  })();

  /* align (drag the four corners) */
  let pins = [], draft = null;
  function setAlign(v) {
    state.align = v; $('#ovAlign').classList.toggle('on', v); $('#alignHelp').classList.toggle('hidden', !v);
    pins.forEach(p => p.remove()); pins = [];
    if (!v || !state.overlay) return;
    const w = state.overlay; draft = JSON.parse(JSON.stringify(w.geoCorners()));
    const realGeo = w.geoCorners.bind(w);
    w.geoCorners = () => draft;
    w._restore = () => { w.geoCorners = realGeo; };
    ['tl', 'tr', 'br', 'bl'].forEach(k => {
      const m = L.marker(draft[k], {draggable: true, icon: L.divIcon({className: '', html: '<div class="pinIcon"></div>', iconSize: [24, 24]})}).addTo(map);
      m.on('drag', () => { const ll = m.getLatLng(); draft[k] = [ll.lat, ll.lng]; w.update(); });
      pins.push(m);
    });
  }
  $('#ovAlign').onclick = () => { if (state.align && state.overlay && state.overlay._restore) state.overlay._restore(); setAlign(!state.align); state.overlay && state.overlay.update(); };
  $('#alignSave').onclick = () => { const w = state.overlay; if (!w) return; ST.setAlign(w.sheet.id, draft); w._restore && w._restore(); setAlign(false); w.update(); toast('Alignment saved for this sheet'); };
  $('#alignReset').onclick = () => { const w = state.overlay; if (!w) return; ST.setAlign(w.sheet.id, null); w._restore && w._restore(); setAlign(false); w.update(); toast('Alignment reset'); };

  /* ---------------- full-screen image viewer ---------------- */
  let vmap = null;
  async function openViewer(s) {
    const url = await sheetUrl(s); if (url === false) return; if (!url) return toast('Not downloaded, and you are offline');
    if (openViewer._url && IMG.release) { IMG.release(openViewer._url); openViewer._url = null; }
    $('#viewer').classList.remove('hidden'); $('#vTitle').textContent = `${s.no} · ${s.y || ''}`; $('#vMsg').textContent = 'Loading…';
    openViewer._url = url;
    if (vmap) { vmap.remove(); vmap = null; }
    vmap = L.map('vMap', {crs: L.CRS.Simple, minZoom: -6, maxZoom: 3, zoomSnap: 0.25, attributionControl: false, zoomControl: false});
    const img = new Image();
    img.onload = () => { const w = img.naturalWidth, h = img.naturalHeight, b = [[-h, 0], [0, w]];
      L.imageOverlay(url, b).addTo(vmap); vmap.fitBounds(b); vmap.setMaxBounds(L.latLngBounds(b).pad(0.5));
      $('#vMsg').textContent = `${esc(s.name)} · ${w}×${h}px · pinch to zoom`; };
    img.onerror = () => { $('#vMsg').textContent = s.src === 'ams' && !ST.isDownloaded(s.id) && !ST.native ? 'UT Austin blocks in-app image loading with a bot check. Download the sheet (⬇) first.' : 'Could not load image.'; };
    img.src = url;
  }
  $('#vBack').onclick = () => { $('#viewer').classList.add('hidden'); if (vmap) { vmap.remove(); vmap = null; } if (openViewer._url && IMG.release) { IMG.release(openViewer._url); openViewer._url = null; } };

  /* ---------------- GPS ---------------- */
  let meMarker = null, meCircle = null, watch = null;
  async function locate() {
    const on = !$('#btnLocate').classList.contains('on');
    $('#btnLocate').classList.toggle('on', on);
    if (!on) { stopWatch(); return; }
    const first = {v: true};
    const got = (lat, lon, acc) => {
      state.me = [lat, lon];
      if (!meMarker) { meMarker = L.marker([lat, lon], {icon: L.divIcon({className: '', html: '<div class="meDot"></div>'}), interactive: false}).addTo(map); meCircle = L.circle([lat, lon], {radius: acc, weight: 1, color: '#1f6fd1', fillOpacity: .1, interactive: false}).addTo(map); }
      meMarker.setLatLng([lat, lon]); meCircle.setLatLng([lat, lon]).setRadius(acc);
      if (first.v) { first.v = false; map.setView([lat, lon], Math.max(map.getZoom(), 13)); }
    };
    const Geo = ST.plugin('Geolocation');
    try {
      if (Geo) {
        const granted = p => p && (p.location === 'granted' || p.coarseLocation === 'granted');
        let p = await Geo.checkPermissions().catch(() => ({location: 'prompt'}));
        if (!granted(p)) {
          p = await Geo.requestPermissions();
          if (!granted(p)) throw new Error('Location permission denied. Enable it in Settings → Apps → Retro India Maps → Permissions.');
        }
        const high = p.location === 'granted';
        watch = {native: await Geo.watchPosition({enableHighAccuracy: high}, (pos, err) => { if (pos) got(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy || (high ? 20 : 200)); else if (err) toast('GPS: ' + ST.errText(err)); })};
      } else {
        watch = {web: navigator.geolocation.watchPosition(p => got(p.coords.latitude, p.coords.longitude, p.coords.accuracy), e => toast('GPS: ' + (e && e.message ? e.message : e)), {enableHighAccuracy: true})};
      }
    } catch (e) { toast('GPS: ' + ST.errText(e)); $('#btnLocate').classList.remove('on'); }
  }
  function stopWatch() {
    if (watch) { if (watch.native) ST.plugin('Geolocation').clearWatch({id: watch.native}); if (watch.web != null) navigator.geolocation.clearWatch(watch.web); watch = null; }
    if (meMarker) { meMarker.remove(); meCircle.remove(); meMarker = meCircle = null; }
  }
  $('#btnLocate').onclick = locate;

  /* ---------------- search ---------------- */
  const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function search(q) {
    q = q.trim(); const out = []; if (!q) return out;
    const c = GEO.parseCoords(q); if (c) out.push({kind: 'coord', label: 'Go to ' + fmtLL(c[0], c[1]), lat: c[0], lon: c[1]});
    const nq = GEO.norm(q);
    if (/\d/.test(q) && nq.length >= 2) {
      const seen = {};
      SHEETS.forEach(s => { const k = s.src + '|' + s.no; if (seen[k]) { seen[k].n++; return; }
        const ns = GEO.norm(s.no), ns2 = GEO.norm(s.no.replace(/^N([A-J]) /, 'N$1'));
        if (ns === nq || ns.startsWith(nq) || ns2.startsWith(nq) || GEO.norm(s.no.replace(/-0?/, '-')) === nq.replace(/-0/, '-')) seen[k] = {kind: 'sheet', s, n: 1}; });
      Object.values(seen).sort((a, b) => GEO.norm(a.s.no).length - GEO.norm(b.s.no).length).slice(0, 10).forEach(r => out.push({kind: 'sheet', label: `${r.s.no} — ${r.s.name}`, sub: `${SRC[r.s.src].short || 'AMS 1:250,000'} · ${r.n} edition${r.n > 1 ? 's' : ''}`, s: r.s}));
    }
    const fq = fold(q);
    if (fq.length >= 2 && !c) {
      const pre = [], mid = [];
      for (const p of GAZ) { const n = fold(p[0]), al = p[5] ? fold(p[5]) : '';
        if (n.startsWith(fq) || al.split('|').some(a => a.startsWith(fq))) pre.push(p); else if (fq.length >= 3 && (n.includes(fq) || al.includes(fq))) mid.push(p);
        if (pre.length > 60) break; }
      const rank = p => (p[3] === 'historic' ? 0 : p[3] === 'station' ? 1 : 2);
      pre.sort((a, b) => rank(a) - rank(b) || a[0].length - b[0].length);
      pre.concat(mid).slice(0, 14).forEach(p => out.push({kind: 'place', label: p[0], sub: [p[3] === 'historic' ? 'historic railway site' : p[3], p[4], p[6]].filter(Boolean).join(' · '), lat: p[1], lon: p[2]}));
    }
    return out;
  }
  let sugg = [];
  $('#q').addEventListener('input', () => {
    sugg = search($('#q').value);
    const box = $('#suggest');
    if (!sugg.length) { box.classList.add('hidden'); return; }
    box.innerHTML = sugg.map((r, i) => `<div class="it" data-i="${i}">${esc(r.label)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</div>`).join('');
    box.classList.remove('hidden');
  });
  $('#suggest').addEventListener('click', e => { const it = e.target.closest('.it'); if (it) pick(sugg[+it.dataset.i]); });
  $('#searchForm').addEventListener('submit', e => { e.preventDefault(); sugg = search($('#q').value); if (sugg[0]) pick(sugg[0]); else toast('No match'); });
  function pick(r) {
    $('#suggest').classList.add('hidden'); $('#q').blur();
    if (r.kind === 'sheet') { const all = SHEETS.filter(s => s.src === r.s.src && s.no === r.s.no);
      map.fitBounds([[r.s.b[0], r.s.b[1]], [r.s.b[2], r.s.b[3]]]); renderList(r.s.no, all, r.s.name);
      L.rectangle([[r.s.b[0], r.s.b[1]], [r.s.b[2], r.s.b[3]]], {className: 'foot foot-hl', pane: 'foot', interactive: false}).addTo(footLayer); }
    else { map.setView([r.lat, r.lon], Math.max(map.getZoom(), 12)); showHits(r.lat, r.lon, r.label); }
  }

  /* ---------------- pages: menu, sources, downloads, about ---------------- */
  let pageKind = null;
  function showPage(kind, title, html) { pageKind = kind; $('#pTitle').textContent = title; $('#pBody').innerHTML = html; $('#page').classList.remove('hidden'); }
  function hidePage() { $('#page').classList.add('hidden'); pageKind = null; }
  $('#pBack').onclick = () => pageKind === 'menu' || !pageKind ? hidePage() : showMenu();
  function showMenu() {
    showPage('menu', 'Retro India Maps', `<div class="menu">
      <button data-go="sources">▤  Sources &amp; filters</button>
      <button data-go="dl">⬇  Downloaded sheets (offline)</button>
      <button data-go="region">▦  Download sheets for this area</button>
      <button data-go="about">ⓘ  About, credits &amp; licences</button></div>
      <p class="hint">Tip: tap anywhere on the map to list every old sheet that covers that spot.</p>`);
  }
  $('#btnMenu').onclick = showMenu;
  $('#btnLayers').onclick = showSources;
  $('#pBody').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (!b) return;
    ({sources: showSources, dl: showDownloads, region: showRegion, about: showAbout})[b.dataset.go](); });
  function showSources() {
    let h = '<h3>Map sources</h3>';
    CAT.sources.forEach(s => h += `<label class="ck"><input type="checkbox" data-src="${s.id}" ${state.enabled[s.id] !== false ? 'checked' : ''}><span><b>${esc(s.title)}</b><small>${s.count.toLocaleString()} sheets · ${esc(s.licence)}</small></span></label>`);
    h += `<h3>Base map</h3><label class="ck"><input type="checkbox" id="ckSepia" ${ST.get('rim.sepia', true) ? 'checked' : ''}><span><b>Old-paper tint on the modern map</b><small>Sepia filter on OpenStreetMap tiles</small></span></label>`;
    showPage('sources', 'Sources & filters', h);
    $('#pBody').querySelectorAll('[data-src]').forEach(c => c.onchange = () => { state.enabled[c.dataset.src] = c.checked; ST.set('rim.enabled', state.enabled); });
    $('#ckSepia').onchange = e => { ST.set('rim.sepia', e.target.checked); applyLook(); };
  }
  function showDownloads() {
    const d = ST.downloads(), ids = Object.keys(d).filter(id => byId[id]);
    const tot = ids.reduce((a, id) => a + (d[id].bytes || 0), 0);
    let h = `<p>${ids.length} sheet${ids.length === 1 ? '' : 's'} on this device · ${(tot / 1048576).toFixed(1)} MB. These open without a network connection.</p>`;
    ids.sort((a, b) => byId[a].no.localeCompare(byId[b].no, 'en', {numeric: true})).forEach(id => {
      const s = byId[id]; h += sheetRow(s).replace('<div class="acts">', `<div class="acts"><button class="chip" data-act="fit">Map</button>`); });
    if (ids.length) h += `<div class="row"><button class="chip" id="delAll">Delete all downloads</button></div>`;
    showPage('dl', 'Downloaded sheets', h);
    const da = $('#delAll'); if (da) da.onclick = async () => { if (!confirm('Delete all downloaded sheets?')) return; for (const id of ids) await ST.remove(id); drawDownloaded(); showDownloads(); };
  }
  function showRegion() {
    const b = map.getBounds(), inView = SHEETS.filter(s => enabled(s) && s.b[0] < b.getNorth() && s.b[2] > b.getSouth() && s.b[1] < b.getEast() && s.b[3] > b.getWest());
    const g = groupSheets(inView);
    let h = `<p>Sheets overlapping the current map view (${b.getSouth().toFixed(2)}–${b.getNorth().toFixed(2)}°N, ${b.getWest().toFixed(2)}–${b.getEast().toFixed(2)}°E). Pick a series to download; only the newest edition of each sheet is fetched unless you tick “all editions”.</p>
      <label class="ck"><input type="checkbox" id="ckAllEd"><span><b>All editions</b><small>Download every year, not just the newest</small></span></label>`;
    g.forEach(gr => gr.scales.forEach(sc => { const mb = sc.arr.reduce((a, s) => a + (s.mb || 0), 0);
      h += `<div class="row"><button class="chip" data-reg="${gr.src}|${esc(sc.sc)}">⬇ ${esc((SRC[gr.src].short || 'AMS') + ' ' + sc.sc)}</button><span class="hint">${sc.arr.length} files · ≤${mb.toFixed(0)} MB</span></div>`; }));
    h += '<div id="regProg"></div>';
    showPage('region', 'Download this area', h);
    $('#pBody').querySelectorAll('[data-reg]').forEach(btn => btn.onclick = async () => {
      if (!state.online) return toast('You are offline');
      const [src, sc] = btn.dataset.reg.split('|'); let list = inView.filter(s => s.src === src && s.sc === sc && !ST.isDownloaded(s.id));
      if (!$('#ckAllEd').checked) { const best = {}; list.forEach(s => { if (!best[s.no] || (s.y || 0) > (best[s.no].y || 0)) best[s.no] = s; }); list = Object.values(best); }
      if (list.length > 80) return toast('More than 80 files — zoom in first');
      const mb = list.reduce((a, s) => a + (s.mb || 0), 0);
      if (!list.length) return toast('Nothing new to download');
      if (!confirm(`Download ${list.length} sheets (about ${mb.toFixed(0)} MB)?`)) return;
      const pr = $('#regProg'); let ok = 0, bad = 0;
      for (const [i, s] of list.entries()) { pr.innerHTML = `<p>${i + 1}/${list.length}: ${esc(s.no)} (${s.y})</p><div class="bar"><i style="width:${100 * i / list.length}%"></i></div>`;
        try { await ST.download(s); ok++; } catch (e) { bad++; } }
      pr.innerHTML = `<p>Done: ${ok} saved${bad ? ', ' + bad + ' failed' : ''}.</p>`; drawDownloaded();
    });
  }
  function showAbout() {
    let h = `<p><b>Retro India Maps</b> — browse colonial-era and mid-century topographic maps of India and South Asia, placed on a modern map by their sheet numbers. Built for railway history: find defunct stations, old alignments and abandoned branch lines.</p>
      <p>Catalogue built ${esc(CAT.built)} · ${SHEETS.length.toLocaleString()} sheets.</p><h3>Map sources</h3><table class="kv">`;
    CAT.sources.forEach(s => h += `<tr><td><b>${esc(s.title)}</b><br>${esc(s.holder)}<br><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a></td><td>${s.count.toLocaleString()}<br><small>${esc(s.licence)}</small></td></tr>`);
    h += `</table>
      <h3>Base map &amp; places</h3><p>Modern map © <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors (ODbL), tiles from the OpenStreetMap Foundation tile servers; please do not bulk-download tiles. Place names and railway stations from <a href="https://www.geonames.org/" target="_blank">GeoNames</a> (CC BY 4.0), plus a hand-made list of historic railway sites (approximate positions).</p>
      <h3>How placement works</h3><p>Survey of India sheets follow the “India and Adjacent Countries” numbering: degree sheets of 4°×4° (e.g. 72, 78), quarter-inch letter sheets A–P of 1°×1° counted down each column then east (72 N), half-inch quarters (NE/NW/SE/SW) and one-inch sheets /1–/16 of 15′×15′ (78 B/6). AMS sheets are 1°×1.5° cells of the International Map of the World grid (NG 45-7). The scan is warped so its neatline corners land on those coordinates; sheets marked “measured” use corners measured on the scan, others use typical margins — use <i>Align</i> to fine-tune and the result is saved on the device. Expect errors of a few hundred metres on unmeasured sheets.</p>
      <h3>Software</h3><p>Open source (MIT). Uses <a href="https://leafletjs.com" target="_blank">Leaflet</a> (BSD-2) and <a href="https://capacitorjs.com" target="_blank">Capacitor</a> (MIT).</p>
      <p class="hint">Scans remain under their own licences: Zenodo items CC BY 4.0 (credit: John Brown / Survey of India); AMS sheets courtesy of the University of Texas Libraries, The University of Texas at Austin.</p>`;
    showPage('about', 'About', h);
  }
  window.addEventListener('keydown', e => { if (e.key === 'Escape') { $('#suggest').classList.add('hidden'); } });
  // Android hardware back: close the top-most panel first, then leave the app
  const AppP = ST.plugin('App');
  if (ST.native && AppP) AppP.addListener('backButton', () => {
    if (!$('#viewer').classList.contains('hidden')) return $('#vBack').click();
    if (!$('#page').classList.contains('hidden')) return $('#pBack').click();
    if (!$('#suggest').classList.contains('hidden')) return $('#suggest').classList.add('hidden');
    if (!$('#drawer').classList.contains('hidden')) return $('#dClose').click();
    if (state.overlay) return closeOverlay();
    AppP.exitApp();
  });
  if ('serviceWorker' in navigator && !ST.native && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  load().catch(e => { console.error(e); toast('Failed to load catalogue: ' + ST.errText(e), 8000); });
})();
