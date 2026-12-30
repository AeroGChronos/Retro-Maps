// End-to-end test of the desktop app (Tauri). Linux: tauri-driver + WebKitWebDriver; Windows: WebView2 over CDP.
// Usage: xvfb-run -a node test/desktop.e2e.mjs [screens-dir] [app-binary]     Env: NO_LIVE=1 skips the live Wikipedia check.
// Runs a debug build (cargo build --manifest-path desktop/Cargo.toml) with RIM_TEST=1, which points the two scan hosts at a
// local fixture server and records links instead of opening a browser. Release builds ignore all RIM_TEST* variables.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { ok, done } from './_t.mjs';
import { launch, sleep } from './_desktop_driver.mjs';
const OUT = process.argv[2] || 'test/screens-desktop'; fs.mkdirSync(OUT, { recursive: true });
const WIN = process.platform === 'win32';
const BIN = path.resolve(process.argv[3] || `desktop/target/debug/retro-india-maps${WIN ? '.exe' : ''}`);
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const UA = `RetroIndiaMaps/${pkg.version} (${WIN ? 'Windows' : 'Linux'}; open-source historical map viewer; +https://github.com/AeroGChronos/Retro-Maps)`;
const BIG = fs.readFileSync('test/fixtures/bigsheet.jpg');
const AMS = fs.readFileSync('test/fixtures/amssheet.jpg');   // synthetic AMS-style sheet: collar, frame, neatline, grid
const SOI = fs.readFileSync('test/fixtures/soisheet.jpg');   // 1.3.3: real Survey of India 78 B/6 (1945), downscaled
const APP_RE = /^(tauri:\/\/localhost\/|https?:\/\/tauri\.localhost\/)/;

