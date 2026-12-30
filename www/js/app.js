/* Retro India Maps — a directory of old Indian survey sheets, places and stations (MIT). Plain JS, no build step. */
(function () {
  'use strict';
  const GEO = window.RIM_GEO, ST = window.RIM_STORE, IMG = window.RIM_IMAGE || {}, GR = window.RIM_GEOREF, OV = window.RIM_OVERLAY, VERSION = ST.VERSION;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const enc = encodeURIComponent;
  const LANGS = {en: 1, bn: 1, hi: 1};
  const state = {online: navigator.onLine, lang: LANGS[ST.get('rim.lang', 'en')] ? ST.get('rim.lang', 'en') : 'en', q: ''};
  const safeUrl = u => /^https:\/\//i.test(String(u == null ? '' : u)) ? String(u) : '#';   // only https links are ever rendered as hrefs
  const safeImg = u => /^(https:\/\/|data:image\/)/i.test(String(u == null ? '' : u)) ? String(u) : '';
  let D = null, WIKI = null, cleanup = null;
  const toast = (m, ms = 3200) => { const t = $('#toast'); t.textContent = m; t.classList.remove('hidden'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms); };
  const fmtMB = mb => mb == null ? '' : (mb >= 1 ? mb.toFixed(mb < 10 ? 1 : 0) + ' MB' : Math.round(mb * 1024) + ' KB');
  const fmtBytes = b => fmtMB(b / 1048576);
  const n0 = n => Number(n).toLocaleString('en-US');
  // External links: in the Android WebView a plain href (no target) is handed to the system browser; on the desktop
  // the Tauri (Rust) side blocks the navigation and opens allow-listed https links in the system browser.
  const ext = (url, text) => `<a href="${esc(safeUrl(url))}"${ST.native ? '' : ' target="_blank" rel="noopener"'}>${esc(text || url)}</a>`;

  // Dedicated India Rail Info + generic district/state web search (opens in external browser).
  function siteSearchHtml(name, heading, region) {
    const RES = window.RIM_RESOURCES;
    const links = RES && typeof RES.placeSiteSearchLinks === 'function' ? RES.placeSiteSearchLinks(name, region) : [];
    if (!links.length) return '';
    const generic = links.find(l => l.id === 'generic');
    const q = (generic && generic.query) || String(name).trim();
    return (heading ? '<h2>Web &amp; railway search</h2>' : '') + '<div class="card site-search-card"><p class="hint" style="margin:0 0 6px">Search DuckDuckGo for <b>' + esc(q) + '</b> (opens in your external browser):</p><div class="ext-links site-search">' + links.map(m => '<a class="chip" data-site="' + esc(m.id) + '" href="' + esc(safeUrl(m.url)) + '"' + (ST.native ? '' : ' target="_blank" rel="noopener"') + ' title="' + esc(m.desc) + '">' + esc(m.label) + ' ↗</a>').join('') + '</div></div>';
  }

  /* ---------------- tiny view helpers ---------------- */
  const row = o => `<div class="row" data-href="${esc(o.href)}" tabindex="0" role="link" title="${esc(o.title + (o.sub && !o.subHtml ? ' — ' + o.sub : ''))}">${o.ic ? `<div class="ic ${o.icc || ''}">${esc(o.ic)}</div>` : ''}<div class="tx"><b>${esc(o.title)}</b>${o.sub ? `<small${o.wrap ? ' class="wrap"' : ''}>${o.subHtml ? o.sub : esc(o.sub)}</small>` : ''}${o.html || ''}</div>${o.right ? `<span class="cnt">${esc(o.right)}</span>` : ''}<span class="go">›</span></div>`;
  const yrChips = eds => eds.map(e => `<a class="yr${ST.isDownloaded(e.id) ? ' on' : ''}" data-href="#/sheet/${enc(e.id)}" title="${esc(e.name)}">${e.y || '—'}${ST.isDownloaded(e.id) ? ' ✓' : ''}</a>`).join('');
  const placeIc = p => p.kind === 'historic' ? ['DHR', 'hist'] : p.kind === 'station' ? ['RLY', 'st'] : [(p.name[0] || '·').toUpperCase(), ''];
  const placeSub = p => [p.kind === 'town' ? (p.pop ? 'pop. ' + n0(p.pop) : '') : p.kind === 'historic' ? 'historic railway site' : 'station', p.district, p.state, p.cc !== 'IN' ? D.countries[p.cc] : ''].filter(Boolean).join(' · ');
  const placeRow = (p, extra) => { const [ic, icc] = placeIc(p); return row({href: '#/place/' + p.i, title: p.name, sub: placeSub(p) + (extra ? ' · ' + extra : ''), ic, icc}); };
  // Wide windows (desktop.js/ui.js set body.wide): lists render in the left pane (#side), details in the middle (#screen), Wikipedia on the right.
  let paneId = 'screen', listCleanup = null;
  const scr = () => document.getElementById(paneId);
  const page = (html, opts) => { const s = scr(); s.innerHTML = html; if (!(opts && opts.keepScroll)) s.scrollTop = 0; };
  const scrollMem = {};
  // Hide a Wikipedia picture that fails to load. Capture phase because 'error' does not bubble; no inline handlers (see the CSP in index.html).
  document.addEventListener('error', e => { const t = e.target; if (t && t.tagName === 'IMG' && t.closest && t.closest('.wikibox')) t.style.display = 'none'; }, true);

  /* ---------------- router ---------------- */
  const DETAIL = new Set(['sheet', 'view', 'overlay', 'place', 'at']);
  const TABS = {maps: 'maps', src: 'maps', series: 'maps', block: 'maps', sheetno: 'maps', places: 'places', stations: 'stations', index: 'index', saved: 'saved', about: 'about'};
  const ROOTS = new Set(['maps', 'places', 'stations', 'index', 'saved', 'about', 'search']);
  let lastHash = null;
  // Last list route shown (wide: in #side; narrow: in #screen). A wide window showing a detail route keeps this list in #side.
  let lastListHash = '#/maps';
  const decodeParts = path => path.split('/').filter(Boolean).map(x => { try { return decodeURIComponent(x); } catch (e) { return x; } });
  const views = parts => ({maps: vMaps, src: vSrc, series: vSeries, block: vBlock, sheetno: vSheetNo, sheet: vSheet, view: vView, overlay: vOverlay, place: vPlace, at: vAt,
      places: null, stations: null, index: vIndex, search: vSearch, saved: vSaved, about: vAbout});
  // Render the remembered list route into #side without touching #screen, the viewer or the Wikipedia pane.
  function fillSide() {
    const side = $('#side');
    if (listCleanup) { try { listCleanup(); } catch (e) {} listCleanup = null; }
    const h = (lastListHash || '#/maps').slice(1);
    const [path, qs] = h.split('?'); const parts = decodeParts(path); const q = new URLSearchParams(qs || '');
    let r = parts[0] || 'maps'; if (DETAIL.has(r)) { r = 'maps'; parts.length = 0; }
    const prevPane = paneId, prevCleanup = cleanup;
    paneId = 'side'; cleanup = null;
    try {
      if (r === 'places') vPlaces(parts, q, ['town'], 'places', 'Places');
      else if (r === 'stations') vPlaces(parts, q, ['station', 'historic'], 'stations', 'Stations');
      else (views(parts)[r] || vMaps)(parts, q);
    } catch (e) { console.error(e); side.innerHTML = ''; }
    listCleanup = cleanup; cleanup = prevCleanup; paneId = prevPane;
    if (scrollMem[h] != null) side.scrollTop = scrollMem[h];
  }
  const sideEmpty = () => !$('#side').firstElementChild;
  function route() {
    if (!D) return;
    if (lastHash != null) scrollMem[lastHash] = scr().scrollTop;
    if (cleanup) { try { cleanup(); } catch (e) {} cleanup = null; }
    const h = (location.hash || '#/maps').slice(1);
    const [path, qs] = h.split('?'); const parts = decodeParts(path);
    const q = new URLSearchParams(qs || ''); const r = parts[0] || 'maps';
    const wide = document.body.classList.contains('wide'), isList = wide && !DETAIL.has(r);
    if (!DETAIL.has(r)) lastListHash = '#' + h;
    if (listCleanup && (isList || !wide)) { try { listCleanup(); } catch (e) {} listCleanup = null; }
    if (!wide) $('#side').innerHTML = '';
    paneId = isList ? 'side' : 'screen';
    $('#wikiPane').innerHTML = ''; delete document.body.dataset.wiki;
    if (isList) { $('#screen').innerHTML = `<div class="empty welcome"><img src="img/icon.png" alt="" width="72" height="72"><br>Pick a sheet, place or station on the left.<br><span class="hint">${ST.desktop ? 'Ctrl+F or / to search · ↑ ↓ and Enter to move through a list · right-click for more' : ''}</span></div>`; $('#screen').scrollTop = 0; }
    $('#viewer').classList.add('hidden'); $('#viewer').classList.remove('ov');
    document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === (TABS[r] || '')));
    const root = ROOTS.has(r);
    $('#btnBack').classList.toggle('hidden', root); $('#logo').classList.toggle('hidden', !root);
    const V = {maps: vMaps, src: vSrc, series: vSeries, block: vBlock, sheetno: vSheetNo, sheet: vSheet, view: vView, overlay: vOverlay, place: vPlace, at: vAt,
      places: () => vPlaces(parts, q, ['town'], 'places', 'Places'), stations: () => vPlaces(parts, q, ['station', 'historic'], 'stations', 'Stations'),
      index: vIndex, search: vSearch, saved: vSaved, about: vAbout}[r] || vMaps;
    try { V(parts, q); } catch (e) { console.error(e); page(`<div class="empty">Something went wrong: ${esc(e.message)}</div>`); }
    if (scrollMem[h] != null) scr().scrollTop = scrollMem[h];
    if (isList) { listCleanup = cleanup; cleanup = null; }
    // Wide window on a detail route whose list pane was emptied (e.g. the window was narrowed and widened again): restore the last list.
    if (wide && !isList && sideEmpty()) fillSide();
    lastHash = h; document.body.dataset.pane = paneId;
    document.body.dataset.route = r; document.body.dataset.at = location.hash; document.body.dataset.ready = '1';
  }
  window.addEventListener('hashchange', route);
  // Called by ui.js when the window crosses the wide/narrow breakpoint.
  // An open sheet viewer (view/overlay) is kept as it is (zoom, selection, overlay state); only #side is cleared or refilled.
  // Other routes re-render, which also moves Wikipedia between the page and the right pane on place pages.
  function layoutChanged() {
    if (!D) return;
    const wide = document.body.classList.contains('wide'), r = document.body.dataset.route;
    const viewerOpen = (r === 'view' || r === 'overlay') && !$('#viewer').classList.contains('hidden');
    if (viewerOpen) {
      if (wide) { if (sideEmpty()) fillSide(); }
      else { if (listCleanup) { try { listCleanup(); } catch (e) {} listCleanup = null; } $('#side').innerHTML = ''; }
      window.dispatchEvent(new Event('resize'));
      return;
    }
    route();
  }
  const go = hash => { if (location.hash === hash) route(); else location.hash = hash; };
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-href]'); if (!el || e.target.closest('a[href]:not([data-href])')) return;
    e.preventDefault(); go(el.dataset.href);
  });
  $('#btnBack').onclick = () => (history.length > 1 ? history.back() : go('#/maps'));

  /* ---------------- Maps (browse by source) ---------------- */
  function vMaps() {
    const cnt = g => D.cat.sources.filter(s => s.group === g).reduce((a, s) => a + s.count, 0);
    page(`<h1>Old maps of India</h1><p class="sub">${n0(D.sheets.length)} survey sheets from ${D.cat.sources.length} series, found by place. Browse by collection below, or search for a town, station or sheet number.</p>
      ${D.groups.map(g => row({href: g.id === 'ams' ? '#/series/ams' : '#/src/' + g.id, title: g.title, sub: g.sub, wrap: true, right: n0(cnt(g.id)) + ' sheets', ic: g.id === 'ams' ? 'AMS' : 'SoI'})).join('')}
      <h2>Also</h2>
      ${row({href: '#/places', title: 'Places by state', sub: n0(D.placesOf(['town']).length) + ' towns and cities', ic: '⌂'})}
      ${row({href: '#/stations', title: 'Railway stations', sub: n0(D.placesOf(['station']).length) + ' stations, plus the historic DHR sites', ic: '⇌'})}
      <p class="hint">Every sheet opens in a full-screen viewer you can ${ST.desktop ? 'zoom with the mouse wheel' : 'pinch to zoom'}, and can be saved to the ${ST.desktop ? 'computer' : 'phone'} for offline use.</p>`);
  }
  function vSrc(parts) {
    const g = D.groups.find(x => x.id === parts[1]) || D.groups[0];
    const list = D.cat.sources.filter(s => s.group === g.id).sort((a, b) => D.SERIES_ORDER.indexOf(a.id) - D.SERIES_ORDER.indexOf(b.id));
    page(`<h1>${esc(g.title)}</h1><p class="sub">${esc(g.sub)}</p>${list.map(s => row({href: '#/series/' + s.id, title: (s.short || 'Series U502') + ' · ' + s.scale.split(' / ')[0], sub: s.blurb, wrap: true, right: n0(s.count), ic: 'SoI'})).join('')}
      <p class="hint">Scans: ${esc(list[0].holder)}. Licence: ${esc(list[0].licence)}.</p>`);
  }
  function seriesHead(s) { return `<h1>${esc(s.short ? 'Survey of India · ' + s.short : 'US Army Map Service')} <small style="font-size:14px">${esc(s.scale)}</small></h1><p class="sub">${esc(s.title)}<br>${n0(s.count)} sheets · ${esc(s.licence)}</p>`; }
  function vSeries(parts) {
    const s = D.src[parts[1]]; if (!s) return go('#/maps');
    if (s.id === 'soi-m') return page(seriesHead(s) + `<h2>Sheets</h2>` + sheetNoRows(s.id, D.seriesSheets(s.id)));
    const bl = D.blocks(s.id);
    page(seriesHead(s) + `<h2>${s.id === 'ams' ? 'Zones' : 'Degree sheets'} (${bl.length})</h2>` + bl.map(b => { const ys = b.ys.length ? Math.min(...b.ys) + '–' + Math.max(...b.ys) : '';
      return row({href: `#/block/${s.id}/${enc(b.block)}`, title: D.blockLabel(b.sample, b.block), sub: `${Math.round(b.bb[0])}–${Math.round(b.bb[2])}°N, ${Math.round(b.bb[1])}–${Math.round(b.bb[3])}°E${ys ? ' · ' + ys : ''}`, right: b.nos.size + ' sheets'}); }).join(''));
  }
  function sheetNoRows(id, sheets) {
    const m = new Map(); sheets.forEach(s => { let e = m.get(s.no); if (!e) m.set(s.no, e = {no: s.no, name: s.name, eds: []}); e.eds.push(s); });
    return [...m.values()].sort((a, b) => D.numCmp(a.no, b.no)).map(e => { e.eds.sort((a, b) => (a.y || 0) - (b.y || 0));
      return row({href: `#/sheetno/${id}/${enc(e.no)}`, title: e.no + ' · ' + e.name, sub: '', html: `<div>${yrChips(e.eds)}</div>`}); }).join('');
  }
  function vBlock(parts) {
    const s = D.src[parts[1]]; if (!s) return go('#/maps'); const b = parts[2];
    const list = D.sheetNumbers(s.id, b);
    page(`<h1>${esc(D.blockLabel(list[0] || {src: s.id}, b))}</h1><p class="sub">${esc(s.short ? 'Survey of India · ' + s.short : 'US Army Map Service')} · ${list.length} sheet numbers. Tap a year to open that edition.</p>` +
      list.map(e => row({href: `#/sheetno/${s.id}/${enc(e.no)}`, title: e.no + ' · ' + e.name, html: `<div>${yrChips(e.eds)}</div>`})).join(''));
  }
  function vSheetNo(parts) {
    const id = parts[1], no = parts[2], eds = D.editions(id, no); if (!eds.length) return go('#/maps');
    const s = eds[0];
    page(`<h1>${esc(no)}</h1><p class="sub">${esc(s.name)} · ${esc(D.seriesLabel(id))} · ${esc(s.sc)}<br>Covers ${esc(footText(s.b))}</p>
      <h2>Editions (${eds.length})</h2>${eds.map(e => sheetRowHtml(e)).join('')}
      ${placesOnHtml(s.b, 'On this sheet')}`);
  }

  /* ---------------- sheet rows & pages ---------------- */
  const footText = b => `${b[0].toFixed(2)}–${b[2].toFixed(2)}°N, ${b[1].toFixed(2)}–${b[3].toFixed(2)}°E`;
  function sheetRowHtml(s, showNo) {
    const dl = ST.isDownloaded(s.id);
    return `<div class="shr" data-href="#/view/${enc(s.id)}"><span class="y">${s.y || '—'}</span><div class="tx"><b>${esc(showNo ? s.no : s.name)}</b><small>${showNo ? esc(s.name) + ' · ' : ''}${esc(s.sc)}${s.mb ? ' · ' + fmtMB(s.mb) : ''}${dl ? ' · ✓ saved' : ''}</small></div><button class="info" data-href="#/sheet/${enc(s.id)}" aria-label="Details">ⓘ</button></div>`;
  }
  // every sheet covering a point, grouped by source, scale and year
  function coveringHtml(list) {
    if (!list.length) return '<div class="empty">No catalogued sheet covers this spot.</div>';
    const bySrc = new Map();
    list.forEach(s => { const m = bySrc.get(s.src) || bySrc.set(s.src, new Map()).get(s.src); (m.get(s.sc) || m.set(s.sc, []).get(s.sc)).push(s); });
    let h = '';
    D.SERIES_ORDER.filter(k => bySrc.has(k)).forEach(k => {
      bySrc.get(k).forEach((arr, sc) => { arr.sort((a, b) => (a.y || 0) - (b.y || 0) || D.numCmp(a.no, b.no));
        h += `<div class="group">${esc(D.seriesLabel(k))}</div><div class="scale">${esc(sc)} · ${arr.length} edition${arr.length > 1 ? 's' : ''}</div>` + arr.map(s => sheetRowHtml(s, true)).join(''); });
    });
    return h;
  }
  function placesOnHtml(b, title) {
    const all = D.placesIn(b), shown = all.slice(0, 30);
    if (!all.length) return '';
    return `<h2>${esc(title)} (${n0(all.length)})</h2>` + shown.map(p => placeRow(p)).join('') + (all.length > shown.length ? `<p class="hint">Showing the first ${shown.length}: historic sites first, then the biggest towns.</p>` : '');
  }
  function vSheet(parts) {
    const s = D.byId[parts[1]]; if (!s) return go('#/maps'); const S = D.src[s.src];
    const eds = D.editions(s.src, s.no);
    page(`<h1>${esc(s.no)} · ${s.y || ''}</h1><p class="sub">${esc(s.name)}</p>
      <div class="btns"><button class="chip pri" data-act="view" title="Open the scan (V)">🔍 View map</button>${canOverlay(s) ? '<button class="chip" data-act="overlay" title="Lay this sheet over today\'s satellite picture (O)">🛰 On satellite</button>' : ''}<button class="chip" id="saveBtn" data-act="save"></button></div>
      <div id="saveProg"></div>
      ${s.y && s.y >= 1966 ? `<div class="card hint"><b>Copyright note.</b> “${esc(S.licence)}” is the scan uploader's label. This map was published in ${s.y}, so the underlying Survey of India / Government of India copyright may still apply. For personal and research use; any reuse is your own responsibility.</div>` : ''}
      <div class="card"><table class="kv">
        <tr><td>Collection</td><td>${esc(S.holder)}</td></tr><tr><td>Series</td><td>${esc(S.title)}</td></tr>
        <tr><td>Scale</td><td>${esc(s.sc)}</td></tr><tr><td>Year</td><td>${s.y || 'not stated'}</td></tr><tr><td>Sheet</td><td>${esc(s.no)} — ${esc(s.name)}</td></tr>
        <tr><td>Covers</td><td>${esc(footText(s.b))}</td></tr>${s.pub ? `<tr><td>Publisher</td><td>${esc(s.pub)}</td></tr>` : ''}
        <tr><td>File size</td><td>${s.mb ? '≈ ' + fmtMB(s.mb) + ' (JPEG)' : '—'}</td></tr>
        <tr><td>Licence</td><td>${esc(S.licence)}</td></tr><tr><td>Credit</td><td>${esc(S.credit)}</td></tr>
        <tr><td>Original</td><td style="word-break:break-all">${ext(s.u, s.u.replace(/\?download=1$/, ''))}</td></tr>
        <tr><td>Catalogue</td><td style="word-break:break-all">${ext(S.url)}</td></tr></table></div>
      ${eds.length > 1 ? `<h2>Other editions</h2><div>${yrChips(eds)}</div>` : ''}
      ${placesOnHtml(s.b, 'Places on this sheet')}`);
    refreshSave(s);
    scr().onclick = e => { const b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'view') go('#/view/' + enc(s.id)); else if (b.dataset.act === 'overlay') go('#/overlay/' + enc(s.id)); else if (b.dataset.act === 'save') toggleSave(s, $('#saveBtn'), $('#saveProg')); };
    const prev = cleanup, el = scr(); cleanup = () => { el.onclick = null; if (prev) prev(); };
  }
  function refreshSave(s) { const b = $('#saveBtn'); if (!b) return; const dl = ST.isDownloaded(s.id); b.textContent = dl ? '✓ Saved offline · tap to delete' : '⬇ Save offline'; b.classList.toggle('ok', dl); }
  async function toggleSave(s, btn, prog) {
    if (ST.isDownloaded(s.id)) { if (!confirm(`Delete ${s.no} (${s.y}) from this device?`)) return; await ST.remove(s.id); toast('Deleted'); refreshSave(s); updVSave(s); return; }
    if (!state.online) return toast('You are offline');
    btn.disabled = true; const t0 = btn.textContent;
    try {
      await ST.download(s, (got, tot) => { btn.textContent = tot ? 'Saving… ' + Math.round(100 * got / tot) + '%' : 'Saving… ' + (got / 1048576).toFixed(1) + ' MB'; if (prog && tot) prog.innerHTML = `<div class="prog"><i style="width:${100 * got / tot}%"></i></div>`; });
      toast(`Saved ${s.no} (${s.y}) for offline use`);
    } catch (e) { toast('Download failed: ' + ST.errText(e), 7000); btn.textContent = t0; }
    btn.disabled = false; if (prog) prog.innerHTML = ''; refreshSave(s); updVSave(s);
  }

  /* ---------------- sheet image source (native download path from 1.0.1; web loads directly) ---------------- */
  // Downscales big scans for display. On Android a scan whose size cannot be read is refused (throws) rather than decoded at full size.
  async function prepare(url, maxEdge) { if (!url || !IMG.displayUrl) return url; return IMG.displayUrl(url, {maxEdge, failClosed: ST.native}); }
  async function sheetUrl(s, maxEdge) {
    const local = await ST.localUrl(s.id); if (local) return prepare(local, maxEdge);
    if (!state.online) return null;
    if (!ST.native) return prepare(s.u, maxEdge);
    toast(`Fetching ${s.no} (${fmtMB(s.mb) || 'sheet'})…`, 60000);
    try {
      const u = await ST.fetchTemp(s, (got, tot) => toast(`Fetching ${s.no}: ${tot ? Math.round(100 * got / tot) + '%' : (got / 1048576).toFixed(1) + ' MB'}`, 60000));
      $('#toast').classList.add('hidden'); return prepare(u, maxEdge);
    } catch (e) { toast('Could not fetch the sheet: ' + ST.errText(e), 8000); return false; }
  }

  /* ---------------- full-screen zoomable viewer ---------------- */
  let vmap = null, vCur = null, vUrl = null;
  const VIEW_MAX = 4096;
  function updVSave(s) { if (vCur && s.id === vCur.id) { const dl = ST.isDownloaded(s.id), b = $('#vSave'); b.innerHTML = (dl ? '✓' : '⬇') + '<span class="lbl-mob-hide"> ' + (dl ? 'Saved' : 'Save') + '</span>'; b.title = dl ? 'Saved offline (tap to manage)' : 'Save this sheet for offline use'; b.setAttribute('aria-label', dl ? 'Saved offline' : 'Save this sheet for offline use'); b.classList.toggle('ok', dl); } }
  // Leaflet keeps finished tiles as <img> elements; blank them before removing the map so the web view can drop the decoded pixels.
  function dropViewer() { if (!vmap) return; vmap.getContainer().querySelectorAll('img').forEach(i => { i.removeAttribute('src'); });
    vmap.getContainer().querySelectorAll('canvas.rim-sheet-tile, canvas.rim-wt, canvas.rim-wc').forEach(c => { c.width = 0; c.height = 0; }); vmap.remove(); vmap = null; }
  // Android (2.0.0-beta.2): the plain viewer draws the decoded sheet into small 256 px <canvas> tiles instead of one giant
  // (up to 4096 px) <img>. Android WebView leaves such a huge <img> inside Leaflet's transformed pane unpainted until a
  // touch-drag; small canvases paint at once, like the basemap tiles.
  // L.CRS.Simple at zoom 0: pixel (x, y) is latLng(-y, x), so the sheet (bounds [[-h, 0], [0, w]]) covers pixels [0, w] x [0, h].
  // At zoom z the scale is 2^z, so tile (tx, ty) covers sheet pixels [tx*256/s, (tx+1)*256/s] x [ty*256/s, (ty+1)*256/s].
  function sheetCanvasLayer(img, w, h, b) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2), TS = 256;
    const Layer = L.GridLayer.extend({
      createTile(coords) {
        const c = L.DomUtil.create('canvas', 'rim-sheet-tile');
        c.width = Math.round(TS * dpr); c.height = Math.round(TS * dpr); c.style.width = TS + 'px'; c.style.height = TS + 'px';
        const ctx = c.getContext('2d'); if (!ctx) return c;
        ctx.scale(c.width / TS, c.height / TS);
        const s = Math.pow(2, coords.z), x0 = coords.x * TS / s, y0 = coords.y * TS / s, x1 = (coords.x + 1) * TS / s, y1 = (coords.y + 1) * TS / s;
        const ix0 = Math.max(0, x0), iy0 = Math.max(0, y0), ix1 = Math.min(w, x1), iy1 = Math.min(h, y1);
        if (ix1 > ix0 && iy1 > iy0) {
          try { ctx.drawImage(img, ix0, iy0, ix1 - ix0, iy1 - iy0, (ix0 - x0) * s, (iy0 - y0) * s, (ix1 - ix0) * s, (iy1 - iy0) * s); } catch (e) { /* not decoded */ }
        }
        L.DomUtil.addClass(c, 'leaflet-tile-loaded');
        return c;
      },
    });
    return new Layer({tileSize: TS, bounds: b, noWrap: true, updateWhenIdle: false, updateWhenZooming: false, minZoom: -6, maxZoom: 3});
  }
  let inspectApi = null, measureApi = null, fitSheetFn = null, curNeighbors = null, curViewerMode = null;
  function clearViewerTools() {
    if (inspectApi) { try { inspectApi.destroy(); } catch (_) {} inspectApi = null; }
    if (measureApi) { try { measureApi.destroy(); } catch (_) {} measureApi = null; }
    fitSheetFn = null; curNeighbors = null; curViewerMode = null;
    const dp = $('#vDpad'); if (dp) dp.classList.add('hidden');
    const hp = $('#helpPanel'); if (hp) hp.classList.add('hidden');
    const sm = $('#sheetMenu'); if (sm) sm.classList.add('hidden');
  }
  function setupDpad(sheet, mode) {
    const dp = $('#vDpad');
    if (!dp || !D || typeof D.neighbors !== 'function') return;
    curViewerMode = mode;
    curNeighbors = D.neighbors(sheet, GR && GR.sheetBounds);
    const DIR_LABEL = { n: ['North', '8'], s: ['South', '2'], w: ['West', '4'], e: ['East', '6'] };
    dp.querySelectorAll('[data-dir]').forEach(btn => {
      const d = btn.dataset.dir, nb = curNeighbors[d], [name, key] = DIR_LABEL[d];
      btn.disabled = !nb;
      btn.title = nb ? `${name}: ${nb.no}${nb.y ? ' (' + nb.y + ')' : ''} · ${nb.name} (${key})` : `No neighboring sheet to the ${name.toLowerCase()}`;
      btn.onclick = () => switchNeighbor(d);
    });
    dp.classList.remove('hidden');
    L.DomEvent.disableClickPropagation(dp);
    L.DomEvent.disableScrollPropagation(dp);
  }
  function switchNeighbor(dir) {
    if (!curNeighbors || !curViewerMode) return false;
    const nb = curNeighbors[dir];
    if (!nb) {
      const names = { n: 'north', s: 'south', w: 'west', e: 'east' };
      toast('No neighboring sheet to the ' + (names[dir] || dir), 2000);
      return false;
    }
    const prefix = curViewerMode === 'overlay' ? '#/overlay/' : '#/view/';
    go(prefix + enc(nb.id));
    return true;
  }
  function wireCtrlDrag(map) {
    const mc = map && map.getContainer ? map.getContainer() : null;
    if (!mc) return () => {};
    const onDown = e => {
      if (e.button !== 0 || !e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target && e.target.closest && e.target.closest('.panel,.ovmenu,.coordbox,.vdpad,.measure-bar,#ctx,button,input,select,textarea')) return;
      if (!inspectApi || typeof inspectApi.beginDragFromEvent !== 'function') return;
      e.preventDefault(); e.stopPropagation();
      inspectApi.beginDragFromEvent(e);
    };
    mc.addEventListener('mousedown', onDown, true);
    return () => mc.removeEventListener('mousedown', onDown, true);
  }
  function toggleHelpPanel() {
    const hp = $('#helpPanel'); if (!hp) return;
    if (!hp.classList.contains('hidden')) { hp.classList.add('hidden'); return; }
    const isOv = curViewerMode === 'overlay';
    hp.innerHTML = `<h3><span>Keyboard &amp; Mouse Shortcuts</span><button class="x" aria-label="Close">×</button></h3>
      <div class="kbd-grid">
        <kbd>Arrows / WASD</kbd><span>Pan within the sheet</span>
        <kbd>+ / - / Scroll</kbd><span>Zoom in / out</span>
        <kbd>8 / 2 / 4 / 6</kbd><span>Switch to North / South / West / East neighbor sheet (top row or numpad)</span>
        <kbd>Home</kbd><span>Fit whole sheet in view</span>
        <kbd>Ctrl + Drag</kbd><span>Drag &amp; select printed text on the sheet (or tap Ctrl)</span>
        <kbd>M</kbd><span>Toggle distance calculator pencil tool</span>
        ${isOv ? `<kbd>Tab</kbd><span>Open sheet / edition menu</span>
        <kbd>C</kbd><span>Cycle focus (pins → searched → GPS)</span>
        <kbd>B</kbd><span>Switch Street / Satellite base map</span>
        <kbd>P</kbd><span>Drop a pin (Save find) at center crosshair</span>
        <kbd>O</kbd><span>Show / hide old sheet</span>
        <kbd>F</kbd><span>Flicker compare</span>
        <kbd>[ / ]</kbd><span>Decrease / increase sheet opacity</span>
        <kbd>Right-click</kbd><span>Crosshair actions menu</span>
        <kbd>Middle-click</kbd><span>Coordinate menu at clicked spot</span>` : ''}
        <kbd>/ or Ctrl+F</kbd><span>Search places, stations, sheets</span>
        <kbd>?</kbd><span>Show / hide this shortcuts list</span>
        <kbd>Esc</kbd><span>Cancel active tool or menu, then close viewer</span>
      </div>`;
    hp.classList.remove('hidden');
    hp.querySelector('.x').onclick = () => hp.classList.add('hidden');
  }
  function sheetGeoForView(s, w, h) {
    if (!canOverlay(s)) return null;
    try {
      let bounds = GR.sheetBounds(s);
      if (!Array.isArray(bounds) || bounds.length !== 4) return null;
      let corners = [[0, 0], [w, 0], [w, h], [0, h]], pins = [];
      const cal = OV ? OV.load(ST, s.id) : null;
      if (cal && typeof cal === 'object') {
        if (Array.isArray(cal.ab) && cal.ab.length === 4 && cal.ab.every(v => Number.isFinite(+v)) && (!GR.saneBounds || GR.saneBounds(cal.ab.map(Number), bounds))) bounds = cal.ab.map(Number);
        if (Array.isArray(cal.c) && cal.c.length === 4 && +cal.w > 0) {
          const f = w / +cal.w;
          corners = cal.c.map(p => [+p[0] * f, +p[1] * f]);
        }
        if (Array.isArray(cal.pins)) {
          pins = cal.pins.filter(p => p && Array.isArray(p.p) && Array.isArray(p.ll)).map(p => ({px: [+p.p[0] * w, +p.p[1] * w], ll: [+p.ll[0], +p.ll[1]]}));
        }
      }
      const datum = typeof GR.sheetDatum === 'function' ? GR.sheetDatum(s) : undefined;
      return {geo: GR.Georef(bounds, corners, pins, datum ? {datum} : undefined), bounds};
    } catch (_) { return null; }
  }
  function attachSheetTools(s, map, w, h, img, pixelZoom) {
    const MT = window.RIM_MAPTOOLS;
    if (!MT || !map) return;
    const pz = Number.isFinite(pixelZoom) ? pixelZoom : 0;
    const sg = sheetGeoForView(s, w, h);
    if (inspectApi) { try { inspectApi.destroy(); } catch (_) {} }
    if (measureApi) { try { measureApi.destroy(); } catch (_) {} }
    inspectApi = typeof MT.attachInspect === 'function' ? MT.attachInspect({
      mode: 'sheet', map, sheet: s, D, toast, pixelZoom: pz,
      getGeo: () => sg && sg.geo,
      getSheetSource: () => ({ kind: 'plain', img: img || null, w, h }),
      onOpen: () => { if (measureApi && measureApi.isActive()) measureApi.close(); },
      onSearchTerm: term => { state.q = term; $('#q').value = term; go('#/search'); },
      onOpenExternal: url => openExternalUrl(url),
    }) : null;
    measureApi = typeof MT.attachMeasure === 'function' ? MT.attachMeasure({
      mode: 'sheet', map, sheet: s, D, pixelZoom: pz,
      getGeo: () => sg && sg.geo,
      onOpen: () => { if (inspectApi && inspectApi.isActive()) inspectApi.close(); },
    }) : null;
  }
  function openExternalUrl(url) {
    if (!url) return;
    const u = safeUrl(url);
    if (!u || u === '#') return;
    if (ST.desktop) { window.open(u, '_blank', 'noopener'); return; }
    window.open(u, '_blank', 'noopener');
  }
  async function vView(parts) {
    const s = D.byId[parts[1]]; if (!s) return go('#/maps');
    page('<div class="empty">Opening…</div>');
    $('#viewer').classList.remove('hidden'); $('#vTitle').textContent = `${s.no} · ${s.y || ''} · ${s.name}`; $('#vMsg').textContent = 'Loading…';
    vCur = s; updVSave(s); $('#vOv').classList.toggle('hidden', !canOverlay(s)); $('#ovBar').classList.add('hidden');
    const xh = $('#xhair'); if (xh) xh.classList.remove('hidden');
    const mine = {dead: false}; let unCtrl = null;
    cleanup = () => { mine.dead = true; if (unCtrl) { unCtrl(); unCtrl = null; } clearViewerTools(); dropViewer(); if (vUrl && IMG.release) { IMG.release(vUrl); vUrl = null; } vCur = null; delete document.body.dataset.viewer; const x = $('#xhair'); if (x) x.classList.add('hidden'); $('#viewer').classList.add('hidden'); };
    if (ST.tilesAvailable) return vTiles(s, mine);
    let url;
    try { url = await sheetUrl(s, VIEW_MAX); }
    catch (e) { if (!mine.dead) $('#vMsg').textContent = 'Could not display this scan: ' + ST.errText(e); return; }
    if (mine.dead) { if (IMG.release) IMG.release(url); return; }   // left the page while it loaded: free the downscaled copy
    if (url === false) { $('#vMsg').textContent = 'Could not fetch the sheet.'; return; }
    if (!url) { $('#vMsg').textContent = 'Not saved on this device, and you are offline.'; return; }
    vUrl = url;
    vmap = L.map('vMap', {crs: L.CRS.Simple, minZoom: -6, maxZoom: 3, zoomSnap: 0.25, attributionControl: false, zoomControl: false, keyboard: false}); unCtrl = wireCtrlDrag(vmap);
    const img = new Image(); if (!/^blob:|^data:/.test(url)) img.crossOrigin = 'anonymous';
    img.onload = async () => { if (mine.dead || !vmap) return; const w = img.naturalWidth, h = img.naturalHeight, b = [[-h, 0], [0, w]];
      // Android WebView: have the bitmap decoded before it is put on the map, and give the map its view before the layer is added
      if (img.decode) { try { await img.decode(); } catch (e) { /* fall back to the loaded image */ } }
      if (mine.dead || !vmap) return;
      vmap.fitBounds(b); vmap.setMaxBounds(L.latLngBounds(b).pad(0.5));
      fitSheetFn = () => vmap && vmap.fitBounds(b);
      const ov = sheetCanvasLayer(img, w, h, b).addTo(vmap); document.body.dataset.viewer = w + 'x' + h; wakeMap(vmap, ov);
      attachSheetTools(s, vmap, w, h, img);
      setupDpad(s, 'sheet');
      $('#vMsg').textContent = `${w}×${h}px${IMG.displayUrl && url.startsWith('blob:') ? ' (reduced for display)' : ''} · ${ST.desktop ? 'scroll or double-click' : 'pinch or double-tap'} to zoom`; };
    img.onerror = () => { $('#vMsg').textContent = s.src === 'ams' && !ST.isDownloaded(s.id) && !ST.native ? 'UT Austin blocks in-browser image loading with a bot check. Save the sheet in the app first.' : 'Could not load the image.'; };
    img.src = url;
  }
  // Desktop: the Rust side cuts the scan into a 256 px tile pyramid; Leaflet loads only the tiles in view, at full resolution.
  async function vTiles(s, mine) {
    if (!ST.isDownloaded(s.id) && !state.online) { $('#vMsg').textContent = 'Not saved on this device, and you are offline.'; return; }
    let t; $('#vMsg').textContent = 'Preparing the scan…';
    try {
      t = await ST.tiles(s, (got, tot) => { if (!mine.dead) $('#vMsg').textContent = `Fetching ${s.no}: ${tot ? Math.round(100 * got / tot) + '%' : (got / 1048576).toFixed(1) + ' MB'}`; });
    } catch (e) { if (!mine.dead) $('#vMsg').textContent = 'Could not display this scan: ' + ST.errText(e); return; }
    if (mine.dead || !t) return;
    const Z = t.maxZoom, w = t.width, h = t.height;
    vmap = L.map('vMap', {crs: L.CRS.Simple, minZoom: -2, maxZoom: Z + 2, zoomSnap: 1, attributionControl: false, zoomControl: false, keyboard: false});
    const b = L.latLngBounds(vmap.unproject([0, h], Z), vmap.unproject([w, 0], Z));
    vmap.fitBounds(b); vmap.setMaxBounds(b.pad(0.5));
    fitSheetFn = () => vmap && vmap.fitBounds(b);
    const tl = L.tileLayer(t.url, {tileSize: t.tileSize, bounds: b, noWrap: true, minNativeZoom: 0, maxNativeZoom: Z, minZoom: -2, maxZoom: Z + 2, keepBuffer: 1, updateWhenZooming: false, crossOrigin: 'anonymous'}).addTo(vmap);
    document.body.dataset.viewer = w + 'x' + h; wakeMap(vmap, tl);
    attachSheetTools(s, vmap, w, h, null, Z);
    setupDpad(s, 'sheet');
    const unCtrlT = wireCtrlDrag(vmap);
    const prevCleanup = cleanup; cleanup = () => { unCtrlT(); if (prevCleanup) prevCleanup(); };
    $('#vMsg').textContent = `${w}×${h}px · scroll or double-click to zoom`;
  }

  /* ---------------- the sheet on satellite imagery ---------------- */
  // AMS sheets and (1.3.3) every Survey of India / Survey of Pakistan sheet whose block is known from its number or footprint
  const canOverlay = s => !!(s && GR && OV && GR.sheetBounds && GR.sheetBounds(s));
  // 1.3.3: "On old sheet" picks the most detailed placeable sheet: one-inch, half-inch, AMS, quarter-inch, 1:1M; old editions before the 2012 Open Series
  const OV_RANK = {'soi-1': 0, 'soi-h': 1, ams: 2, 'soi-q': 3, 'soi-m': 4};
  const bestOverlay = list => list.filter(x => canOverlay(x)).sort((a, b) => (OV_RANK[a.src] ?? 9) - (OV_RANK[b.src] ?? 9) || (/\bOSM\b/.test(a.name) ? 1 : 0) - (/\bOSM\b/.test(b.name) ? 1 : 0) || (a.y || 9999) - (b.y || 9999))[0];
  const ovs = {on: true, op: Math.min(1, Math.max(0.1, +ST.get('rim.ovop', 0.75) || 0.75)), swipe: false, sx: 0.5, pin: 0, pend: null, cn: null, margin: false};
  const CORNER = ['top-left (north-west)', 'top-right (north-east)', 'bottom-right (south-east)', 'bottom-left (south-west)'];
  let ovApi = null;   // the open overlay's controls, for the keyboard shortcuts

  /* ---------------- 2.0.0-beta.2: era switcher, auto-align, pin export, first-paint fix ---------------- */
  // Leaflet caches the container size when the map is made. If the viewer (or its bars) is laid out a frame later, or the
  // WebView has not painted yet, the cached size is stale/zero and neither the base map nor the warped sheet tiles are
  // drawn until a touch/drag causes a move. Re-measure after layout and redraw the overlay without needing a gesture.
  let viewerTouched = false;   // set by wakeMap once the user touches, clicks, scrolls or presses a key in the open viewer
  function wakeMap(map, layer) {
    if (!map) return;
    const el = map.getContainer();
    let touched = false, done = false, ro = null;
    viewerTouched = false;
    const timers = [];
    const mark = () => { touched = true; viewerTouched = true; };
    const evs = ['pointerdown', 'touchstart', 'mousedown', 'wheel', 'keydown'];
    evs.forEach(t => el.addEventListener(t, mark, {passive: true, capture: true}));
    const alive = () => !!vmap && vmap === map && !!el.isConnected;
    const isTileLayer = !!(layer && typeof L !== 'undefined' && L.TileLayer && layer instanceof L.TileLayer);
    // the sheet layer finishing its own load (image tiles) is another moment the compositor may need a kick
    // Never call redraw() on an L.TileLayer: redraw() destroys and re-fetches every tile, looping on 'load'.
    const onLayerLoad = () => { if (alive() && !isTileLayer) { kick(); kickSheetCompositor(map, layer); } };
    if (layer && typeof layer.on === 'function' && !isTileLayer) layer.on('load', onLayerLoad);
    const stop = () => { if (done) return; done = true; timers.forEach(clearTimeout); evs.forEach(t => el.removeEventListener(t, mark, {capture: true})); try { if (ro) ro.disconnect(); } catch (e) {} try { if (layer && typeof layer.off === 'function') layer.off('load', onLayerLoad); } catch (e) {} };
    // re-measure (invalidateSize does nothing when the cached size is already right) and redraw the sheet layer
    const kick = () => {
      if (!alive()) { stop(); return; }
      try {
        if (!el.clientWidth || !el.clientHeight) return;
        map.invalidateSize({animate: false, pan: false});
        if (layer && typeof layer.redraw === 'function' && !isTileLayer) layer.redraw();
      } catch (e) { /* map removed */ }
    };
    // Android WebView can leave freshly added image tiles unpainted until the map pane's transform changes (which a swipe
    // does). Move the pane by one pixel and back, which forces a real compositor frame without changing the view.
    const nudge = () => {
      if (!alive()) { stop(); return; }
      if (touched || map._animatingZoom || !map._loaded) return;
      try {
        if (!el.clientWidth || !el.clientHeight) return;
        const mp = map.getPanes().mapPane;
        map.panBy([1, 0], {animate: false});
        requestAnimationFrame(() => {
          if (!alive()) return;
          try {
            if (!touched && !map._animatingZoom) map.panBy([-1, 0], {animate: false});
            if (mp) { mp.style.willChange = 'transform'; void mp.offsetHeight; requestAnimationFrame(() => { try { mp.style.willChange = ''; } catch (e) {} }); }
            kickSheetCompositor(map, layer);
          } catch (e) { /* map removed */ }
        });
      } catch (e) { /* map removed */ }
    };
    requestAnimationFrame(() => { kick(); requestAnimationFrame(() => { kick(); nudge(); }); });
    timers.push(setTimeout(() => { kick(); nudge(); }, 150));
    timers.push(setTimeout(() => { kick(); nudge(); }, 450));
    // keep nudging through 500–2000 ms, when MapLibre GL / image tiles finish rendering on a phone (idle can take 2–4 s)
    timers.push(setTimeout(() => { kick(); nudge(); }, 900));
    timers.push(setTimeout(() => { kick(); nudge(); }, 1500));
    timers.push(setTimeout(stop, 3200));
    if (window.ResizeObserver) { ro = new ResizeObserver(() => kick()); ro.observe(el); }
  }

  // 2.0.0-beta.2 (versionCode 16): real two-frame compositor kick for the sheet.
  // The old nudge wrote the pane opacity and put it back in the same JS tick, which Blink optimises away, and when the
  // opacity was already 0.75 it wrote 0.75 -> 0.75 (a no-op). Here the sheet pane gets its own GPU layer, its opacity is
  // changed by 0.002 and its transform by 0.1 px, and both are restored on the NEXT animation frame, so the compositor
  // really sees a change and re-layers the sheet above the MapLibre GL canvas that was mounted after it.
  let kickRestore = null;   // overlay: () => paint(), so the opacity always returns to what the user chose
  let kickGuard = null;     // overlay: () => true when the kick must not touch the sheet (viewer closed)
  const kickPending = new WeakMap();
  const kickQueued = new WeakMap();   // a kick asked for while one is in flight: run once more after it restores
  function kickSheetCompositor(map, layer) {
    if (!map || !vmap || vmap !== map) return;
    if (kickGuard && kickGuard()) return;
    const panes = map.getPanes();
    const sheet = map.getPane && map.getPane('sheet');
    const pane = sheet || panes.tilePane;
    if (!pane) return;
    pane.style.isolation = 'isolate';
    pane.style.willChange = 'transform, opacity';
    const pending = kickPending.get(pane);
    if (pending) { kickQueued.set(pane, {map, layer}); return; }   // in flight: queue one follow-up instead of dropping it
    const hidden = !!sheet && (pane.style.opacity === '0' || (!ovs.on && !ovs.cn));
    const before = pane.style.opacity;
    if (!hidden) {
      const cur = before === '' ? 1 : parseFloat(before);
      if (cur >= 0.01) pane.style.opacity = String(Math.max(0.001, Math.round((cur - 0.002) * 1000) / 1000));
    }
    pane.style.transform = 'translate3d(0, 0, 0.1px)';
    kickPending.set(pane, true);
    requestAnimationFrame(() => {
      kickPending.delete(pane);
      try {
        if (!pane.isConnected || !vmap || vmap !== map || (kickGuard && kickGuard())) { if (!sheet) pane.style.opacity = before; return; }
        pane.style.transform = 'translate3d(0, 0, 0)';
        if (sheet && kickRestore) kickRestore();
        else if (!sheet) pane.style.opacity = before;
        else if (!hidden) pane.style.opacity = before;
        const isTile = !!(layer && typeof L !== 'undefined' && L.TileLayer && layer instanceof L.TileLayer);
        if (layer && typeof layer.redraw === 'function' && !isTile) layer.redraw();
      } catch (e) { /* map removed */ }
      const again = kickQueued.get(pane);
      if (again) { kickQueued.delete(pane); requestAnimationFrame(() => kickSheetCompositor(again.map, again.layer)); }
    });
  }

  const scaleShort = sc => { const m = /1\s*:\s*([\d,]+)/.exec(String(sc || '')); if (!m) return String(sc || ''); const n = +m[1].replace(/,/g, ''); return n >= 1000 ? '1:' + Math.round(n / 1000) + 'k' : '1:' + n; };
  // Sheets/editions that can be laid over the modern map and cover the given spot, oldest first.
  function eraCandidates(lat, lon, current) {
    if (!D || !Number.isFinite(lat) || !Number.isFinite(lon)) return current ? [current] : [];
    const list = D.sheets.filter(s => Array.isArray(s.b) && GEO.contains(s.b, lat, lon) && canOverlay(s));
    if (current && !list.some(s => s.id === current.id)) list.push(current);
    return list.sort((a, b) => (a.y || 9999) - (b.y || 9999) || String(a.no).localeCompare(String(b.no)) || String(a.id).localeCompare(String(b.id)));
  }
  const eraLabel = s => [s.y || '—', scaleShort(s.sc), s.no].concat(/\bOSM\b/.test(s.name || '') ? ['OSM'] : []).filter(Boolean).join(' · ');
  function fillEraSelect(s) {
    const sel = $('#ovEra'); if (!sel || !vmap) return;
    const c = vmap.getCenter();
    let list = eraCandidates(c.lat, c.lng, s);
    if (list.length > 60) { const near = x => x.id === s.id || x.no === s.no || x.src === s.src; list = list.filter(near).concat(list.filter(x => !near(x))).slice(0, 60); if (!list.some(x => x.id === s.id)) list.unshift(s); }
    sel.innerHTML = list.map(x => '<option value="' + esc(x.id) + '"' + (x.id === s.id ? ' selected' : '') + '>' + esc(eraLabel(x)) + '</option>').join('');
    sel.value = s.id;
    sel.onchange = () => {
      const id = sel.value; if (!id || id === s.id || !vmap) return;
      const cc = vmap.getCenter(), z = vmap.getZoom();
      go('#/overlay/' + enc(id) + '?lat=' + cc.lat.toFixed(6) + '&lon=' + cc.lng.toFixed(6) + '&z=' + z);
    };
  }

  // Alignment pins. scope 'sheet' = current sheet only; 'all' = every sheet with saved overlay data.
  function collectPins(scope, s) {
    const out = [], aligns = [];
    const ids = [];
    if (scope === 'all') { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('rim.ov.')) ids.push(k.slice(7)); } }
    else if (s) ids.push(s.id);
    for (const id of ids) {
      const sh = D.byId[id]; let v; try { v = JSON.parse(localStorage.getItem('rim.ov.' + id) || 'null'); } catch (e) { v = null; }
      if (!v || typeof v !== 'object') continue;
      const live = s && s.id === id && ovApi && ovApi.scanWidth ? ovApi.scanWidth() : 0;
      const wpx = +v.w || live || 0;
      const pins = (Array.isArray(v.pins) ? v.pins : []).filter(p => p && Array.isArray(p.ll) && Array.isArray(p.p));
      pins.forEach((p, i) => {
        out.push({lat: +p.ll[0], lon: +p.ll[1], x: wpx ? p.p[0] * wpx : NaN, y: wpx ? p.p[1] * wpx : NaN, sheetId: id, sheetNo: sh ? sh.no : '', year: sh ? sh.y : null, label: 'Pin ' + (i + 1) + (sh ? ' · ' + sh.no + (sh.y ? ' (' + sh.y + ')' : '') : '')});
      });
      if (sh && (pins.length || Array.isArray(v.c))) {
        const bounds = Array.isArray(v.ab) && v.ab.length === 4 ? v.ab : GR.sheetBounds(sh);
        let cornerLatLon = null;
        try {
          if (OV.goodCorners(v.c) && bounds && wpx) {
            const geo = GR.Georef(bounds, v.c, pins.map(p => ({px: [p.p[0] * wpx, p.p[1] * wpx], ll: p.ll})), {datum: GR.sheetDatum(sh)});
            cornerLatLon = v.c.map(([x, y]) => geo.toLatLng(x, y));
          }
        } catch (e) { cornerLatLon = null; }
        aligns.push({sheetId: id, sheetNo: sh.no, year: sh.y, bounds, corners: v.c || null, cornerLatLon, scanWidth: wpx || null, manual: !!v.m, autoBounds: Array.isArray(v.ab),
          pins: pins.map(p => ({x: +(p.p[0] * wpx).toFixed(1), y: +(p.p[1] * wpx).toFixed(1), lat: p.ll[0], lon: p.ll[1]}))});
      }
    }
    return {pins: out, aligns};
  }
  async function exportPins(kind) {
    const EX = window.RIM_EXPORT, MT = window.RIM_MAPTOOLS, s = vCur;
    if (!EX || !MT || !s || !kind) return;
    const all = kind.startsWith('all-'), fmt = kind.replace(/^all-/, '');
    const {pins, aligns} = collectPins(all ? 'all' : 'sheet', s);
    const wantsAlign = fmt === 'align' || (all && fmt === 'geojson');
    if (!pins.length && !(wantsAlign && aligns.length)) { toast(all ? 'No saved pins on any sheet yet.' : 'No pins on this sheet yet. Use Pin to add some.'); return; }
    const stamp = new Date().toISOString().slice(0, 10), base = 'RetroIndiaMaps-pins-' + (all ? 'all-sheets' : String(s.no).replace(/[^\w]+/g, '_')) + '-' + stamp;
    let blob, name;
    if (fmt === 'gpx') { blob = new Blob([EX.pinsGpx(pins, 'Retro India Maps pins')], {type: 'application/gpx+xml'}); name = base + '.gpx'; }
    else if (fmt === 'kml') { blob = new Blob([EX.pinsKml(pins, 'Retro India Maps pins')], {type: 'application/vnd.google-earth.kml+xml'}); name = base + '.kml'; }
    else { blob = new Blob([EX.pinsGeoJson(pins, 'Retro India Maps pins', wantsAlign ? aligns : null)], {type: 'application/geo+json'}); name = base + '.geojson'; }
    try { const r = await MT.saveExport(name, blob, false); toast('Saved ' + r.where + ' (' + pins.length + ' pin' + (pins.length === 1 ? '' : 's') + ')', 6000); if (r.android) MT.shareExport(r.name); }
    catch (e) { toast('Could not export pins: ' + (e && e.message || e), 6000); }
  }

  /* ----- Auto-align: relaxed printed frame + corner-tick OCR  ----- */
  function collarCrops(im, corners) {
    // im: sampled RGBA image; corners TL, TR, BR, BL in the same pixels. One crop per corner covering the collar outside it.
    const W = im.width, H = im.height, out = {};
    const cw = Math.round(Math.min(W, H) * 0.16), ch = Math.round(Math.min(W, H) * 0.12), inset = Math.round(Math.min(W, H) * 0.02);
    const names = ['tl', 'tr', 'br', 'bl'];
    corners.forEach((c, i) => {
      const left = i === 0 || i === 3, top = i === 0 || i === 1;
      let x0 = left ? c[0] - cw : c[0] - inset, x1 = left ? c[0] + inset : c[0] + cw;
      let y0 = top ? c[1] - ch : c[1] - inset, y1 = top ? c[1] + inset : c[1] + ch;
      x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(W, Math.ceil(x1)); y1 = Math.min(H, Math.ceil(y1));
      const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0), d = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) d.set(im.data.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x1) * 4), y * w * 4);
      out[names[i]] = {data: d, width: w, height: h, rect: [x0, y0, x1, y1]};
    });
    return out;
  }
  function cropToDataUrl(c, scale) {
    const cv = document.createElement('canvas'); cv.width = Math.round(c.width * scale); cv.height = Math.round(c.height * scale);
    const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
    t.getContext('2d').putImageData(new ImageData(c.data, c.width, c.height), 0, 0);
    const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(t, 0, 0, cv.width, cv.height);
    const u = cv.toDataURL('image/jpeg', 0.92); cv.width = cv.height = t.width = t.height = 0; return u;
  }

  async function ocrCropTexts(crops) {
    const cap = window.Capacitor && window.Capacitor.Plugins, DK = window.RIM_DESKTOP;
    const texts = {};
    let reader = null;
    if (cap && cap.OcrWorker && typeof cap.OcrWorker.recognizeImage === 'function') {
      reader = async u => { const r = await cap.OcrWorker.recognizeImage({image: u.split(',')[1]}); return ((r && r.lines) || []).map(l => typeof l === 'string' ? l : l.text).join(' '); };
    } else if (DK && typeof DK.ocrRecognizeImage === 'function') {
      reader = async u => { const r = await DK.ocrRecognizeImage(u.split(',')[1]); return ((r && r.lines) || []).map(l => typeof l === 'string' ? l : l.text).join(' '); };
    }
    if (!reader) return {texts, source: 'none'};
    for (const k of Object.keys(crops)) {
      try { texts[k] = await reader(cropToDataUrl(crops[k], 2)); } catch (_) { texts[k] = ''; }
    }
    return {texts, source: 'crop-ocr'};
  }
  async function vOverlay(parts, q) {
    const s = D.byId[parts[1]]; if (!canOverlay(s)) return go(s ? '#/sheet/' + enc(s.id) : '#/maps');
    page('<div class="empty">Opening…</div>');
    const V = $('#viewer'); V.classList.remove('hidden'); V.classList.add('ov');
    $('#vTitle').textContent = `${s.no} · ${s.y || ''} · ${s.name}`; $('#vMsg').textContent = 'Loading…';
    vCur = s; updVSave(s); $('#vOv').classList.add('hidden'); $('#ovBar').classList.remove('hidden'); ovs.pin = 0; ovs.pend = null; ovs.cn = null; ovs.margin = false;
    const mine = {dead: false};
    kickRestore = null; kickGuard = () => mine.dead;
    cleanup = () => { mine.dead = true; kickRestore = null; kickGuard = null; ovApi = null; dropViewer(); if (src) src.img = null; if (vUrl && IMG.release) { IMG.release(vUrl); vUrl = null; } vCur = null; delete document.body.dataset.viewer; delete document.body.dataset.overlay;
      $('#ovSwipe').classList.add('hidden'); $('#ovBar').classList.add('hidden'); V.classList.add('hidden'); V.classList.remove('ov'); };
    // 1. the scan: the Rust tile pyramid on the desktop, a downscaled copy elsewhere
    let src = null;
    if (ST.tilesAvailable) {
      if (!ST.isDownloaded(s.id) && !state.online) { $('#vMsg').textContent = 'Not saved on this device, and you are offline.'; return; }
      let t; try { t = await ST.tiles(s, (got, tot) => { if (!mine.dead) $('#vMsg').textContent = `Fetching ${s.no}: ${tot ? Math.round(100 * got / tot) + '%' : (got / 1048576).toFixed(1) + ' MB'}`; }); }
      catch (e) { if (!mine.dead) $('#vMsg').textContent = 'Could not open this scan: ' + ST.errText(e); return; }
      if (mine.dead || !t) return; src = {kind: 'tiles', url: t.url, tileSize: t.tileSize, maxZoom: t.maxZoom, width: t.width, height: t.height};
    } else {
      let url; try { url = await sheetUrl(s, VIEW_MAX); } catch (e) { if (!mine.dead) $('#vMsg').textContent = 'Could not open this scan: ' + ST.errText(e); return; }
      if (mine.dead) { if (url && IMG.release) IMG.release(url); return; }
      if (!url) { $('#vMsg').textContent = url === false ? 'Could not fetch the sheet.' : 'Not saved on this device, and you are offline.'; return; }
      vUrl = url;
      const im = await new Promise(ok => { const i = new Image(); if (!/^blob:|^data:/.test(url)) i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => ok(null); i.src = url; });
      if (mine.dead) return; if (!im) { $('#vMsg').textContent = 'Could not load the image.'; return; }
      // Android WebView: decode the bitmap fully before the warped tiles use it
      if (im.decode) { try { await im.decode(); } catch (e) { /* fall back to the loaded image */ } }
      if (mine.dead) return;
      src = {kind: 'image', url, width: im.naturalWidth, height: im.naturalHeight, dispW: im.naturalWidth, dispH: im.naturalHeight, img: im};
    }
    // 2. where it goes: from the sheet number, with the collar trimmed at the neatline
    $('#vMsg').textContent = 'Finding the sheet border…';
    const pl = await OV.place(ST, s, src); if (mine.dead) return;
    const W = src.width, store = () => OV.load(ST, s.id), pinsPx = () => (store().pins || []).map(p => ({px: [p.p[0] * W, p.p[1] * W], ll: p.ll}));
    const geoNow = () => GR.Georef(pl.bounds, pl.corners, pinsPx(), {datum: pl.datum});
    let geo = geoNow();
    // 3. the map: satellite underneath, the sheet in its own pane above
    vmap = L.map('vMap', {zoomSnap: 0.25, zoomControl: false, attributionControl: true, minZoom: 4, maxZoom: 18, worldCopyJump: false, keyboard: false});
    vmap.attributionControl.setPrefix(false);
    // 1.3.2: the modern base map (OpenStreetMap street map by default, satellite as a toggle) is added by RIM_MAPTOOLS.
    const pane = vmap.createPane('sheet'); pane.style.zIndex = '350'; pane.style.pointerEvents = 'none'; pane.style.transform = 'translate3d(0, 0, 0)'; pane.style.willChange = 'transform, opacity'; pane.style.isolation = 'isolate';
    const nl = pl.corners.map(c => geo.toLatLng(c[0], c[1]));
    // Give the map its view first, so the warped sheet is added to a loaded map and its tiles are laid out for the real view.
    // An era switch keeps the previous centre and zoom: apply that view here instead of fitting the sheet.
    // Lay the tool and coordinate bars out before fitting, so the map is fitted to its final size.
    $('#toolBar').classList.remove('hidden'); $('#coordBox').classList.remove('hidden');
    const jump0 = (() => { const la = parseFloat(q.get('lat')), lo = parseFloat(q.get('lon')); return isFinite(la) && isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? [la, lo] : null; })();
    const ez0 = parseFloat(q.get('z'));
    if (jump0 && Number.isFinite(ez0)) vmap.setView(jump0, Math.max(4, Math.min(18, ez0)), {animate: false});
    else vmap.fitBounds(L.latLngBounds(nl), {padding: [12, 12]});
    const Warp = OV.makeLayer(L), layer = new Warp(src, geo, {pane: 'sheet'}).addTo(vmap);
    const pinLayer = L.layerGroup().addTo(vmap);
    const drawPins = () => { pinLayer.clearLayers(); (store().pins || []).forEach(p => L.circleMarker(p.ll, {radius: 7, color: '#fff', weight: 2, fillColor: '#9c2a1b', fillOpacity: 1, interactive: false}).addTo(pinLayer));
      if (ovs.pend) L.circleMarker(geo.toLatLng(ovs.pend[0], ovs.pend[1]), {radius: 9, color: '#9c2a1b', weight: 3, fill: false, dashArray: '3 3', interactive: false}).addTo(pinLayer);
      (ovs.cn || []).forEach((p, i) => L.marker(geo.toLatLng(p[0], p[1]), {interactive: false, icon: L.divIcon({className: 'rim-corner', html: String(i + 1), iconSize: [22, 22], iconAnchor: [11, 11]})}).addTo(pinLayer));
      const n = (store().pins || []).length; $('#ovUndo').disabled = !n; $('#ovReset').disabled = !n && !pl.manual; $('#ovPin').classList.toggle('on', !!ovs.pin); $('#ovCorners').classList.toggle('on', !!ovs.cn); $('#ovMargin').classList.toggle('on', ovs.margin); };
    const paint = () => { pane.style.opacity = ovs.on || ovs.cn ? String(ovs.cn ? 1 : ovs.pin === 2 ? Math.min(ovs.op, 0.35) : ovs.pin === 1 ? 1 : ovs.op) : '0'; $('#ovOp').value = Math.round(ovs.op * 100); $('#ovOn').classList.toggle('on', ovs.on); $('#ovSw').classList.toggle('on', ovs.swipe); clip(); };
    // swipe: the sheet shows left of the divider, the satellite picture right of it
    const clip = () => {
      const sw = $('#ovSwipe'); sw.classList.toggle('hidden', !ovs.swipe || !vmap);
      if (!ovs.swipe || !vmap) { layer.setSwipe(null); return; }
      // 1.3.2: the swipe is cut into the sheet layer's own clip (a clip on the pane breaks in the AppImage's WebKit)
      layer.setSwipe(vmap.getSize().x * ovs.sx); sw.style.left = (ovs.sx * 100) + '%';
    };
    vmap.on('move zoom resize viewreset', clip);
    let tools = null;
    const hint = () => {
      const oldPinBtn = $('#pinAtXhair'); if (oldPinBtn) oldPinBtn.remove();
      if (ovs.pin > 0 && document.body.dataset.input !== 'mouse' && tools && typeof tools.crosshairLL === 'function') {
        $('#vMsg').textContent = ovs.pin === 1 ? 'Aim crosshair (or tap) a landmark on the OLD map' : 'Now aim crosshair (or tap) that same spot on the MODERN map';
        const b = document.createElement('button');
        b.type = 'button'; b.id = 'pinAtXhair'; b.className = 'chip pri pin-xhair-btn';
        b.textContent = ovs.pin === 1 ? '📍 Pin old-map spot under crosshair' : '📍 Pin modern spot under crosshair';
        L.DomEvent.disableClickPropagation(b);
        b.addEventListener('touchstart', e => e.stopPropagation(), {passive: true});
        b.addEventListener('touchend', e => e.stopPropagation(), {passive: true});
        b.onclick = () => { const c = tools.crosshairLL(); if (c) applyPinLL({ lat: c.lat, lng: c.lon }); };
        vmap.getContainer().appendChild(b);
        return;
      }
      $('#vMsg').textContent = ovs.cn ? `Mark the border: tap the ${CORNER[ovs.cn.length]} corner of the map, where its edge lines meet (${ovs.cn.length + 1} of 4). Zoom in for precision · Esc cancels` : ovs.pin === 1 ? 'Pin a spot: tap a place you can recognise on the OLD map (a bridge, a junction, a river bend)…' : ovs.pin === 2 ? '…now tap the same place on the satellite picture.' :
      (pl.found ? (pl.partialFrame && !pl.autoBounds ? 'Combined sheet: the printed border was found, but it may cover only part of the joined sheets. Tap Auto-align to read the corner figures, or pin spots. · ' : '') : 'Could not find the sheet border, so its position is approximate. Tap Auto-align, ⌗ Corners to mark the 4 corners of the map, or pin two spots. · ') + (document.body.dataset.input === 'mouse' ? 'O shows/hides the sheet · [ and ] change its opacity · scroll to zoom' : 'Pinch to zoom · drag the slider to fade the sheet'); };
    const refit = () => { geo = geoNow(); layer.setGeoref(geo); drawPins(); };
    // marking the 4 corners by hand (when the border was not found, or was found wrongly): the whole scan is shown, each tap is
    // turned into a scan pixel through the current placement, and the 4 corners then replace the automatic ones (kept per sheet)
    const startCorners = () => { ovs.pin = 0; ovs.pend = null; ovs.cn = []; layer.setFull(true); paint(); hint(); drawPins(); };
    const endCorners = () => { ovs.cn = null; layer.setFull(ovs.margin); paint(); hint(); drawPins(); };
    const cornerTap = ll => {
      const p = geo.toPx(ll.lat, ll.lng); if (p[0] < 0 || p[1] < 0 || p[0] > W || p[1] > src.height) return toast('That is outside the scan');
      ovs.cn.push(p); if (ovs.cn.length < 4) { hint(); drawPins(); return; }
      const q = ovs.cn, cross = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      const turns = q.map((a, i) => cross(a, q[(i + 1) % 4], q[(i + 2) % 4])), area = Math.abs(q.reduce((t, a, i) => t + a[0] * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * a[1], 0)) / 2;
      if (!turns.every(t => t > 0) || area < 0.1 * W * src.height) { toast('Those corners do not make the map’s outline (tap them in order: top-left, top-right, bottom-right, bottom-left). Try again.'); ovs.cn = []; hint(); drawPins(); return; }
      OV.saveCorners(ST, s.id, q, W); pl.corners = q.map(c => c.slice()); pl.found = true; pl.manual = true; document.body.dataset.overlay = 'manual';
      endCorners(); refit(); vmap.fitBounds(L.latLngBounds(pl.corners.map(c => geo.toLatLng(c[0], c[1]))), {padding: [12, 12]}); toast('Corners saved for this sheet');
    };
    const applyPinLL = ll => {
      if (ovs.pin === 1) { const p = geo.toPx(ll.lat, ll.lng); if (p[0] < 0 || p[1] < 0 || p[0] > W || p[1] > src.height) return toast('That is outside the sheet'); ovs.pend = p; ovs.pin = 2; }
      else if (ovs.pin === 2) { const v = store(); v.pins = (v.pins || []).concat([{p: [ovs.pend[0] / W, ovs.pend[1] / W].map(x => Math.round(x * 1e6) / 1e6), ll: [+ll.lat.toFixed(6), +ll.lng.toFixed(6)]}]); OV.save(ST, s.id, v); ovs.pend = null; ovs.pin = 0; refit(); toast(v.pins.length === 1 ? 'Pinned. One more pin also fixes the size and angle.' : 'Pinned'); }
      else return;
      paint(); hint(); drawPins();
    };
    vmap.on('click', e => {
      if (ovs.cn) return cornerTap(e.latlng);
      applyPinLL(e.latlng);
    });
    // 2.0.0-beta.2 Auto-align: (1) re-detect the printed border, with the relaxed frame pass for combined sheets;
    // (2) crop the collar outside the four neatline corners and read the printed degree/minute figures (native crop OCR if
    // available, else text this device already indexed for this sheet); (3) parse + sanity-check them into true bounds.
    let autoBusy = false;
    async function autoAlignSheet() {
      if (autoBusy) return; autoBusy = true;
      const btn = $('#ovAuto'); if (btn) btn.disabled = true;
      try {
        $('#vMsg').textContent = 'Auto-align: looking for the printed border…';
        const nominal = pl.nominal || GR.sheetBounds(s);
        let im = null;
        try { im = await OV.sampleImage(src, Math.min(src.width || 2600, 2600)); } catch (e) { im = null; }
        let frameNote = '';
        if (im && !pl.manual) {
          const detect = GR.isSoi(s) ? GR.detectSoiNeatline : GR.detectNeatline;
          let r = detect(im, {ratio: GR.blockRatio(nominal), combined: !!pl.combined});
          if (r && r.ok && OV.goodCorners(r.corners)) {
            const k = src.width / im.width;
            pl.corners = r.corners.map(([x, y]) => [x * k, y * k]); pl.found = true; pl.partialFrame = !!r.partialFrame;
            const v = store(); v.c = pl.corners.map(c => c.map(x => Math.round(x * 10) / 10)); v.w = src.width; delete v.m; if (r.partialFrame) v.pf = 1; else delete v.pf; OV.save(ST, s.id, v);
            frameNote = r.partialFrame ? 'Printed border found (combined sheet, cropped frame). ' : 'Printed border found. ';
          } else frameNote = pl.found ? '' : 'Printed border not found. ';
        }
        let texts = {}, source = 'none';
        if (im && pl.found) {
          const k = im.width / src.width;
          const crops = collarCrops(im, pl.corners.map(([x, y]) => [x * k, y * k]));
          const got = await ocrCropTexts(crops, s, src, pl); texts = got.texts; source = got.source;
        }
        if (im) im.data = null;
        const parsed = Object.values(texts).some(t => t && t.trim()) ? GR.parseCornerBoundsFromText(texts, nominal) : {ok: false, why: 'no corner figures read'};
        if (parsed.ok) {
          const v = store(); v.ab = parsed.bounds; OV.save(ST, s.id, v);
          pl.bounds = parsed.bounds.slice(); pl.autoBounds = true;
          refit(); paint(); drawPins();
          const b = parsed.bounds, f = x => { const d = Math.floor(x), m = Math.round((x - d) * 60); return d + '°' + String(m).padStart(2, '0') + "'"; };
          const msg = frameNote + 'Auto-aligned from the corner figures: ' + f(b[0]) + '–' + f(b[2]) + ' N, ' + f(b[1]) + '–' + f(b[3]) + ' E.';
          $('#vMsg').textContent = msg; toast(msg, 7000);
          document.body.dataset.overlay = pl.manual ? 'manual' : 'auto';
        } else {
          refit(); paint(); drawPins();
          const why = source === 'none' ? 'On-device text reading is not available here.' : 'The corner figures could not be read reliably (' + parsed.why + ').';
          const msg = frameNote + 'Auto-align: ' + why + ' Download the optional OCR pack in About → Settings, or tap 📍 Pin on three spots that are not in a straight line.';
          $('#vMsg').textContent = msg; toast(msg, 8000);
        }
        fillEraSelect(s);
      } catch (e) { toast('Auto-align failed: ' + (e && e.message || e), 6000); }
      finally { autoBusy = false; if (btn) btn.disabled = false; }
    }
    ovApi = {
      toggle() { ovs.on = !ovs.on; paint(); },
      opacity(d) { ovs.op = Math.min(1, Math.max(0.1, Math.round((ovs.op + d) * 20) / 20)); ovs.on = true; ST.set('rim.ovop', ovs.op); paint(); },
      setOpacity(v) { ovs.op = Math.min(1, Math.max(0.1, v)); ovs.on = true; ST.set('rim.ovop', ovs.op); paint(); },
      swipe() { ovs.swipe = !ovs.swipe; paint(); },
      pin() { if (ovs.cn) endCorners(); ovs.pin = ovs.pin ? 0 : 1; ovs.pend = null; paint(); hint(); drawPins(); },
      corners() { if (ovs.cn) return endCorners(); startCorners(); },
      margin() { ovs.margin = !ovs.margin; if (!ovs.cn) layer.setFull(ovs.margin); paint(); },
      cornerTap(lat, lon) { if (ovs.cn) cornerTap({lat, lng: lon}); },
      placement: () => ({found: pl.found, manual: pl.manual, why: pl.why, datum: pl.datum, corners: pl.corners.map(c => c.slice()), bounds: pl.bounds.slice()}),
      geo: () => geo,
      scanWidth: () => W,
      autoAlign: () => autoAlignSheet(),
      undo() { const v = store(); if (!(v.pins || []).length) return; v.pins.pop(); OV.save(ST, s.id, v); refit(); paint(); toast('Removed the last pin'); },
      reset() { const v = store(); if (!(v.pins || []).length && !pl.manual) return; if (!confirm(pl.manual ? 'Remove all pins and the corners you marked on this sheet, and go back to the automatic position?' : 'Remove all pins on this sheet and go back to the automatic position?')) return;
        v.pins = []; OV.save(ST, s.id, v); if (pl.manual) { OV.clearCorners(ST, s.id); return route(); } refit(); paint(); },
      cancel() { if (ovs.cn) { endCorners(); return true; } if (!ovs.pin) return false; ovs.pin = 0; ovs.pend = null; paint(); hint(); drawPins(); return true; },
      dragSwipe(fx) { ovs.sx = Math.min(0.98, Math.max(0.02, fx)); clip(); },
      toggleSheetMenu() {
        const m = $('#sheetMenu'); if (!m || !vmap) return;
        const opening = m.classList.contains('hidden');
        if (tools && tools.closeTransient) tools.closeTransient();
        if (!opening) return;
        const c = vmap.getCenter();
        const list = eraCandidates(c.lat, c.lng, s);
        m.innerHTML = list.map(x => `<button type="button" class="chip${x.id === s.id ? ' on' : ''}" role="menuitem" data-sheet-id="${esc(x.id)}">${esc(eraLabel(x))}${x.id === s.id ? ' ✓' : ''}</button>`).join('');
        m.classList.remove('hidden');
        const sel = $('#ovEra'), vr = $('#vMap').getBoundingClientRect();
        if (sel) { const br = sel.getBoundingClientRect(); m.style.left = Math.max(8, Math.min(br.left - vr.left, Math.max(8, vr.width - m.offsetWidth - 8))) + 'px'; }
        m.querySelectorAll('[data-sheet-id]').forEach(b => {
          b.onclick = () => {
            m.classList.add('hidden');
            const id = b.dataset.sheetId;
            if (!id || id === s.id || !vmap) return;
            const ct = vmap.getCenter();
            go(`#/overlay/${enc(id)}?lat=${ct.lat.toFixed(5)}&lon=${ct.lng.toFixed(5)}&z=${vmap.getZoom().toFixed(2)}`);
          };
        });
        const curBtn = m.querySelector('.on') || m.querySelector('button');
        if (curBtn) curBtn.focus();
      },
    };
    paint(); hint(); drawPins();
    kickRestore = () => { if (!mine.dead) paint(); };
    document.body.dataset.viewer = W + 'x' + src.height; document.body.dataset.overlay = pl.manual ? 'manual' : pl.found ? 'neatline' : 'approx';
    // 1.3.2 tools
    const MT = window.RIM_MAPTOOLS;
    const jump = (() => { const la = parseFloat(q.get('lat')), lo = parseFloat(q.get('lon')); return isFinite(la) && isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? [la, lo] : null; })();
    viewerTouched = false;   // a new overlay: satellite reports ready synchronously, before wakeMap runs
    tools = MT ? MT.attach({
      map: vmap, sheet: s, src, pane, toast, jump,
      // the street map (MapLibre GL) is mounted asynchronously after the sheet: re-layer the sheet when it is ready
      onBaseReady: () => {
        if (mine.dead || !vmap) return;
        kickSheetCompositor(vmap, layer);
        // a swipe pops the sheet up instantly: mimic it with a 1 px pan and back, only while the user has not interacted
        const map = vmap;
        if (viewerTouched || map._animatingZoom || !map._loaded) return;
        try {
          map.panBy([1, 0], {animate: false});
          requestAnimationFrame(() => {
            try {
              if (vmap === map && !viewerTouched && !map._animatingZoom) map.panBy([-1, 0], {animate: false});
              if (vmap === map && !mine.dead) kickSheetCompositor(map, layer);
            } catch (e) { /* map removed */ }
          });
        } catch (e) { /* map removed */ }
      },
      // typical placement error before pins: one-inch SoI sheets are drawn 4× larger than AMS ones
      baseErr: !pl.found ? 1000 : s.src === 'soi-1' ? 100 : s.src === 'soi-h' ? 150 : s.src === 'soi-m' ? 800 : 300,
      geo: () => geo,
      pins: () => (store().pins || []).length,
      alignPins: () => store().pins || [],
      searchLoc: jump ? { lat: jump[0], lon: jump[1], name: '' } : (state.lastSearchLoc || null),
      onPinAlign: () => ovApi && ovApi.pin(),
      sheetImageBlob: async () => {
        // the full-resolution scan file (saved, cached, or fetched), not the downscaled display copy
        let u = await ST.localUrl(s.id);
        if (!u && ST.native) u = await ST.fetchTemp(s);
        if (!u) u = s.u;
        const r = await fetch(u); if (!r.ok) throw new Error('could not read the scan');
        return r.blob();
      },
    }) : null;
    clearViewerTools();
    const MT2 = window.RIM_MAPTOOLS;
    inspectApi = MT2 && typeof MT2.attachInspect === 'function' ? MT2.attachInspect({
      mode: 'overlay', map: vmap, sheet: s, D, toast,
      getGeo: () => geo,
      getSheetSource: () => ({ kind: 'overlay', img: (src && src.img) || null, srcW: (src && src.width) || 0, srcH: (src && src.height) || 0, geo }),
      onOpen: () => { if (measureApi && measureApi.isActive()) measureApi.close(); },
      onSearchTerm: term => { state.q = term; $('#q').value = term; go('#/search'); },
      onSaveFind: (lat, lon, name, note) => tools && tools.openSaveFind && tools.openSaveFind(lat, lon, name, note),
      onOpenExternal: url => openExternalUrl(url),
    }) : null;
    measureApi = MT2 && typeof MT2.attachMeasure === 'function' ? MT2.attachMeasure({
      mode: 'overlay', map: vmap, sheet: s, D,
      getGeo: () => geo,
      onOpen: () => { if (inspectApi && inspectApi.isActive()) inspectApi.close(); },
    }) : null;
    fitSheetFn = () => vmap && vmap.fitBounds([[pl.bounds[0], pl.bounds[1]], [pl.bounds[2], pl.bounds[3]]], {padding: [16, 16]});
    setupDpad(s, 'overlay');
    const unCtrlOv = wireCtrlDrag(vmap);
    {
      const prev = cleanup;
      cleanup = () => {
        unCtrlOv();
        clearViewerTools();
        if (tools) { try { tools.destroy(); } catch (e) {} }
        prev();
      };
      if (tools) ovApi.tools = tools;
    }
    // era switch: keep the same centre and zoom
    const ez = parseFloat(q.get('z'));
    if (jump && Number.isFinite(ez)) vmap.setView(jump, Math.max(4, Math.min(18, ez)), {animate: false});
    fillEraSelect(s);
    vmap.on('moveend', () => fillEraSelect(s));
    // the bars and tools are laid out now: re-measure once, then wake the compositor
    try { vmap.invalidateSize({animate: false, pan: false}); } catch (e) { /* ignore */ }
    kickSheetCompositor(vmap, layer);
    wakeMap(vmap, layer);
  }
  $('#ovOn').onclick = () => ovApi && ovApi.toggle();
  $('#ovOp').oninput = e => ovApi && ovApi.setOpacity(e.target.value / 100);
  $('#ovSw').onclick = () => ovApi && ovApi.swipe();
  $('#ovPin').onclick = () => ovApi && ovApi.pin();
  $('#ovUndo').onclick = () => ovApi && ovApi.undo();
  $('#ovReset').onclick = () => ovApi && ovApi.reset();
  $('#ovCorners').onclick = () => ovApi && ovApi.corners();
  $('#ovMargin').onclick = () => ovApi && ovApi.margin();
  if ($('#ovAuto')) $('#ovAuto').onclick = () => ovApi && ovApi.autoAlign && ovApi.autoAlign();
  if ($('#exportMenu')) $('#exportMenu').addEventListener('click', e => { const b = e.target.closest('[data-pin-exp]'); if (b) exportPins(b.dataset.pinExp); });
  $('#vOv').onclick = () => vCur && go('#/overlay/' + enc(vCur.id));
  $('#wikiPane').addEventListener('click', e => { const h = $('#screen').onclick; if (h) h(e); });   // the place page's Wikipedia controls, moved to the right pane
  $('#ovSwipe').addEventListener('pointerdown', e => {
    const el = e.currentTarget, box = $('#vMap').getBoundingClientRect(); el.setPointerCapture(e.pointerId); e.preventDefault();
    const mv = ev => ovApi && ovApi.dragSwipe((ev.clientX - box.left) / box.width), up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
  $('#vBack').onclick = () => (history.length > 1 ? history.back() : go('#/maps'));
  $('#vSave').onclick = () => vCur && toggleSave(vCur, $('#vSave'), null);

  /* ---------------- places & stations lists ---------------- */
  function placeListHtml(items, filter, limit, sortBy) {
    const fq = GEO.fold(filter || ''); let l = fq ? items.filter(p => GEO.fold(p.name).includes(fq) || p.alts.includes(fq)) : items;
    l = l.slice().sort(sortBy === 'pop' ? (a, b) => b.pop - a.pop || a.name.localeCompare(b.name) : (a, b) => (a.kind === 'historic' ? 0 : 1) - (b.kind === 'historic' ? 0 : 1) || a.name.localeCompare(b.name));
    return l.slice(0, limit).map(p => placeRow(p)).join('') + (l.length > limit ? `<div class="row" data-more="1"><div class="tx"><b>Show more (${n0(l.length - limit)} left)</b></div></div>` : '') + (l.length ? '' : '<div class="empty">No match.</div>');
  }
  function listWithFilter(items, sortBy, host) {
    let limit = 120, f = '';
    host.innerHTML = `<input class="filter" type="search" placeholder="Filter ${n0(items.length)} entries…" aria-label="Filter"><div class="list"></div>`;
    const box = host.querySelector('.list'), inp = host.querySelector('input');
    const draw = () => { box.innerHTML = placeListHtml(items, f, limit, sortBy); };
    inp.oninput = () => { f = inp.value; limit = 120; draw(); };
    box.onclick = e => { if (e.target.closest('[data-more]')) { limit += 200; draw(); e.stopPropagation(); } };
    draw();
  }
  function vPlaces(parts, q, kinds, tab, title) {
    const cc = q.get('cc'), st = q.get('st'), d = q.get('d'), base = '#/' + tab;
    const all = D.placesOf(kinds);
    if (!cc) {   // root: countries and states
      const tree = new Map(); all.forEach(p => { const c = tree.get(p.cc) || tree.set(p.cc, new Map()).get(p.cc); c.set(p.state, (c.get(p.state) || 0) + 1); });
      const hist = all.filter(p => p.kind === 'historic');
      let h = `<h1>${title}</h1><p class="sub">${tab === 'places' ? 'Towns and cities (5,000+ people) grouped by state, then district.' : 'Railway stations from GeoNames, plus the historic sites of the Darjeeling Himalayan Railway taken from the 1930s sheets.'}</p>`;
      if (hist.length) h += `<h2>Historic DHR sites (${hist.length})</h2>` + row({href: `${base}?cc=IN&st=${enc('West Bengal')}&d=__hist`, title: 'Kishanganj branch, Teesta Valley line and Siliguri', sub: 'Siliguri Road, Kishanganj City, Sevoke and the 1931–38 station marks', wrap: true, ic: 'DHR', icc: 'hist'});
      [...tree.keys()].sort((a, b) => (a === 'IN' ? -1 : b === 'IN' ? 1 : D.countries[a].localeCompare(D.countries[b]))).forEach(c => {
        const sts = tree.get(c); h += `<h2>${esc(D.countries[c] || c)} (${n0([...sts.values()].reduce((a, b) => a + b, 0))})</h2>` +
          [...sts.keys()].sort((a, b) => (!a - !b) || a.localeCompare(b)).map(s => row({href: `${base}?cc=${c}&st=${enc(s)}`, title: s || '(state not recorded)', right: n0(sts.get(s))})).join(''); });
      return page(h);
    }
    if (d === '__hist') { const items = all.filter(p => p.kind === 'historic'); page(`<h1>Historic DHR sites</h1><p class="sub">Positions are approximate and read off the 1931–38 survey sheets.</p><div id="lst"></div>`); return listWithFilter(items, 'name', $('#lst')); }
    const inState = all.filter(p => p.cc === cc && (p.state || '') === (st || ''));
    const dists = new Map(); inState.forEach(p => dists.set(p.district, (dists.get(p.district) || 0) + 1));
    const crumb = `<p class="sub"><a data-href="${base}">${title}</a> › ${esc(D.countries[cc] || cc)} › ${esc(st || '(unknown)')}${d != null ? ' › ' + esc(d || '(district not recorded)') : ''}</p>`;
    if (d == null && dists.size > 1 && inState.length > 60) {
      page(`<h1>${esc(st || '(state not recorded)')}</h1>${crumb}<input class="filter" id="sf" type="search" placeholder="Filter ${n0(inState.length)} ${tab} in ${esc(st)}…"><div id="lst"><h2>Districts (${dists.size})</h2>${[...dists.keys()].sort((a, b) => (!a - !b) || a.localeCompare(b)).map(k => row({href: `${base}?cc=${cc}&st=${enc(st)}&d=${enc(k)}`, title: k || '(district not recorded)', right: n0(dists.get(k))})).join('')}</div>`);
      const dh = $('#lst').innerHTML; $('#sf').oninput = e => { const v = e.target.value; if (!v) $('#lst').innerHTML = dh; else listWithFilter(inState, 'pop', $('#lst')), $('#lst input').value = v, $('#lst input').dispatchEvent(new Event('input')); };
      return;
    }
    const items = d == null ? inState : inState.filter(p => (p.district || '') === d);
    page(`<h1>${esc(d || st || '(not recorded)')}</h1>${crumb}<div id="lst"></div>`); listWithFilter(items, tab === 'places' ? 'pop' : 'name', $('#lst'));
  }

  /* ---------------- place page ---------------- */
  function vPlace(parts) { const p = D.places[+parts[1]]; if (!p) return go('#/places'); placePage(p, p.lat, p.lon); }
  function vAt(parts) { const c = (parts[1] || '').split(',').map(Number); if (c.length !== 2 || c.some(isNaN)) return go('#/maps'); placePage(null, c[0], c[1]); }
  // picture URLs held in the Wikipedia cache for a place (all languages)
  function thumbsOf(p) {
    const out = [];
    ['en', 'bn', 'hi'].forEach(l => { const c = ST.wikiCache.get(WIKI.key(p, l)); if (c) [c.summary, c.english].forEach(x => { if (x && x.thumb) out.push(x.thumb); }); });
    return out;
  }
  function placePage(p, lat, lon) {
    if (Number.isFinite(lat) && Number.isFinite(lon)) state.lastSearchLoc = { lat, lon, name: p ? p.name : '' };
    const key = p ? D.placeKey(p) : null, title = p ? p.name : GEO.fmtLL(lat, lon);
    const covering = D.sheetsAt(lat, lon), near = D.nearby(lat, lon, p ? 8 : 10, p ? p.i : -1, 40);
    const kind = p ? (p.kind === 'historic' ? '<span class="badge hist">historic site</span>' : p.kind === 'station' ? '<span class="badge st">station</span>' : '<span class="badge">place</span>') : '<span class="badge">location</span>';
    page(`<h1>${esc(title)}</h1>
      <p class="sub">${kind}${p ? esc([p.district, p.state, p.cc !== 'IN' ? D.countries[p.cc] : '', p.kind === 'town' && p.pop ? 'pop. ' + n0(p.pop) : ''].filter(Boolean).join(' · ')) : 'Everything catalogued for this spot'}<br>${esc(GEO.fmtLL(lat, lon))}</p>
      ${p && p.note ? `<div class="card hint">${esc(p.note)}</div>` : ''}
      <div class="btns">${p ? '<button class="chip" id="savePlace"></button>' : ''}<button class="chip" id="copyLL">Copy coordinates</button>${(() => { const a = bestOverlay(covering); return a ? `<button class="chip" id="onOld" title="Jump to this spot on the old sheet ${esc(a.no)}, laid over the modern map">🗺 On old sheet ${esc(a.no)}</button>` : ''; })()}</div>
      <div id="loc" aria-label="Locator map"></div>
      ${p ? `<h2>Wikipedia</h2><div class="card" id="wiki"><div class="empty">Loading…</div></div>` : ''}
      ${p && window.RIM_RESOURCES ? (() => {
        const RES = window.RIM_RESOURCES;
        const cc = RES.placeMediaLinks(p.name);
        const pseUrl = RES.HISTORY_SEARCH_ENABLED ? RES.buildHistorySearchUrl(p.name) : null;
        return `<h2>Creative Commons media</h2><div class="card"><p class="hint" style="margin:0 0 8px">Direct links for <b>${esc(p.name)}</b> (opens in your external browser):</p><div class="ext-links">${cc.map(m => `<a class="chip" href="${esc(safeUrl(m.url))}"${ST.native ? '' : ' target="_blank" rel="noopener"'} title="${esc(m.desc)}">${esc(m.label)} <small>(${esc(m.licence)})</small> ↗</a>`).join('')}${RES.HISTORY_SEARCH_ENABLED ? (pseUrl ? `<a class="chip pri" href="${esc(safeUrl(pseUrl))}"${ST.native ? '' : ' target="_blank" rel="noopener"'} title="Search exact place across 42 historical &amp; railway sites">🔎 Google History Search ↗</a>` : `<a class="chip" href="#/about" title="Configure your Google Programmable Search Engine ID in About">🔎 Configure History Search</a>`) : ''}</div></div>`;
      })() : ''}
      ${p ? siteSearchHtml(p.name, true, { district: p.district, state: p.state }) : ''}
      <h2>Old sheets covering this place (${covering.length})</h2><div id="cover">${coveringHtml(covering)}</div>
      ${near.length ? `<h2>Nearby</h2>${near.map(n => placeRow(n.p, n.d < 1 ? '<1 km' : Math.round(n.d) + ' km')).join('')}` : ''}`);
    if (p && document.body.classList.contains('wide')) {   // wide window: Wikipedia gets its own pane on the right
      const wp = $('#wikiPane'), w = $('#wiki'); wp.innerHTML = '<h2>Wikipedia</h2>'; wp.appendChild(w); $('#screen').querySelectorAll('h2').forEach(h => { if (h.textContent === 'Wikipedia') h.remove(); }); document.body.dataset.wiki = '1';
    }
    // locator map: plain modern base map, no overlays
    const m = L.map('loc', {zoomControl: true, attributionControl: true, dragging: !L.Browser.mobile, scrollWheelZoom: false, tap: false}).setView([lat, lon], p && p.kind === 'town' ? 11 : 13);
    m.attributionControl.setPrefix('');
    // 1.3.2: the locator uses the same OpenStreetMap street map (OpenFreeMap) as the overlay, not tile.openstreetmap.org
    if (window.RIM_BASEMAP) window.RIM_BASEMAP.streetLayer().then(l => { if (m._loaded !== false && document.body.contains(m.getContainer())) l.addTo(m); }).catch(() => {});
    L.marker([lat, lon], {icon: L.divIcon({className: '', html: '<div class="tapPin"></div>'}), interactive: false}).addTo(m);
    const el = scr(); cleanup = () => { m.remove(); el.onclick = null; };
    const onOld = $('#onOld'); if (onOld) { const a = bestOverlay(covering); onOld.onclick = () => go(`#/overlay/${enc(a.id)}?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`); }
    $('#copyLL').onclick = () => { const t = lat.toFixed(6) + ', ' + lon.toFixed(6); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Copied ' + t), () => toast(t)); };
    if (!p) return;
    const wk = {title: null, res: null};
    const sp = $('#savePlace');
    const paintSave = () => { const on = ST.isPlaceSaved(key); sp.textContent = on ? '✓ Saved · tap to remove' : '☆ Save place'; sp.classList.toggle('ok', on); };
    paintSave();
    sp.onclick = async () => {
      if (ST.isPlaceSaved(key)) {
        const mine = thumbsOf(p); ST.unsavePlace(key); ST.wikiCache.unpin(['en', 'bn', 'hi'].map(l => WIKI.key(p, l)));
        const keep = new Set(); ST.savedPlaces().forEach(q => thumbsOf(q).forEach(u => keep.add(u)));
        ST.dropThumbs(mine.filter(u => !keep.has(u)));   // free the offline picture unless another saved place uses the same one
        paintSave(); return toast('Removed from Saved');
      }
      ST.savePlace({key, name: p.name, lat: p.lat, lon: p.lon, kind: p.kind, state: p.state, district: p.district}); paintSave();
      if (!state.online) return toast('Saved. Wikipedia text is only kept if the place is saved while online.');
      const en = await WIKI.load(p, 'en'); const keys = [WIKI.key(p, 'en')];
      if (state.lang !== 'en') { await WIKI.load(p, state.lang); keys.push(WIKI.key(p, state.lang)); }
      ST.wikiCache.pin(keys); const s = en.summary || en.english; if (s && s.thumb) await ST.saveThumb(s.thumb);
      toast('Saved, with its Wikipedia summary, for offline use');
    };
    const wikiHtml = (r) => {
      const L = WIKI.LANGS, langs = `<div class="langs">${Object.keys(L).map(k => `<button class="chip${k === state.lang ? ' on' : ''}" data-lang="${k}">${k === 'en' ? 'EN' : k === 'bn' ? 'বাং' : 'हिं'}</button>`).join('')}</div>`;
      const box = s => `<div class="wikibox">${s.thumb && safeImg(ST.thumb(s.thumb) || s.thumb) ? `<img src="${esc(safeImg(ST.thumb(s.thumb) || s.thumb))}" alt="">` : ''}<div class="t"><h3>${esc(s.title)}</h3>${s.description ? `<div class="d">${esc(s.description)}</div>` : ''}<p>${esc(s.extract)}</p><a class="chip" href="${esc(safeUrl(s.url))}"${ST.native ? '' : ' target="_blank" rel="noopener"'}>Open on Wikipedia ↗</a>${s.thumb ? '<div class="hint">Picture: Wikimedia Commons, via the article (author and licence are listed there).</div>' : ''}</div></div>`;
      let h = langs;
      if (r.status === 'ok') h += box(r.summary) + `<p class="hint">Text from Wikipedia (${esc(r.summary.lang)}), CC BY-SA 4.0${r.fromCache ? ' · cached copy' : ''}${r.via === 'curated' ? '' : ' · matched by ' + (r.via === 'near' ? 'coordinates' : 'name search')}</p>`;
      else if (r.status === 'lang-missing') h += `<p class="hint">No ${esc(L[r.lang])} article for this place. English:</p>` + box(r.english) + '<p class="hint">Text from Wikipedia, CC BY-SA 4.0</p>';
      else if (r.status === 'none') h += `<div class="empty">No matching Wikipedia article found for “${esc(p.name)}”.<br>${ext('https://' + (LANGS[state.lang] ? state.lang : 'en') + '.wikipedia.org/w/index.php?search=' + enc(WIKI.cleanName(p.name) + (p.state ? ' ' + p.state : '')), 'Search Wikipedia')}</div>`;
      else if (r.status === 'offline') h += '<div class="empty">Offline, and no saved Wikipedia text for this place.<br><span class="hint">Save the place while online to keep its summary.</span></div>';
      else h += `<div class="empty">Could not reach Wikipedia (${esc(r.error || 'error')}).<br><button class="chip" data-retry="1">Retry</button></div>`;
      if (r.related && r.related.length) h += `<div class="hint" style="margin-top:8px">Related: ${[p.wiki[0]].concat(r.related).map(t => `<a class="yr${t === (wk.title || p.wiki[0]) ? ' on' : ''}" data-title="${esc(t)}">${esc(t)}</a>`).join('')}</div>`;
      return h;
    };
    let wseq = 0;   // only the newest request may paint (a slow English answer must not overwrite a later Bengali one)
    const loadWiki = async () => {
      const box = $('#wiki'); if (!box) return; const my = ++wseq; box.innerHTML = '<div class="empty">Loading…</div>';
      const r = await WIKI.load(p, state.lang, wk.title); if (my !== wseq || !$('#wiki')) return; wk.res = r; box.innerHTML = wikiHtml(r); box.dataset.status = r.status;
    };
    scr().onclick = e => {
      const l = e.target.closest('[data-lang]'); if (l) { state.lang = l.dataset.lang; ST.set('rim.lang', state.lang); loadWiki(); return; }
      if (e.target.closest('[data-retry]')) return loadWiki();
      const t = e.target.closest('[data-title]'); if (t) { wk.title = t.dataset.title === p.wiki[0] ? null : t.dataset.title; loadWiki(); }
    };
    loadWiki();
  }

  /* ---------------- search (places shown directly in the #/search body + confirmation card) ---------------- */
  // No floating dropdown: typing lists the matching places in the page body. Nothing is downloaded or
  // OCR-scanned until the user taps a place and confirms it on the Area Confirmation Card.
  let qSuggestTimer = null, qLastSuggestions = [], qSelectedCandidate = null, qLiveFor = null, qLivePending = false;
  let qLiveStatus = { q: '', pills: [] };
  function getLookupFn() {
    if (window.RIM_DESKTOP && typeof window.RIM_DESKTOP.lookup === 'function') {
      return (s, term) => window.RIM_DESKTOP.lookup(s, term);
    }
    const cap = window.Capacitor && window.Capacitor.Plugins;
    if (cap && cap.Lookup && typeof cap.Lookup.fetch === 'function') {
      // Native Android lookup (LookupPlugin): allowlisted HTTPS, off the WebView, so the page CSP is unchanged.
      return (s, term) => cap.Lookup.fetch({ source: String(s), query: String(term) }).then(r => {
        if (r && r.ok === false) throw new Error(r.error || 'lookup failed');
        return r && typeof r.body === 'string' ? r.body : '';
      });
    }
    return null;
  }
  // Keyless public web place lookup works whenever the device is online.
  
  function webLookupAllowed() { return !!state.online && typeof getLookupFn() === 'function'; }
  function setLiveStatus(q, pills) {
    qLiveStatus = { q: q.trim(), pills: pills || [] };
  }
  function statusPillsHtml(q) {
    if (!qLiveStatus || qLiveStatus.q !== q.trim() || !qLiveStatus.pills.length) return '';
    return '<div class="btns" style="margin:4px 0 8px;gap:6px">' + qLiveStatus.pills.map(p => `<span class="badge"${p.title ? ` title="${esc(p.title)}"` : ''}>${esc(p.text)}</span>`).join('') + '</div>';
  }
  async function fetchLiveSuggestions(q) {
    qLivePending = true;
    try { await fetchLiveSuggestionsInner(q); }
    finally {
      qLivePending = false;
      if (document.body.dataset.route === 'search' && state.q.trim() === q.trim()) runSearch();
    }
  }
  async function fetchLiveSuggestionsInner(q) {
    const SM = window.RIM_SMART;
    if (!SM || !D) return;
    const web = webLookupAllowed();
    const pills = [];
    if (web) pills.push({ text: 'Web lookup: checking…' });
    else pills.push({ text: state.online ? 'Offline / catalog search' : 'Offline' });
    setLiveStatus(q, pills);
    if (document.body.dataset.route === 'search' && state.q.trim() === q.trim()) runSearch();
    let res = { suggestions: [] };
    try {
      res = await SM.searchSuggestions(q, D, { webEnabled: web, lookup: getLookupFn() });
      const used = (res.sourcesUsed || []).filter(x => ['nominatim', 'wikipedia', 'wikidata', 'duckduckgo'].includes(x));
      pills.length = 0;
      if (web) pills.push({ text: used.length ? 'Web: ' + used.join(', ') : 'Web: checked' });
      else pills.push({ text: state.online ? 'Catalog search' : 'Offline' });
    } catch (_) {
      res = { suggestions: [] };
    }
    if (state.q.trim() !== q.trim()) return;
    setLiveStatus(q, pills);
    qLastSuggestions = res.suggestions || [];
    qLiveFor = q.trim();
  }
  async function placesForBody(q) {
    if (qLiveFor === q) return qLastSuggestions;
    const SM = window.RIM_SMART;
    if (!SM) return [];
    try { return (await SM.searchSuggestions(q, D, {})).suggestions || []; } catch (_) { return []; }
  }
  const SRC_LABEL = { gazetteer: 'Catalogue', nominatim: 'OpenStreetMap', wikipedia: 'Wikipedia', wikidata: 'Wikidata' };
  function placeCandRow(c, idx) {
    const sub = [c.subtitle, c.description && c.description !== c.subtitle ? c.description : ''].filter(Boolean).join(' · ');
    const src = [c.source].concat(c.alsoFrom || []).map(s => SRC_LABEL[s] || s).filter((s, i, a) => a.indexOf(s) === i).join(' + ');
    return `<div class="row place-cand${qSelectedCandidate && qSelectedCandidate.id === c.id ? ' on' : ''}" data-place-idx="${idx}" tabindex="0" role="button" aria-label="${esc('Confirm area: ' + c.name)}"><div class="tx"><b>${esc(c.name)}</b> <span class="badge">${esc(src)}</span>${sub ? `<small class="wrap">${esc(sub)}</small>` : ''}<small>${esc(GEO.fmtLL(c.lat, c.lon))} · ${c.sheetCount} covering sheet${c.sheetCount === 1 ? '' : 's'}</small></div><span class="go">›</span></div>`;
  }
  function renderConfirmationCard(cand) {
    const box = $('#sConfirm');
    const SM = window.RIM_SMART;
    if (!box || !SM || !cand) return;
    const sum = SM.buildConfirmationSummary(cand, D, GR);
    if (!sum) { box.innerHTML = ''; return; }
    const pSheet = sum.primarySheet;
    box.innerHTML = `<div class="card big confirm-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <b>Confirm area: ${esc(sum.name)}</b>
        <span class="badge">${esc(sum.source)}</span>
      </div>
      <div class="hint">${esc(GEO.fmtLL(sum.lat, sum.lon))} · ${sum.totalSheets} covering sheet${sum.totalSheets === 1 ? '' : 's'}${pSheet ? ' · primary tile: ' + esc(pSheet.no + ' (' + pSheet.name + ')') : ''}</div>
      ${sum.description ? `<p class="hint" style="margin:6px 0">${esc(sum.description)}</p>` : ''}
      <div class="btns" style="margin-top:8px">
        ${pSheet && pSheet.editions && pSheet.editions[0] ? `<a class="chip pri" href="${esc(pSheet.editions[0].links.overlay || pSheet.editions[0].links.sheet)}">✓ Yes — Open ${esc(pSheet.no)}</a>` : ''}
        <a class="chip" href="${esc(sum.atHref || ('#/at/' + sum.lat.toFixed(6) + ',' + sum.lon.toFixed(6)))}">All ${sum.totalSheets} sheets here</a>
      </div>
      ${(() => { const h = siteSearchHtml(sum.name, false, { district: cand.district || '', state: cand.state || '' }); return h ? `<div class="site-search-confirm" style="margin-top:8px">${h}</div>` : ''; })()}
    </div>`;
  }
  function vSearch() {
    page(`<h1>Search</h1><p class="sub">Towns, railway stations, sheet numbers (<i>78 B/6</i>, <i>NG 45-7</i>), coordinates (<i>26.71, 88.43</i>), or map abbreviations &amp; old names.</p><div id="sConfirm"></div><div id="sres"></div>`);
    runSearch();
    if (qSelectedCandidate) renderConfirmationCard(qSelectedCandidate);
  }
  let qBodyPlaces = [], qRunSeq = 0;
  async function runSearch() {
    const box = $('#sres'); if (!box || !D) return; const q = state.q.trim();
    const my = ++qRunSeq;
    if (!q) {
      qSelectedCandidate = null; qBodyPlaces = [];
      const cf = $('#sConfirm'); if (cf) cf.innerHTML = '';
      box.innerHTML = ['Siliguri Road', 'Kishanganj City', 'Sevoke', '78 B/6', 'NG 45-7', '26.71, 88.43', 'Lumding', 'Badarpur', 'R.S.', 'Gauhati'].map(x => `<a class="yr" data-q="${esc(x)}">${esc(x)}</a>`).join('');
      return;
    }
    const r = D.search(q);
    const places = await placesForBody(q);
    if (my !== qRunSeq || !$('#sres') || state.q.trim() !== q) return;
    qBodyPlaces = places;
    let h = statusPillsHtml(q);
    if (r.coords) h += `<h2>Coordinates</h2>` + row({href: `#/at/${r.coords[0].toFixed(5)},${r.coords[1].toFixed(5)}`, title: 'Sheets covering ' + GEO.fmtLL(r.coords[0], r.coords[1]), ic: '◎'});
    if (places.length) {
      h += `<h2>Places</h2><p class="hint" style="margin:0 0 6px">Tap a place to confirm its area. No map tiles are downloaded until you confirm.${qLivePending ? ' Looking up more places…' : ''}</p>`
        + places.map((c, i) => placeCandRow(c, i)).join('');
    }
    if (r.sheets.length) h += `<h2>Map sheets</h2>` + r.sheets.map(e => row({href: `#/sheetno/${e.s.src}/${enc(e.s.no)}`, title: e.s.no + ' · ' + e.s.name, sub: D.seriesLabel(e.s.src) + ' · ' + e.n + ' edition' + (e.n > 1 ? 's' : ''), ic: 'map'})).join('');

    // Matching Reference Index entries (abbreviations, old/current names, symbols)
    const idxHits = window.RIM_INDEX ? window.RIM_INDEX.search(q, 'all').slice(0, 6) : [];
    if (idxHits.length) {
      h += `<h2>Map reference index</h2>` + idxHits.map(hit => {
        if (hit.kind === 'abbr') return row({href: '#/index', title: hit.item.code + ' — ' + hit.item.meaning, sub: hit.item.group + ' · ' + hit.item.note, ic: '§'});
        if (hit.kind === 'names') return row({href: '#/index', title: hit.item.oldName + ' → ' + hit.item.currentName, sub: hit.item.region + ' · ' + hit.item.note, ic: '§'});
        return row({href: '#/index', title: hit.item.name, sub: hit.item.group + ' · ' + hit.item.desc, ic: '§'});
      }).join('');
    }

    const empty = `<div class="empty">Nothing found in the built-in catalogue for “${esc(q)}”. Try another spelling, a sheet number or coordinates${qLivePending ? ', or wait for the web lookup to finish' : ''}.</div>`;
    let bodyHtml = (h || '') + (places.length || r.sheets.length || r.coords || idxHits.length ? '' : empty);

    // Single Google Search button below built-in results -> Google Programmable Search Engine across the 42 history sites (no Instagram/Facebook)
    if (window.RIM_RESOURCES && window.RIM_RESOURCES.HISTORY_SEARCH_ENABLED) {
      const RES = window.RIM_RESOURCES;
      const pseUrl = RES.buildHistorySearchUrl(q);
      bodyHtml += `<div class="card pse-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <b>Google Search (History sites)</b>
            <div class="hint">Searches exact “${esc(q)}” across ${RES.HISTORY_SEARCH_SITES.length} curated railway, archive, map &amp; history sites (excludes Instagram &amp; Facebook) in your external browser.</div>
          </div>
          ${pseUrl
            ? `<a class="chip pri" id="btnGoogleHistorySearch" href="${esc(safeUrl(pseUrl))}"${ST.native ? '' : ' target="_blank" rel="noopener"'}>🔎 Google Search ↗</a>`
            : `<a class="chip" id="btnGoogleHistorySearch" href="#/about">⚙ Set Google Search ID</a>`}
        </div>
        ${!pseUrl ? `<p class="hint" style="margin:6px 0 0">Google Programmable Search Engine ID (<code>cx</code>) is not configured yet. Create the engine with the 42 curated sites and paste its ID in <b>About → History Search</b>.</p>` : ''}
      </div>`;
    }
    box.innerHTML = bodyHtml;
  }
  function selectPlace(idx) {
    const cand = qBodyPlaces[idx];
    if (!cand) return;
    qSelectedCandidate = cand;
    if (Number.isFinite(cand.lat) && Number.isFinite(cand.lon)) state.lastSearchLoc = { lat: cand.lat, lon: cand.lon, name: cand.name || '' };
    if (document.body.dataset.route !== 'search') { go('#/search'); return; }
    renderConfirmationCard(cand);
    runSearch();
    const cf = $('#sConfirm');
    if (cf && cf.scrollIntoView) cf.scrollIntoView({behavior: 'smooth', block: 'start'});
  }
  function runExample(q) {
    state.q = q; $('#q').value = q; qSelectedCandidate = null;
    const cf = $('#sConfirm'); if (cf) cf.innerHTML = '';
    if (document.body.dataset.route !== 'search') location.hash = '#/search'; else runSearch();
    fetchLiveSuggestions(q);
  }
  $('#q').addEventListener('input', e => {
    state.q = e.target.value;
    qSelectedCandidate = null;
    const cf = $('#sConfirm'); if (cf) cf.innerHTML = '';
    if (document.body.dataset.route !== 'search') { location.hash = '#/search'; } else runSearch();
    clearTimeout(qSuggestTimer);
    qSuggestTimer = setTimeout(() => fetchLiveSuggestions(state.q), 280);
  });
  $('#q').addEventListener('focus', () => { if (document.body.dataset.route !== 'search' && $('#q').value) location.hash = '#/search'; });
  $('#searchForm').addEventListener('submit', e => {
    e.preventDefault(); $('#q').blur();
    if (document.body.dataset.route !== 'search') location.hash = '#/search'; else runSearch();
    clearTimeout(qSuggestTimer);
    fetchLiveSuggestions(state.q);
  });
  document.addEventListener('click', e => {
    const pc = e.target.closest('[data-place-idx]');
    if (pc) { selectPlace(Number(pc.dataset.placeIdx)); return; }
    const a = e.target.closest('[data-q]'); if (a) runExample(a.dataset.q);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const pc = e.target.closest && e.target.closest('[data-place-idx]');
    if (pc) { e.preventDefault(); selectPlace(Number(pc.dataset.placeIdx)); }
  });

  /* ---------------- near me (GPS) ---------------- */
  // Approximate location only: "near me" just finds which sheets and places cover a point (the smallest sheet is ~28 km wide).
  // The fix is never stored; it is rounded to 0.01 degrees (~1 km) before it goes into the page address.
  async function locate() {
    const Geo = ST.plugin('Geolocation');
    try {
      let pos;
      // getCurrentPosition asks for the permission itself (coarse alias on Android 12+), so no separate permission call is needed.
      if (Geo) pos = await Geo.getCurrentPosition({enableHighAccuracy: false, timeout: 20000, maximumAge: 300000});
      else pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, {enableHighAccuracy: false, timeout: 20000, maximumAge: 300000}));
      go(`#/at/${pos.coords.latitude.toFixed(2)},${pos.coords.longitude.toFixed(2)}`);
    } catch (e) {
      const t = ST.errText(e && e.message ? e : (e && e.code ? {message: 'position unavailable'} : e));
      if (ST.desktop) {   // most desktop builds have no location service: fall back to typing a place
        toast((/denied|permission/i.test(t) ? 'Location permission denied.' : 'Your location is not available on this computer.') + ' Type a place, station or coordinates (e.g. 26.71, 88.43) in the search box instead.', 7000);
        $('#q').focus(); return;
      }
      toast('GPS: ' + (/denied|permission/i.test(t) ? 'Location permission denied. Enable it in Settings → Apps → Retro India Maps → Permissions.' : t), 6000);
    }
  }
  $('#btnNear').onclick = locate;

  /* ---------------- OCR Pack Settings / Model Manager (in About) ---------------- */
  // Model Manager state: last modelList() result per pack, plus the module-level active-download map in smartsearch.js.
  const mmState = { list: Object.create(null), listed: false };
  let mmUnsub = null;
  const mmApi = () => { const SM = window.RIM_SMART; return SM ? SM.nativeApi() : null; };
  const mmActive = () => { const api = mmApi(); return api && api.activeDownloads ? api.activeDownloads() : {}; };
  const mmErrors = () => { const api = mmApi(); return api && api.modelErrors ? api.modelErrors() : {}; };
  const mmNotices = () => { const api = mmApi(); return api && api.modelNotices ? api.modelNotices() : {}; };
  const dlBytes = b => window.RIM_SMART.formatDlBytes(b);

  function mmStatusOf(p) {
    const s = mmState.list[p.id];
    if (s) return s;
    return { id: p.id, installed: false, bytes: 0, partialBytes: 0, downloading: false, sha256: '', verified: false, unknown: true };
  }

  /** Badge + primary action for a pack row, from modelList() state. */
  function mmBadge(p, s) {
    const SM = window.RIM_SMART;
    if (!mmApi()) return { cls: 'none', text: 'Available in the Android ARM64 and Desktop apps', action: 'download' };
    if (!mmState.listed) return { cls: 'none', text: 'Checking…', action: 'download' };
    if (s.installed && s.verified) return { cls: 'ok', text: '✓ Installed & Verified · ' + dlBytes(s.bytes || s.bytesOnDisk) + (s.sha256 ? ' · sha256: ' + SM.shortSha(s.sha256) : ''), action: 'installed' };
    if (s.installed) return { cls: 'warn', text: '⚠ Installed (unverified) · ' + dlBytes(s.bytes || s.bytesOnDisk), action: 'installed' };
    if (s.partialBytes > 0) return { cls: 'paused', text: '⏸ Paused / Partial (' + dlBytes(s.partialBytes) + ' saved)', action: 'resume' };
    return { cls: 'none', text: 'Not installed', action: 'download' };
  }

  function modelRowHtml(p) {
    return `<div class="model-row" data-pack-id="${esc(p.id)}">
      <div class="model-head"><b>${esc(p.label)}</b> <span class="badge">${esc(p.licence)}</span><div class="hint">${esc(p.warning)}</div></div>
      <div class="model-status"><span class="mm-badge none" data-mm="badge">Checking…</span></div>
      <div class="dl-panel hidden" data-mm="panel">
        <div class="dl-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="dl-fill" data-mm="fill" style="width:0%"></div></div>
        <div class="dl-line"><span data-mm="line" role="status" aria-live="polite"></span>
          <button type="button" class="chip dl-cancel" data-model-cancel="${esc(p.id)}">✕ Cancel</button></div>
      </div>
      <div class="dl-error hidden" data-mm="error" role="alert"></div>
      <div class="dl-notice hidden" data-mm="notice" role="status"></div>
      <div class="btns model-actions" data-mm="actions" style="margin:6px 0 0">
        <button type="button" class="chip pri" data-model-dl="${esc(p.id)}">⬇ Download (${dlBytes(p.approxBytes)})</button>
        <button type="button" class="chip" data-model-verify="${esc(p.id)}">✓ Verify SHA-256</button>
        <button type="button" class="chip" data-model-del="${esc(p.id)}">🗑 Remove</button>
      </div>
    </div>`;
  }

  /** Update one pack row in place (no full re-render, so live progress is smooth). */
  function paintModelRow(row, p) {
    const SM = window.RIM_SMART;
    const s = mmStatusOf(p);
    let active = mmActive()[p.id] || null;
    // Native reports a download in flight that this page did not start (e.g. after a WebView reload).
    if (!active && s.downloading) active = { id: p.id, kind: 'download', phase: 'downloading', bytes: s.partialBytes || 0, total: p.approxBytes, fileIndex: 1, fileCount: 1, speedBps: 0, etaSec: null };
    const err = mmErrors()[p.id];
    const notice = mmNotices()[p.id];
    const q = k => row.querySelector(`[data-mm="${k}"]`);
    const badge = mmBadge(p, s);
    const bEl = q('badge');
    bEl.className = 'mm-badge ' + (active ? 'busy' : badge.cls);
    bEl.textContent = active ? (active.kind === 'verify' ? 'Verifying…' : (active.phase === 'connecting' ? 'Starting download…' : 'Downloading…')) : badge.text;

    const panel = q('panel');
    panel.classList.toggle('hidden', !active);
    if (active) {
      const fill = q('fill'), track = fill.parentElement;
      const ind = SM.isIndeterminate(active);
      fill.classList.toggle('indeterminate', ind);
      fill.style.width = ind ? '100%' : SM.progressPercent(active).toFixed(1) + '%';
      if (ind) track.removeAttribute('aria-valuenow'); else track.setAttribute('aria-valuenow', String(Math.round(SM.progressPercent(active))));
      q('line').textContent = SM.formatProgressLine(active);
      const cb = row.querySelector('[data-model-cancel]');
      cb.classList.toggle('hidden', active.kind === 'verify');
      cb.disabled = !!active.cancelRequested;
    }

    const eEl = q('error');
    eEl.classList.toggle('hidden', !err || !!active);
    if (err && !active) eEl.innerHTML = `<b>Download failed:</b> ${esc(err)} <button type="button" class="chip" data-model-retry="${esc(p.id)}">↻ Retry</button>`;
    const nEl = q('notice');
    nEl.classList.toggle('hidden', !notice || !!active);
    if (notice && !active) { nEl.className = 'dl-notice ' + (notice.ok ? 'ok' : 'bad'); nEl.textContent = (notice.ok ? '✓ ' : '✗ ') + notice.text; }

    const dl = row.querySelector('[data-model-dl]');
    const vf = row.querySelector('[data-model-verify]');
    const rm = row.querySelector('[data-model-del]');
    const busy = !!active;
    const native = !!mmApi();
    dl.classList.toggle('hidden', badge.action === 'installed' || !!err);
    dl.disabled = busy || !native;
    dl.textContent = badge.action === 'resume' ? '▶ Resume Download' : '⬇ Download (' + dlBytes(p.approxBytes) + ')';
    vf.classList.toggle('hidden', !s.installed);
    vf.disabled = busy;
    rm.classList.toggle('hidden', !(s.installed || s.partialBytes > 0));
    rm.disabled = busy && active.kind === 'verify';
  }

  function paintModelRows() {
    const SM = window.RIM_SMART;
    if (!SM) return;
    document.querySelectorAll('#mmList .model-row').forEach(row => {
      const p = SM.MODEL_MANIFEST.find(x => x.id === row.dataset.packId);
      if (p) paintModelRow(row, p);
    });
  }

  /** Ask the native side for real pack state and repaint. */
  async function refreshModelList() {
    const api = mmApi();
    if (!api) { paintModelRows(); return; }
    try {
      const inv = await api.modelList();
      const map = Object.create(null);
      for (const s of (inv && inv.packs) || []) {
        const id = s.id || (s.pack && s.pack.id);
        if (!id) continue;
        map[id] = Object.assign({}, s, {
          partialBytes: Number(s.partialBytes != null ? s.partialBytes : s.partial_bytes) || 0,
          bytes: Number(s.bytes != null ? s.bytes : s.bytesOnDisk) || 0,
        });
      }
      mmState.list = map; mmState.listed = true;
    } catch (e) { /* keep previous state */ }
    paintModelRows();
  }

  /* ---------------- Reference Index (#/index) ---------------- */
  let idxCat = 'all', idxQuery = '';
  function vIndex() {
    const IDX = window.RIM_INDEX;
    if (!IDX) return page('<div class="empty">Reference index unavailable.</div>');
    page(`<h1>Map Reference Index</h1>
      <p class="sub">Authentic Survey of India &amp; US Army Map Service abbreviations (${IDX.ABBREVIATIONS.length}), old &amp; current place names (${IDX.PLACE_NAMES.length}), and conventional map symbols (${IDX.SYMBOLS.length}).</p>
      <div class="idx-bar">
        <input id="idxQ" type="search" value="${esc(idxQuery)}" placeholder="Filter abbreviations (R.S., D.B., T.E.), old names (Gauhati, Cawnpore), symbols…" aria-label="Filter reference index">
        <button type="button" class="chip${idxCat === 'all' ? ' on' : ''}" data-icat="all">All</button>
        <button type="button" class="chip${idxCat === 'abbr' ? ' on' : ''}" data-icat="abbr">Abbreviations</button>
        <button type="button" class="chip${idxCat === 'names' ? ' on' : ''}" data-icat="names">Old &amp; current names</button>
        <button type="button" class="chip${idxCat === 'symbols' ? ' on' : ''}" data-icat="symbols">Map symbols</button>
      </div>
      <div id="idxList"></div>`);

    const renderList = () => {
      const box = $('#idxList'); if (!box) return;
      const hits = IDX.search(idxQuery, idxCat);
      if (!hits.length) { box.innerHTML = '<div class="empty">No matching index entries.</div>'; return; }
      const renderSection = (title, items, fn) => items.length ? `<h2>${title} (${items.length})</h2><div class="idx-grid">${items.map(fn).join('')}</div>` : '';
      const abbrs = hits.filter(h => h.kind === 'abbr').map(h => h.item);
      const names = hits.filter(h => h.kind === 'names').map(h => h.item);
      const syms = hits.filter(h => h.kind === 'symbols').map(h => h.item);
      box.innerHTML =
        renderSection('Map Abbreviations', abbrs, a => `<div class="idx-card"><div class="idx-head"><span class="idx-code">${esc(a.code)}</span><span class="badge">${esc(a.group)}</span></div><b>${esc(a.meaning)}</b>${a.aliases && a.aliases.length ? `<small>Also: ${esc(a.aliases.join(', '))}</small>` : ''}<small>${esc(a.note)}</small></div>`) +
        renderSection('Old & Current Place Names', names, n => `<div class="idx-card"><div class="idx-head"><b>${esc(n.oldName)} → ${esc(n.currentName)}</b><span class="badge">${esc(n.region)}</span></div>${n.aliases && n.aliases.length ? `<small>Also: ${esc(n.aliases.join(', '))}</small>` : ''}<small>${esc(n.note)}</small><div class="btns" style="margin-top:4px"><button type="button" class="mini" data-idx-search="${esc(n.currentName.split(' (')[0])}">Search maps</button></div></div>`) +
        renderSection('Map Symbols (SOI & AMS)', syms, s => `<div class="idx-card"><div class="idx-sym">${s.svg}<div><b>${esc(s.name)}</b><br><span class="badge">${esc(s.group)}</span></div></div><small>${esc(s.desc)}</small></div>`);
    };

    renderList();
    const inp = $('#idxQ');
    if (inp) inp.oninput = () => { idxQuery = inp.value; renderList(); };
    const el = scr();
    el.onclick = e => {
      const c = e.target.closest('[data-icat]');
      if (c) {
        idxCat = c.dataset.icat;
        el.querySelectorAll('[data-icat]').forEach(b => b.classList.toggle('on', b.dataset.icat === idxCat));
        renderList();
        return;
      }
      const s = e.target.closest('[data-idx-search]');
      if (s) { state.q = s.dataset.idxSearch; $('#q').value = state.q; go('#/search'); }
    };
    cleanup = () => { el.onclick = null; };
  }

  function smartSettingsHtml() {
    const SM = window.RIM_SMART;
    const RES = window.RIM_RESOURCES;
    if (!SM) return '';
    const packs = SM.MODEL_MANIFEST.filter(p => p.kind === 'ocr' || p.id === 'sidecar-ocr');
    const totalBytes = Object.values(mmState.list).reduce((a, s) => a + (Number(s && (s.bytes || s.bytesOnDisk)) || 0), 0);
    const totalStr = totalBytes ? ' · ' + fmtBytes(totalBytes) + ' on disk' : '';
    const curCx = RES ? RES.getPseCx() : '';
    const pseHtml = (RES && RES.HISTORY_SEARCH_ENABLED) ? `<h2>History Search (Google Programmable Search Engine)</h2>
      <div class="card">
        <p class="hint" style="margin:0 0 8px">Searches exact place names across ${RES ? RES.HISTORY_SEARCH_SITES.length : 42} curated railway, archive, historical map, and Creative Commons sites (excluding Instagram &amp; Facebook) in your external browser.</p>
        <div class="smart-cfg">
          <label for="pseCxInput"><b>Search Engine ID (<code>cx</code>):</b></label>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <input id="pseCxInput" type="text" value="${esc(curCx)}" placeholder="Paste your Google PSE cx ID (e.g. 0123456789abcdef0)" style="flex:1;min-width:180px">
            <button type="button" class="chip pri" id="btnSavePseCx">Save ID</button>
            <button type="button" class="chip" id="btnCopySites">Copy 42 sites</button>
          </div>
          <div id="pseCxStatus" class="hint">${curCx ? 'Configured — the Google Search button below Search results and on Place pages is active.' : 'Not configured yet — create a Google Programmable Search Engine with the 42 curated sites and paste its cx ID here.'}</div>
        </div>
      </div>` : '';
    return pseHtml + `
      <h2>Localized Text Recognition (Optional OCR Pack)</h2>
      <div class="card">
        <p class="hint" style="margin:0 0 6px">Used only when you confirm a cropped spot/area in <b>Inspect</b> or run <b>Auto-align</b>. Never scans whole sheets. Stored locally${esc(totalStr)}.</p>
        <div id="mmList">${packs.map(p => modelRowHtml(p)).join('')}</div>
      </div>`;
  }

  function wireSmartSettings(redraw) {
    const SM = window.RIM_SMART;
    const RES = window.RIM_RESOURCES;
    if (!SM) return;
    const api = mmApi();
    if (!mmState.listed && api) refreshModelList();
    if (mmUnsub) { try { mmUnsub(); } catch (_) {} mmUnsub = null; }
    mmUnsub = SM.subscribeModelProgress(() => paintModelRows());

    const saveCxBtn = $('#btnSavePseCx');
    if (saveCxBtn && RES) {
      saveCxBtn.onclick = () => {
        const inp = $('#pseCxInput');
        const raw = inp ? inp.value.trim() : '';
        if (!raw) {
          RES.setPseCx('');
          toast('Cleared Google Search Engine ID');
          if (typeof redraw === 'function') redraw();
          return;
        }
        const saved = RES.setPseCx(raw);
        if (!saved) { toast('Invalid cx ID format (expected letters, digits, : _ -)'); return; }
        toast('Saved Google Programmable Search Engine ID');
        if (typeof redraw === 'function') redraw();
      };
    }
    const copySitesBtn = $('#btnCopySites');
    if (copySitesBtn && RES) {
      copySitesBtn.onclick = () => {
        const txt = RES.HISTORY_SEARCH_SITES.join('\n');
        (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject())
          .then(() => toast('Copied ' + RES.HISTORY_SEARCH_SITES.length + ' history domains'))
          .catch(() => toast(RES.HISTORY_SEARCH_SITES.length + ' sites ready'));
      };
    }

    const mmList = $('#mmList');
    const startDownload = async id => {
      if (!api) { toast('Pack downloads require the Desktop or Android ARM64 build.', 5000); return; }
      const p = SM.MODEL_MANIFEST.find(x => x.id === id);
      try {
        await api.modelDownload(id, (p && p.sha256) || '');
        toast('Installed & verified ' + id, 4000);
      } catch (e) {
        const msg = ST.errText(e);
        if (!/cancel/i.test(msg)) toast('Download failed: ' + msg, 6000);
      } finally {
        await refreshModelList();
      }
    };
    if (mmList) mmList.onclick = async e => {
      const btn = e.target.closest('button'); if (!btn) return;
      const ds = btn.dataset;
      if (ds.modelDl || ds.modelRetry) return startDownload(ds.modelDl || ds.modelRetry);
      if (ds.modelCancel) {
        const id = ds.modelCancel;
        if (!api) return;
        try { await api.modelCancel(id); toast('Paused ' + id + ' (partial file kept to resume)', 4000); }
        catch (err) { toast(ST.errText(err), 4000); }
        await refreshModelList();
        return;
      }
      if (ds.modelVerify) {
        const id = ds.modelVerify;
        if (!api) return;
        try { await api.modelVerify(id); } catch (err) { toast('Verify: ' + ST.errText(err), 5000); }
        await refreshModelList();
        return;
      }
      if (ds.modelDel) {
        const id = ds.modelDel;
        if (!api) { toast('Model storage is managed in Desktop and Android ARM64 builds.', 4000); return; }
        if (!confirm('Remove downloaded pack ' + id + ' from this device?')) return;
        try {
          if (mmActive()[id]) { try { await api.modelCancel(id); } catch (_) {} }
          await api.modelDelete(id); toast('Removed ' + id, 3000);
        } catch (err) { toast(ST.errText(err), 5000); }
        await refreshModelList();
      }
    };
  }

  /* ---------------- saved (offline sheets, places & finds) ---------------- */
  function vSaved() {
    const dl = ST.downloads(), ids = Object.keys(dl).filter(id => D.byId[id]).sort((a, b) => D.numCmp(D.byId[a].no, D.byId[b].no) || (D.byId[a].y || 0) - (D.byId[b].y || 0));
    const pl = ST.savedPlaces(), tot = ids.reduce((a, id) => a + (dl[id].bytes || 0), 0);
    const fn = ST.finds ? ST.finds.all() : [];
    page(`<h1>Saved</h1><p class="sub">${ids.length} sheet${ids.length === 1 ? '' : 's'} on this device (${fmtBytes(tot)}) · ${pl.length} place${pl.length === 1 ? '' : 's'} · ${fn.length} find${fn.length === 1 ? '' : 's'}. Saved items work without a network.</p>
      <h2>Sheets</h2>${ids.length ? ids.map(id => { const s = D.byId[id]; return `<div class="shr" data-href="#/view/${enc(id)}"><span class="y">${s.y || '—'}</span><div class="tx"><b>${esc(s.no)} · ${esc(s.name)}</b><small>${esc(D.seriesLabel(s.src))} · ${fmtBytes(dl[id].bytes || 0)}</small></div><button class="info" data-href="#/sheet/${enc(id)}" aria-label="Details">ⓘ</button><button class="info" data-del="${esc(id)}" aria-label="Delete">🗑</button></div>`; }).join('') : '<div class="empty">No sheets saved yet. Open a sheet and tap “Save offline”.</div>'}
      ${ids.length > 1 ? '<div class="btns"><button class="chip" id="delAll">Delete all saved sheets</button></div>' : ''}
      <h2>Places</h2>${pl.length ? pl.map(p => { const q = D.findPlace(p.name, p.lat, p.lon); return row({href: q ? '#/place/' + q.i : `#/at/${p.lat},${p.lon}`, title: p.name, sub: [p.district, p.state].filter(Boolean).join(' · ') + ' · with Wikipedia summary', ic: p.kind === 'town' ? '⌂' : '⇌'}); }).join('') : '<div class="empty">Save a place from its page to keep its Wikipedia summary offline.</div>'}
      <h2>Saved finds</h2>${fn.length ? fn.map(f => `<div class="shr" data-href="#/at/${f.lat},${f.lon}"><span class="y">📌</span><div class="tx"><b>${esc(f.name || 'Find')}</b><small>${esc(GEO.fmtLL(f.lat, f.lon))}${f.sheet ? ' · ' + esc(f.sheet) : ''}${f.note ? ' · ' + esc(f.note) : ''}</small></div><button class="info" data-del-find="${esc(f.id)}" aria-label="Delete find">🗑</button></div>`).join('') : '<div class="empty">No saved finds yet. Drop a pin in the overlay viewer to save a spot.</div>'}`);
    const pane = paneId, again = () => { const was = paneId, wc = cleanup; paneId = pane; try { vSaved(); } finally { paneId = was; if (pane !== was) { listCleanup = cleanup; cleanup = wc; } } };
    scr().onclick = async e => {
      const d = e.target.closest('[data-del]'); if (d) { e.stopPropagation(); const s = D.byId[d.dataset.del]; if (confirm(`Delete ${s.no} (${s.y}) from this device?`)) { await ST.remove(s.id); again(); } return; }
      const df = e.target.closest('[data-del-find]'); if (df) { e.stopPropagation(); if (confirm('Delete this saved find?')) { ST.finds.remove(df.dataset.delFind); again(); } return; }
      if (e.target.closest('#delAll') && confirm('Delete all saved sheets?')) { for (const id of ids) await ST.remove(id); again(); }
    };
    const el = scr(); cleanup = () => { el.onclick = null; };
  }

  /* ---------------- about & settings ---------------- */
  function themePickerHtml() {
    if (!window.RIM_THEME) return '';
    const cur = window.RIM_THEME.get();
    return `<h2>Appearance &amp; Theme</h2><div class="card"><p class="hint" style="margin:0 0 6px">Switches immediately and is saved on this device.</p><div class="theme-grid" role="radiogroup" aria-label="Theme">${window.RIM_THEME.THEMES.map(t => `<button type="button" class="theme-opt${t.id === cur ? ' on' : ''}" data-theme-pick="${esc(t.id)}" role="radio" aria-checked="${t.id === cur ? 'true' : 'false'}"><b>${esc(t.label)}</b><small>${esc(t.desc)}</small></button>`).join('')}</div></div>`;
  }
  function vAbout() {
    const galleries = window.RIM_RESOURCES ? window.RIM_RESOURCES.ABOUT_GALLERIES : [];
    page(`<h1>Retro India Maps</h1><p class="sub">Version ${VERSION} · ${n0(D.sheets.length)} catalogued sheets · catalogue built ${esc(D.cat.built)}</p>
      ${themePickerHtml()}${smartSettingsHtml()}<p>A directory of colonial-era and mid-century survey maps of India and South Asia: find a place or a railway station, see every old sheet that covers it, read what Wikipedia says about it, and open the scans in a zoomable viewer or save them for offline use. Built for railway history, such as the defunct stations and branch lines of the Darjeeling Himalayan Railway.</p>
      ${galleries.length ? `<h2>Historical map &amp; photo galleries</h2><div class="card"><p class="hint" style="margin:0 0 8px">General archives and collections (opens in your external browser). Place pages link directly to resources for that specific place.</p><table class="kv">${galleries.map(g => `<tr><td><small>${esc(g.licence)}</small></td><td><b>${ext(g.url, g.name)} ↗</b><br><small>${esc(g.desc)}</small></td></tr>`).join('')}</table></div>` : ''}
      <h2>Map collections</h2><div class="card"><table class="kv">${D.cat.sources.map(s => `<tr><td>${n0(s.count)}</td><td><b>${esc(s.title)}</b><br>${esc(s.holder)}<br>${ext(s.url)}<br><small>${esc(s.licence)} · ${esc(s.credit)}</small></td></tr>`).join('')}</table></div>
      <h2>Places &amp; Wikipedia</h2><p>Towns and railway stations: ${ext('https://www.geonames.org/', 'GeoNames')} (CC BY 4.0), plus a hand-made list of historic DHR sites with approximate positions. Summaries and pictures: ${ext('https://www.wikipedia.org/', 'Wikipedia')} contributors, CC BY-SA 4.0, fetched live and cached. Locator maps © ${ext('https://www.openstreetmap.org/copyright', 'OpenStreetMap')} contributors.</p>
      <h2>How sheets are found</h2><p>Each sheet's footprint comes from its number: Survey of India “India and Adjacent Countries” degree sheets (4°×4°, e.g. 72, 78), letters A–P (1°×1°), half-inch quarters (NE/NW/SE/SW) and one-inch sheets /1–/16 (15′×15′); AMS sheets are 1°×1.5° cells of the IMW grid (NG 45-7). A place is “covered” when its coordinates fall inside the footprint, so sheets can overlap the edge by a few kilometres.</p>
      <h2>On satellite (AMS sheets)</h2><p>An AMS sheet is placed from its number, with its collar trimmed at the printed neatline found in the scan, and converted from its polyconic projection on the Everest spheroid (Indian datum) to WGS84. Expect it to be within a few hundred metres; pin two or more spots to line it up exactly. Satellite imagery: EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 &amp; 2017), CC BY 4.0. Screenshots and videos that show it must carry that credit.</p>
      <h2>Copyright note</h2><p>The licence shown for each collection is the one given by whoever published the scan. Survey of India sheets from 1966 onward may still be under Government of India / Survey of India copyright whatever the scan's label says. The maps are here for personal and research use; reusing or republishing them is your own responsibility.</p>
      <h2>Privacy</h2><p>No accounts, no analytics, nothing collected by the developer. Your location is only used on the device to find sheets near you, as an approximate position that is not stored. To work, the app contacts OpenStreetMap (map tiles), EOX (satellite tiles, only in the “On satellite” view), Wikipedia and Wikimedia (summaries and pictures for the places you open), and Zenodo and UT Austin (only when you open or save a sheet). Those services see your IP address and what you asked for. Full details: ${ext('https://github.com/AeroGChronos/Retro-Maps/blob/main/PRIVACY.md', 'PRIVACY.md')}.</p>
      <h2>Software</h2><p>Open source, MIT, ${ext('https://github.com/AeroGChronos/Retro-Maps', 'source on GitHub')}. Uses ${ext('https://leafletjs.com', 'Leaflet')} (BSD-2), ${ST.desktop ? `${ext('https://tauri.app', 'Tauri')} (MIT/Apache-2.0, Rust) with the system web view (${ST.platform === 'Windows' ? 'Microsoft Edge WebView2' : ext('https://webkitgtk.org', 'WebKitGTK') + ' (LGPL-2.1)'}); its JPEG tile encoder is based in part on the work of the Independent JPEG Group` : `${ext('https://capacitorjs.com', 'Capacitor')} (MIT), AndroidX, Kotlin and Apache Cordova (Apache-2.0) and Google Play services Location`}. Licence details are in NOTICE.md in the repository.</p>`);
    wireSmartSettings(vAbout);
  }

  /* ---------------- boot ---------------- */
  window.addEventListener('online', () => { state.online = true; }); window.addEventListener('offline', () => { state.online = false; });
  const AppP = ST.plugin('App');
  if (ST.native && AppP) AppP.addListener('backButton', ev => { if ((ev && ev.canGoBack) || history.length > 1 && !ROOTS.has(document.body.dataset.route)) history.back(); else AppP.exitApp(); });
  if ('serviceWorker' in navigator && !ST.native && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  // Dropped OCR (after 1.3.2 beta): one-time cleanup of the text index database 'rim-ocr' that earlier builds kept, to reclaim its space.
  function dropOcrDb() {
    let has = false; try { has = typeof indexedDB !== 'undefined' && !!indexedDB; } catch (_) {}
    try {
      if (!localStorage.getItem('rim.ocrCleanup') && has) {
        const del = indexedDB.deleteDatabase('rim-ocr');
        del.onsuccess = () => { try { localStorage.setItem('rim.ocrCleanup', '1'); } catch (_) {} };
      }
    } catch (_) { /* storage unavailable */ }
  }
  dropOcrDb();

  document.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('[data-theme-pick]');
    if (!b || !window.RIM_THEME) return;
    const id = b.dataset.themePick;
    window.RIM_THEME.apply(id);
    document.querySelectorAll('[data-theme-pick]').forEach(el => {
      const on = el.dataset.themePick === id;
      el.classList.toggle('on', on);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  });
  if (window.RIM_THEME) window.RIM_THEME.init();

  async function boot() {
    const [c, g] = await Promise.all([fetch('data/catalog.json').then(r => r.json()), fetch('data/gazetteer.json').then(r => r.json())]);
    D = window.RIM_DATA.init(c, g);
    WIKI = window.RIM_WIKI.create({cache: ST.wikiCache, online: () => state.online});
    window.RIM = {eraCandidates, eraLabel, collectPins, D, ST, WIKI, state, go, route, layoutChanged, search: q => D.search(q), map: () => vmap, overlay: () => ovApi, inspect: () => inspectApi, measure: () => measureApi, fitSheet: () => fitSheetFn && fitSheetFn(), switchNeighbor, toggleHelp: toggleHelpPanel, current: () => vCur, canOverlay, toggleSave: s => toggleSave(s, document.createElement('button'), null), toast};
    route();
  }
  boot().catch(e => { console.error(e); page(`<div class="empty">Failed to load the catalogue: ${esc(ST.errText(e))}</div>`); });
})();