/* fixture server standing in for maps.lib.utexas.edu and zenodo.org */
const hits = [];
const srv = http.createServer((req, res) => {
  hits.push({ url: req.url, ua: req.headers['user-agent'] });
  if (/botcheck|nc-43-04/.test(req.url)) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Making sure you are not a bot</title>' + 'x'.repeat(200000)); }
  if (/redirect-away/.test(req.url)) { res.writeHead(302, { location: 'https://evil.example/x.jpg' }); return res.end(); }
  const body = /ng46-11/.test(req.url) ? AMS : /78%20B%5D06%20Darjeeling%20District%20%281945%29/.test(req.url) ? SOI : BIG;
  res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': body.length }); res.end(body);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const FIX = `http://127.0.0.1:${srv.address().port}`;
// Runs as the Windows portable build does: RIM_TEST_PORTABLE_DIR stands in for the .exe's folder.
const exeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-desktop-'));
const dataDir = path.join(exeDir, 'RetroIndiaMaps-data');
const env = { ...process.env, RIM_TEST: '1', RIM_TEST_PORTABLE_DIR: exeDir,
  RIM_TEST_REMAP: JSON.stringify({ 'https://maps.lib.utexas.edu': FIX, 'https://zenodo.org': FIX }) };
const logLines = f => { try { return fs.readFileSync(path.join(dataDir, f), 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } };
const shot = (d, name) => d.shot(path.join(OUT, name + '.png'));

// Deterministic Wikipedia for the browsing checks (the live check is at the end): replaces fetch for *.wikipedia.org
// and upload.wikimedia.org inside the page only; everything else goes through untouched.
const MOCK_WIKI = String(() => {
  const real = window.fetch.bind(window);
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const J = o => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (/(^|\.)upload\.wikimedia\.org$/.test(u.hostname)) return new Response(Uint8Array.from(atob(PNG), c => c.charCodeAt(0)), { headers: { 'content-type': 'image/png' } });
    if (!/\.wikipedia\.org$/.test(u.hostname)) return real(input, init);
    if (/page\/summary\/Siliguri/.test(u.pathname)) return J({ title: 'Siliguri', description: 'City in West Bengal, India', extract: 'Siliguri mock extract paragraph.', type: 'standard',
      thumbnail: { source: 'https://upload.wikimedia.org/mock/Siliguri.png' }, coordinates: { lat: 26.71, lon: 88.43 }, content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Siliguri' } } });
    if (/page\/summary\//.test(u.pathname)) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    const q = u.searchParams;
    if (q.get('list') === 'geosearch') return J({ query: { geosearch: [{ title: 'Siliguri', dist: 50 }] } });
    if (q.get('action') === 'opensearch') return J([q.get('search'), [], [], []]);
    return J({ query: { search: [], pages: {} } });
  };
  return true;
});
env.RIM_TEST_INIT = `(${MOCK_WIKI})();`;

let d = await launch(BIN, { env });

/* ---------- 1. launch and isolation ---------- */
ok('launch: window shows the app from the app origin', APP_RE.test(await d.url()) && (await d.title()) === 'Retro India Maps', await d.url());
ok('launch: home lists the collections', /Survey of India/.test(await d.text()) && /Army Map Service/.test(await d.text()));
ok('page has no Node or shell: no require, process or module', await d.eval(() => typeof require === 'undefined' && typeof process === 'undefined' && typeof module === 'undefined'));
ok('portable data folder: data lives in RetroIndiaMaps-data next to the "exe"', fs.existsSync(path.join(dataDir, 'webview')), fs.existsSync(dataDir) ? fs.readdirSync(dataDir).join() : 'missing');
ok('desktop bridge is the small frozen API', await d.eval(() => Object.isFrozen(window.RIM_DESKTOP) && Object.keys(window.RIM_DESKTOP).sort().join() === 'download,fileUrl,lookup,modelCancel,modelDelete,modelDownload,modelList,modelVerify,ocrRecognizeImage,onProgress,openFibisArticle,openMapLink,platform,remove,saveExport,showExports,stat,tiles' && RIM.ST.desktop && RIM.ST.native));
const priv = await d.eval(async () => { const out = {}; const T = window.__TAURI__.core;
  for (const c of ['plugin:app|version', 'plugin:path|resolve_directory', 'plugin:window|close', 'plugin:webview|create_webview_window', 'plugin:event|emit']) {
    try { await T.invoke(c, {}); out[c] = 'allowed'; } catch (e) { out[c] = /not allowed|denied|not found/i.test(String(e)) ? 'refused' : String(e); } }
  try { eval('1'); out.eval = 'allowed'; } catch (e) { out.eval = 'refused'; }
  out.frozen = Object.isFrozen(Object.prototype);
  return out; });
ok('least privilege: core/plugin commands refused, eval blocked by CSP, prototypes frozen', Object.values(priv).every(v => v === 'refused' || v === true), JSON.stringify(priv));
const csp = await d.eval(async () => { const r = await fetch('index.html'); const h = r.headers.get('content-security-policy') || ''; const m = document.querySelector('meta[http-equiv="Content-Security-Policy"]').content;
  const dirs = s => Object.fromEntries(s.split(';').map(x => x.trim()).filter(Boolean).map(x => { const [k, ...v] = x.split(/\s+/); return [k, v.filter(t => !/^'(sha256|nonce)-/.test(t)).sort().join(' ')]; }));
  const a = dirs(h), b = dirs(m); return { same: Object.keys(b).length > 5 && Object.keys(b).every(k => a[k] === b[k]) && Object.keys(a).every(k => k in b), h }; });
ok('the same CSP is sent as a header (plus Tauri\'s script hashes) and as the meta tag', csp.same, csp.h.slice(0, 120));
ok('files outside www/ are not served (unknown paths fall back to index.html)', await d.eval(async () => { const body = async u => { try { return await (await fetch(u)).text(); } catch (e) { return ''; } };
  const t = (await body('../Cargo.toml')) + (await body('/%2e%2e/package.json')) + (await body('/../tauri.conf.json')) + (await body('/..%2Fsrc%2Fmain.rs'));
  return !/\[package\]|devDependencies|"identifier"|fn main/.test(t); }));
await d.go('#/about');
const about = await d.text();
ok('About page names Tauri, not Electron or Capacitor', /Tauri/.test(about) && !/Electron|Capacitor/.test(about) && about.includes('Version ' + pkg.version), about.slice(0, 60));
await shot(d, '01-home-about');

/* ---------- 2. browse and search ---------- */
await d.go('#/maps');
await d.eval(() => { [...document.querySelectorAll('#side .row, #screen .row')].find(r => /U\.S\. Army Map Service/.test(r.textContent)).click(); return true; });
await d.waitFor(() => /#\/(src|series)\//.test(location.hash) && document.body.dataset.at === location.hash);
ok('browse: AMS collection opens', /NG 45|NH 45|304|Series U502/.test(await d.text()));
await d.click('#tabs a[data-tab=stations]'); await d.waitFor(() => /#\/stations/.test(location.hash) && document.body.dataset.at === location.hash);
ok('browse: stations tab', /station/i.test(await d.text()));
await d.fill('#q', 'Siliguri'); await d.waitFor(() => /#\/search/.test(location.hash)); await sleep(500);
ok('search: Siliguri found', /Siliguri/.test(await d.text()));
await d.fill('#q', '78 B/5'); await sleep(500);
ok('search: sheet number 78 B/5 found', /78 B\/5/.test(await d.text()));
await shot(d, '02-search');

/* ---------- 3. place page with Wikipedia ---------- */
const sil = await d.eval(() => RIM.D.places.find(p => p.name === 'Siliguri' && p.kind === 'town').i);
await d.go('#/place/' + sil);
await d.waitFor(() => !!document.querySelector('#wiki[data-status]'), null, 20000);
ok('place page: Wikipedia summary, picture and link', await d.eval(() => /Siliguri mock extract paragraph/.test(document.querySelector('#wiki').innerText) && !!document.querySelector('#wiki img') && !!document.querySelector('#wiki a[href="https://en.wikipedia.org/wiki/Siliguri"]')));
ok('place page: covering sheets listed', /Old sheets covering this place \(\d+\)/.test(await d.text()));
await sleep(600); await shot(d, '03-place-siliguri');

/* ---------- 4. external links ---------- */
await d.eval(() => { document.querySelector('#wiki a[href="https://en.wikipedia.org/wiki/Siliguri"]').click(); return true; }); await sleep(800);
ok('external link: https Wikipedia goes to the system browser, the app stays put', logLines('test-opened.log').at(-1) === 'https://en.wikipedia.org/wiki/Siliguri' && APP_RE.test(await d.url()), JSON.stringify(logLines('test-opened.log')));
const popups = await d.eval(() => [window.open('https://evil.example/popup'), window.open('http://en.wikipedia.org/wiki/x')].map(w => w === null || w === undefined));
await d.eval(() => { const a = document.createElement('a'); a.href = 'file:///etc/passwd'; document.body.appendChild(a); a.click(); a.remove(); return true; });
await sleep(500);
await d.eval(() => { setTimeout(() => { try { location.href = 'https://evil.example/nav'; } catch (e) {} }, 10); return true; }); await sleep(1000);
const blocked = logLines('test-blocked.log'), opened = logLines('test-opened.log');
ok('blocked: navigation to an unknown host is refused, nothing opens in the browser', blocked.includes('https://evil.example/nav') && !opened.some(u => /evil|^http:|^file:/.test(u)) && APP_RE.test(await d.url()), JSON.stringify(blocked));
ok('blocked: popups (window.open) and file: links open no window and leave the app in place', popups.every(Boolean) && (await d.windows()) === 1 && APP_RE.test(await d.url()), JSON.stringify({ popups, windows: await d.windows() }));

/* ---------- 5. the bridge refuses bad requests ---------- */
const refusals = await d.eval(async () => { const out = []; const t = async f => { try { await f(); out.push('allowed'); } catch (e) { out.push(e.message); } };
  await t(() => RIM_DESKTOP.download('https://evil.example/x.jpg', 'DATA', 'sheets/s_1.jpg'));
  await t(() => RIM_DESKTOP.download('http://zenodo.org/x.jpg', 'DATA', 'sheets/s_1.jpg'));
  await t(() => RIM_DESKTOP.download('https://zenodo.org/x.jpg', 'DATA', 'sheets/../../../.bashrc'));
  await t(() => RIM_DESKTOP.remove('DATA', '../Preferences'));
  await t(() => RIM_DESKTOP.stat('HOME', 'sheets/s_1.jpg'));
  await t(() => RIM_DESKTOP.download('https://zenodo.org/redirect-away.jpg', 'DATA', 'sheets/s_1.jpg'));
  await t(() => window.__TAURI__.core.invoke('download', { url: 'https://zenodo.org/x.jpg', directory: 'DATA', path: 'sheets/s_1.jpg' }));
  return out; });
ok('bridge: other hosts, http, traversal, unknown folders, off-list redirects and malformed calls refused', refusals.every(m => m !== 'allowed') && /zenodo\.org and maps\.lib\.utexas\.edu/.test(refusals[0]) && /bad file name/.test(refusals[2]) && /redirect/.test(refusals[5]), JSON.stringify(refusals));
ok('bridge: nothing was written by the refused calls', !fs.existsSync(path.join(dataDir, 'sheets')) || fs.readdirSync(path.join(dataDir, 'sheets')).length === 0);

/* ---------- 6. saving a sheet (fixture server) ---------- */
const sid = 'ams:nc-43-03';
await d.go('#/sheet/' + encodeURIComponent(sid));
await d.click('#saveBtn'); await d.waitFor(() => /Saved offline/.test(document.querySelector('#saveBtn').textContent), null, 30000);
const saved = await d.eval(id => RIM.ST.downloads()[id], sid);
const file = path.join(dataDir, 'sheets', saved.f);
ok('save: file written to <data>/sheets with the right bytes', fs.existsSync(file) && fs.statSync(file).size === BIG.length && saved.bytes === BIG.length);
ok('save: downloaded by the Rust side with the app User-Agent', hits.some(h => h.url === '/maps/ams/india/nc-43-03.jpg' && h.ua === UA), JSON.stringify(hits.at(-1)));
ok('save: no partial files left behind', !fs.readdirSync(path.join(dataDir, 'sheets')).some(f => f.endsWith('.part')));
await d.go('#/sheet/' + encodeURIComponent('ams:nc-43-04'));
await d.click('#saveBtn'); await sleep(300); await d.waitFor(() => !document.querySelector('#saveBtn').disabled, null, 30000); await sleep(400);
const toast = await d.text('#toast');
ok('save: a bot-check page is rejected and not kept', !(await d.eval(() => RIM.ST.isDownloaded('ams:nc-43-04'))) && /not a JPEG/.test(toast) && fs.readdirSync(path.join(dataDir, 'sheets')).length === 1, toast);
await d.go('#/view/' + encodeURIComponent(sid));
await d.waitFor(() => /x/.test(document.body.dataset.viewer || ''), null, 20000);
const TILE_RE = /^(rimfile:\/\/localhost|http:\/\/rimfile\.localhost)\/tiles\/sheets\/s_[0-9a-z_]+\/\d+\/\d+_\d+\.jpg$/;
await d.waitFor(() => [...document.querySelectorAll('#vMap img')].some(i => i.complete && i.naturalWidth === 256), null, 20000).catch(() => {});
const vimgs = await d.eval(() => [...document.querySelectorAll('#vMap img')].map(i => [i.src, i.complete ? i.naturalWidth : 0]));
ok('viewer: the saved scan is shown as 256 px tiles from rimfile:, at full size', (await d.eval(() => document.body.dataset.viewer)) === '7000x5200' && vimgs.length > 0 && vimgs.every(([u]) => TILE_RE.test(u)) && vimgs.some(([, w]) => w === 256), JSON.stringify(vimgs.slice(0, 3)));
ok('viewer: the page never loads the whole scan (no full-size image, no blob)', !vimgs.some(([u]) => /\/sheets\/s_[^/]+\.jpg$|^blob:/.test(u)));
const tdir = path.join(dataDir, 'tiles', 'sheets', saved.f.replace(/\.jpg$/, ''));
const tinfo = fs.existsSync(path.join(tdir, 'info.json')) ? JSON.parse(fs.readFileSync(path.join(tdir, 'info.json'), 'utf8')) : {};
ok('tiles: a zoom pyramid is kept in <data>/tiles/sheets/<name>', tinfo.width === 7000 && tinfo.height === 5200 && tinfo.maxZoom === 5 && fs.existsSync(path.join(tdir, '0', '0_0.jpg')) && fs.readdirSync(path.join(tdir, '5')).length === 28 * 21, JSON.stringify(tinfo));
ok('tiles: only the tile images are served, nothing else from the tiles folder', await d.eval(async u => { const st = async x => (await fetch(x).catch(() => ({ status: 0 }))).status; const b = u.replace(/\/\d+\/\d+_\d+\.jpg$/, '');
  return (await st(u)) === 200 && (await st(b + '/info.json')) !== 200 && (await st(b + '/0/../info.json')) !== 200 && (await st(b + '/0/0_0.png')) !== 200 && (await st(b.replace(/s_[^/]+$/, '..%2F..%2Fwebview') + '/0/0_0.jpg')) !== 200; }, vimgs[0][0]));
ok('rimfile: only serves saved scans', await d.eval(async u => { const base = u.replace(/sheets\/.*$/, ''); const st = async x => (await fetch(x).catch(() => ({ status: 0 }))).status;
  return (await st(u)) === 200 && (await st(base + 'sheets/..%2F..%2Fwebview')) !== 200 && (await st(base + 'etc/passwd')) !== 200; }, await d.eval(() => RIM_DESKTOP.fileUrl('DATA', 'sheets/' + RIM.ST.downloads()['ams:nc-43-03'].f))));
await sleep(1000); await shot(d, '04-viewer-saved');
const tiledReg = await d.eval(async () => {
  const imgs = [...document.querySelectorAll('#vMap img.leaflet-tile')];
  const loaded = imgs.filter(i => i.complete && i.naturalWidth > 0);
  const corsOk = imgs.length > 0 && imgs.every(i => i.crossOrigin === 'anonymous');
  // Select drag on tiled plain viewer
  document.querySelector('#vInspect').click();
  await new Promise(ok => setTimeout(ok, 150));
  const cap = document.querySelector('.inspect-capture');
  const r = cap.getBoundingClientRect();
  const x0 = r.left + r.width * 0.42, y0 = r.top + r.height * 0.42, x1 = x0 + 90, y1 = y0 + 50;
  cap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: x0, clientY: y0, button: 0 }));
  window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: x1, clientY: y1, button: 0 }));
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: x1, clientY: y1, button: 0 }));
  await new Promise(ok => setTimeout(ok, 450));
  const preview = document.querySelector('#insPreviewImg');
  const hasPreview = !!(preview && /^data:image\//.test(preview.src));
  const coordTxt = document.querySelector('#inspectPanel')?.innerText || '';
  const cm = /(-?\d+\.\d{4,6}),\s*(-?\d+\.\d{4,6})/.exec(coordTxt);
  document.querySelector('#insClose')?.click();
  await new Promise(ok => setTimeout(ok, 100));
  // Measure pencil tool on tiled plain viewer
  document.querySelector('#vMeasure').click();
  await new Promise(ok => setTimeout(ok, 150));
  const mcap = document.querySelector('.measure-capture');
  const mr = mcap.getBoundingClientRect();
  mcap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: mr.left + mr.width * 0.35, clientY: mr.top + mr.height * 0.5, button: 0 }));
  window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: mr.left + mr.width * 0.65, clientY: mr.top + mr.height * 0.5, button: 0 }));
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: mr.left + mr.width * 0.65, clientY: mr.top + mr.height * 0.5, button: 0 }));
  await new Promise(ok => setTimeout(ok, 200));
  const mTxt = document.querySelector('#measureBar')?.innerText || '';
  const kmM = /([\d.]+)\s*km/.exec(mTxt);
  document.querySelector('#vMeasure')?.click();
  return { all: imgs.length, loaded: loaded.length, corsOk, hasPreview, lat: cm ? +cm[1] : null, lon: cm ? +cm[2] : null, km: kmM ? +kmM[1] : null, mTxt };
});
ok('viewer (tiled): tiles stay loaded with crossOrigin=anonymous and Select snapshots pixels', tiledReg.loaded > 0 && tiledReg.loaded === tiledReg.all && tiledReg.corsOk && tiledReg.hasPreview, JSON.stringify(tiledReg));
ok('viewer (tiled): Select coordinates and Measure distance use pixelZoom (not shrunk by 2^Z)', tiledReg.lat != null && tiledReg.lat > 10 && tiledReg.lat < 13 && tiledReg.lon > 74 && tiledReg.lon < 77 && tiledReg.km != null && tiledReg.km > 20, JSON.stringify(tiledReg));
await d.go('#/maps');
await sleep(150);
const closedState = await d.eval(() => ({ imgs: document.querySelectorAll('#vMap img').length, ds: document.body.dataset.viewer || '', hidden: document.querySelector('#viewer').classList.contains('hidden') }));
ok('viewer: closing it removes the map and its tiles', closedState.imgs === 0 && !closedState.ds && closedState.hidden, JSON.stringify(closedState));

/* ---------- 6b. 1.3.1: wide layout and the sheet on satellite imagery ---------- */
// The window is 1100 logical px, but Windows CI runners have a 1024 px screen and shrink it; the layout is wide from 1100 CSS px.
const wideInfo = await d.eval(() => ({ w: innerWidth, wide: document.body.classList.contains('wide'), side: getComputedStyle(document.querySelector('#side')).display, split: getComputedStyle(document.querySelector('#splitL')).display }));
if (wideInfo.w >= 1100) ok('wide window: three-pane layout with a list pane and a divider', wideInfo.wide && wideInfo.side === 'block' && wideInfo.split === 'block', JSON.stringify(wideInfo));
else ok('window narrower than 1100 px (small screen): single-column layout, no list pane', !wideInfo.wide && wideInfo.side === 'none', JSON.stringify(wideInfo));
const ovId = await d.eval(() => RIM.D.sheets.find(s => s.no === 'NG 46-11').id);
await d.go('#/overlay/' + encodeURIComponent(ovId));
await d.waitFor(() => !!document.body.dataset.overlay, null, 60000).catch(() => {});
await d.waitFor(() => [...document.querySelectorAll('.rim-warp img')].some(i => i.complete && i.naturalWidth > 0) || +(document.querySelector('canvas.rim-wc') || {dataset: {}}).dataset.painted > 0, null, 20000).catch(() => {});
const ov = await d.eval(() => { const cv = document.querySelector('canvas.rim-wc'), w = document.querySelector('.rim-warp'); if (cv) { let painted = 0; try { const px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; for (let i = 3; i < px.length; i += 4) if (px[i]) { painted = 1; break; } } catch (e) { painted = -1; } return { canvas: true, how: document.body.dataset.overlay, n: +cv.dataset.painted || 0, rim: w.dataset.rim === '1', bent: painted === 1 && !cv.style.transform, clip: /polygon/.test(w.style.clipPath), att: /OpenStreetMap.*contributors/.test(document.querySelector('.leaflet-control-attribution').textContent) && !!document.querySelector('#vMap .leaflet-gl-layer'), saved: !!(JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}').c) }; } const imgs = [...document.querySelectorAll('.rim-warp img')]; return { how: document.body.dataset.overlay, n: imgs.length, rim: imgs.every(i => /^(rimfile:\/\/localhost|http:\/\/rimfile\.localhost)\/tiles\/view\//.test(i.src)), bent: imgs.every(i => /matrix3d/.test(i.style.transform)), clip: /polygon/.test(document.querySelector('.rim-warp').style.clipPath), att: /OpenStreetMap.*contributors/.test(document.querySelector('.leaflet-control-attribution').textContent) && !!document.querySelector('#vMap .leaflet-gl-layer'), saved: !!(JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}').c) }; });
ok('overlay: sheet placed from its number, collar trimmed at the detected neatline (scan read from rimfile tiles via CORS)', ov.how === 'neatline' && ov.saved, JSON.stringify(ov));
ok('overlay: the scan is drawn as rimfile tiles bent onto the map, clipped to the neatline, over the street map with its OpenStreetMap credit (1.3.2 default)', ov.n > 0 && ov.rim && ov.bent && ov.clip && ov.att, JSON.stringify(ov));
const pin = await d.eval(() => { const m = RIM.map(), o = RIM.overlay(), c = m.getCenter(), key = 'rim.ov.' + RIM.current().id, n = () => (JSON.parse(localStorage.getItem(key)).pins || []).length;
  o.pin(); m.fire('click', { latlng: c }); m.fire('click', { latlng: L.latLng(c.lat + 0.01, c.lng + 0.01) }); const one = n();
  o.opacity(-0.2); const op = document.querySelector('.leaflet-sheet-pane').style.opacity; const c0 = document.querySelector('.rim-warp').style.clipPath; o.swipe(); const sw = /polygon/.test(document.querySelector('.rim-warp').style.clipPath) && document.querySelector('.rim-warp').style.clipPath !== c0; o.swipe();
  o.undo(); return { one, after: n(), op, sw }; });
ok('overlay: pin a spot saves a pin for the sheet, undo removes it; opacity and swipe work', pin.one === 1 && pin.after === 0 && +pin.op < 0.75 && pin.sw, JSON.stringify(pin));
await sleep(800); await shot(d, '05-overlay');
const ovSnap = await d.eval(async () => {
  const cv = document.querySelector('canvas.rim-wc');
  if (cv) {   // Linux: the sheet is painted into one canvas; it must be readable (tiles loaded with CORS) and Select must snapshot pixels
    let corsOk = document.querySelector('.rim-warp').dataset.cors === '1';
    try { cv.getContext('2d').getImageData(0, 0, 1, 1); } catch (e) { corsOk = false; }
    document.querySelector('#vInspect').click();
    await new Promise(ok => setTimeout(ok, 150));
    const cap = document.querySelector('.inspect-capture');
    const r = cap.getBoundingClientRect();
    const x0 = r.left + r.width * 0.44, y0 = r.top + r.height * 0.44, x1 = x0 + 80, y1 = y0 + 44;
    cap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: x0, clientY: y0, button: 0 }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: x1, clientY: y1, button: 0 }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: x1, clientY: y1, button: 0 }));
    await new Promise(ok => setTimeout(ok, 450));
    const preview = document.querySelector('#insPreviewImg');
    const hasPreview = !!(preview && /^data:image\//.test(preview.src));
    document.querySelector('#insClose')?.click();
    return { canvas: true, corsOk, hasPreview };
  }
  const imgs = [...document.querySelectorAll('.rim-warp img')];
  const corsOk = imgs.length > 0 && imgs.every(i => i.crossOrigin === 'anonymous');
  document.querySelector('#vInspect').click();
  await new Promise(ok => setTimeout(ok, 150));
  const cap = document.querySelector('.inspect-capture');
  const r = cap.getBoundingClientRect();
  const x0 = r.left + r.width * 0.44, y0 = r.top + r.height * 0.44, x1 = x0 + 80, y1 = y0 + 44;
  cap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: x0, clientY: y0, button: 0 }));
  window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: x1, clientY: y1, button: 0 }));
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: x1, clientY: y1, button: 0 }));
  await new Promise(ok => setTimeout(ok, 450));
  const preview = document.querySelector('#insPreviewImg');
  const hasPreview = !!(preview && /^data:image\//.test(preview.src));
  document.querySelector('#insClose')?.click();
  return { corsOk, hasPreview };
});
ok('overlay (tiled): warped rimfile tiles have crossOrigin=anonymous and Select snapshots pixels', ovSnap.corsOk && ovSnap.hasPreview, JSON.stringify(ovSnap));
/* 1.3.2: coordinates, Open in…, finds export, Open in Google Earth (KMZ), bridge checks */
{
  const r = await d.eval(() => { const m = RIM.map(), c = m.getCenter(); m.fire('mousemove', { latlng: c, containerPoint: m.latLngToContainerPoint(c) }); return document.querySelector('#coordTxt').textContent + ' ' + document.querySelector('#coordAcc').textContent; });
  ok('coordinates: live readout to 6 decimals with accuracy', /^-?\d+\.\d{6}, -?\d+\.\d{6}/.test(r) && /±/.test(r), r);
  await d.eval(() => document.querySelector('#coordOpen').click()); await sleep(600);
  ok('Open in…: Google Maps search link handed to the system (allowlisted)', /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=-?\d+\.\d{6},-?\d+\.\d{6}$/.test(logLines('test-opened.log').at(-1) || ''), logLines('test-opened.log').at(-1));
  const bad = await d.eval(() => { window.__mb = null; RIM_DESKTOP.openMapLink('https://evil.example/maps/search/?api=1&query=1,2').then(() => window.__mb = 'opened', e => window.__mb = 'refused: ' + e.message); return true; });
  await sleep(400); ok('Open in…: other links refused by the Rust side', /refused/.test(await d.eval(() => window.__mb)), await d.eval(() => window.__mb));
  await d.eval(() => { localStorage.setItem('rim.finds', JSON.stringify([{ id: 'f1', name: 'Test find', note: 'n', lat: 24.5, lon: 92.25, acc: 300, sheet: 'NG 46-11', at: '2026-12-10T00:00:00Z' }])); document.querySelector('#ovFinds').click(); });
  await sleep(400);
  for (const k of ['kml', 'gpx', 'csv', 'kmz']) { await d.eval(k => document.querySelector(`#findsPanel button[data-exp="${k}"]`).click(), k); await sleep(700); }
  const ex = fs.existsSync(path.join(dataDir, 'exports')) ? fs.readdirSync(path.join(dataDir, 'exports')) : [];
  ok('finds export: KML, GPX, CSV and KMZ written to the exports folder', ['kml', 'gpx', 'csv', 'kmz'].every(k => ex.some(f => f.endsWith('.' + k) && /finds/.test(f))), ex.join());
  await d.eval(() => document.querySelector('#ovEarth').click());
  await d.waitFor(() => /KMZ was saved/.test(document.querySelector('#earthPanel').innerText), null, 60000).catch(() => {});
  const kmz = (fs.existsSync(path.join(dataDir, 'exports')) ? fs.readdirSync(path.join(dataDir, 'exports')) : []).find(f => f.endsWith('.kmz') && !/finds/.test(f));
  const head = kmz ? fs.readFileSync(path.join(dataDir, 'exports', kmz)).subarray(0, 4).toString('hex') : '';
  ok('Open in Google Earth: sheet KMZ (zip) saved and handed to the system opener', !!kmz && head === '504b0304' && logLines('test-opened.log').some(l => l.startsWith('file:') && l.endsWith('.kmz')), String(kmz));
  const badName = await d.eval(() => { window.__bn = null; RIM_DESKTOP.saveExport('../evil.kmz', 'AAAA', false).then(() => window.__bn = 'saved', e => window.__bn = 'refused: ' + e.message); return true; });
  await sleep(400); ok('exports: path-like file names are refused', /refused|bad file name/.test(await d.eval(() => window.__bn)), await d.eval(() => window.__bn));
  await d.eval(() => document.querySelectorAll('.panel').forEach(p => p.classList.add('hidden')));
}
/* 1.3.3: a Survey of India one-inch sheet on the desktop: neatline from the tile pyramid, a find, the Google Earth KMZ */
{
  const soiId = await d.eval(() => RIM.D.sheets.find(s => s.src === 'soi-1' && s.no === '78 B/6' && s.y === 1945).id);
  await d.go('#/overlay/' + encodeURIComponent(soiId));
  await d.waitFor(() => !!document.body.dataset.overlay, null, 60000).catch(() => {});
  await d.waitFor(() => [...document.querySelectorAll('.rim-warp img')].some(i => i.complete && i.naturalWidth > 0) || +(document.querySelector('canvas.rim-wc') || {dataset: {}}).dataset.painted > 0, null, 20000).catch(() => {});
  const so = await d.eval(() => { const cv = document.querySelector('canvas.rim-wc'), w = document.querySelector('.rim-warp'); return cv ? { how: document.body.dataset.overlay, c: JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}').c, n: +cv.dataset.painted || 0, rim: w.dataset.rim === '1' } : { how: document.body.dataset.overlay, c: JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}').c, n: document.querySelectorAll('.rim-warp img').length, rim: [...document.querySelectorAll('.rim-warp img')].every(i => /\/tiles\/view\//.test(i.src)) }; });
  const truth = [[82.21, 191.52], [1511.1, 190.77], [1507.88, 1777.68], [76.36, 1774.75]];
  const cerr = so.c ? Math.max(...so.c.map((c, i) => Math.hypot(c[0] - truth[i][0], c[1] - truth[i][1]))) : Infinity;
  ok('SoI one-inch sheet: neatline found from the rimfile tile pyramid, corners within 3 px, drawn as tiles', so.how === 'neatline' && cerr < 3 && so.n > 0 && so.rim, so.how + ' · ' + cerr.toFixed(2) + ' px · ' + so.n + ' tiles · ' + JSON.stringify(so.c));
  await d.eval(() => { const m = RIM.map(), c = m.getCenter(); m.fire('mousemove', { latlng: c, containerPoint: m.latLngToContainerPoint(c) }); document.querySelector('#coordSave').click(); return true; });
  await sleep(300);
  await d.eval(() => { document.querySelector('#findName').value = 'SoI find'; document.querySelector('#findSave').click(); return true; });
  await sleep(300);
  const fnd = await d.eval(() => (JSON.parse(localStorage.getItem('rim.finds') || '[]')).find(f => f.name === 'SoI find') || null);
  ok('SoI sheet: a find saved with coordinates, the sheet number and the one-inch accuracy', !!fnd && /^78 B\/6 /.test(fnd.sheet) && fnd.acc === 100 && Math.abs(fnd.lat - 26.6) < 0.2, JSON.stringify(fnd));
  await d.eval(() => document.querySelectorAll('.panel').forEach(p => p.classList.add('hidden')));
  const before = new Set(fs.existsSync(path.join(dataDir, 'exports')) ? fs.readdirSync(path.join(dataDir, 'exports')) : []);
  await d.eval(() => document.querySelector('#ovEarth').click());
  await d.waitFor(() => /KMZ was saved/.test(document.querySelector('#earthPanel').innerText), null, 60000).catch(() => {});
  const kmz2 = (fs.existsSync(path.join(dataDir, 'exports')) ? fs.readdirSync(path.join(dataDir, 'exports')) : []).find(f => f.endsWith('.kmz') && !before.has(f) && /78/.test(f));
  ok('SoI sheet: Open in Google Earth writes its KMZ', !!kmz2 && fs.readFileSync(path.join(dataDir, 'exports', kmz2)).subarray(0, 4).toString('hex') === '504b0304', String(kmz2));
  await d.eval(() => document.querySelectorAll('.panel').forEach(p => p.classList.add('hidden')));
  await sleep(600); await shot(d, '06-soi-overlay');
}
await d.go('#/maps');
ok('overlay: closing it removes the map and its tiles', await d.eval(() => !document.querySelector('.rim-warp') && !document.body.dataset.overlay && document.querySelector('#viewer').classList.contains('hidden')));
ok('no page errors so far', (await d.errors()).length === 0, (await d.errors()).join(' | '));

/* ---------- 7. near me: no location service → type a place ---------- */
await d.go('#/maps');
await d.eval(() => { const t = document.querySelector('#toast'); t.classList.add('hidden'); t.textContent = ''; return true; });
await d.click('#btnNear'); await d.waitFor(() => /location/i.test(document.querySelector('#toast').textContent) || /#\/at\//.test(location.hash), null, 25000).catch(() => {});
const nearOk = await d.eval(() => /#\/at\/-?\d+\.\d{2},-?\d+\.\d{2}$/.test(location.hash) || (/Type a place/.test(document.querySelector('#toast').textContent) && document.activeElement && document.activeElement.id === 'q'));
ok('near me: approximate fix, or a graceful "type a place" fallback with the search box focused', nearOk, await d.text('#toast'));

/* ---------- 8. restart with the scan servers gone ---------- */
await d.close();
srv.close();
fs.rmSync(tdir, { recursive: true, force: true });   // like a sheet saved by 1.2.0, before tiles existed
const env2 = { ...env }; delete env2.RIM_TEST_INIT;   // real Wikipedia from here on
d = await launch(BIN, { env: env2 });
await d.go('#/saved');
ok('restart: saved sheet still listed', /NC 43-3/.test(await d.text()) && /1 sheet/.test(await d.text()));
await d.go('#/view/' + encodeURIComponent(sid));
await d.waitFor(() => /x/.test(document.body.dataset.viewer || ''), null, 20000).catch(() => {});
ok('restart: saved scan opens with the scan servers unreachable', /\d+x\d+/.test(await d.eval(() => document.body.dataset.viewer || '')));
ok('restart: a saved sheet without tiles (saved by 1.2.0) is tiled on first open', fs.existsSync(path.join(tdir, 'info.json')) && await d.eval(() => [...document.querySelectorAll('#vMap img')].some(i => /\/tiles\/sheets\//.test(i.src))));
await d.go('#/maps');
await d.eval(id => RIM.ST.remove(id).then(() => true), sid);
ok('delete: removes the saved scan and its tiles', !fs.existsSync(file) && !fs.existsSync(tdir) && !fs.existsSync(tdir + '.part'));
await d.go('#/maps');
ok('restart: no page errors', (await d.errors()).length === 0, (await d.errors()).join(' | '));

/* ---------- 9. live Wikipedia (skipped with NO_LIVE=1) ---------- */
if (!process.env.NO_LIVE) {
  await d.eval(() => { localStorage.removeItem('rim.wiki'); return true; });
  await d.go('#/place/' + sil);
  await d.waitFor(() => !!document.querySelector('#wiki[data-status]'), null, 30000);
  const t = await d.text('#wiki');
  ok('live Wikipedia: real Siliguri summary loads in the desktop app', /Siliguri/.test(t) && /West Bengal|Darjeeling|city/i.test(t), t.slice(0, 80));
} else console.log('SKIP live Wikipedia (NO_LIVE=1)');
await d.close();
fs.rmSync(exeDir, { recursive: true, force: true });
done();
