// End-to-end test of the Linux desktop app (Electron) through Playwright's _electron driver.
// Usage: xvfb-run -a node test/desktop.e2e.mjs [screens-dir]     Env: NO_LIVE=1 skips the live Wikipedia check.
// Runs the unpackaged app (electron .) with RIM_TEST=1, which points the two scan hosts at a local fixture server.
import { _electron as electron } from 'playwright';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { ok, done } from './_t.mjs';
const OUT = process.argv[2] || 'test/screens-desktop'; fs.mkdirSync(OUT, { recursive: true });
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const UA = `RetroIndiaMaps/${pkg.version} (${process.platform === 'win32' ? 'Windows' : 'Linux'}; open-source historical map viewer; +https://github.com/AeroGChronos/Retro-Maps)`;
const BIG = fs.readFileSync('test/fixtures/bigsheet.jpg');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const CORS = { 'access-control-allow-origin': '*' };

/* fixture server standing in for maps.lib.utexas.edu and zenodo.org */
const hits = [];
const srv = http.createServer((req, res) => {
  hits.push({ url: req.url, ua: req.headers['user-agent'] });
  if (/botcheck|nc-43-04/.test(req.url)) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Making sure you are not a bot</title>' + 'x'.repeat(200000)); }
  if (/redirect-away/.test(req.url)) { res.writeHead(302, { location: 'https://evil.example/x.jpg' }); return res.end(); }
  res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': BIG.length }); res.end(BIG);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const FIX = `http://127.0.0.1:${srv.address().port}`;
// Runs as the Windows portable build does: RIM_TEST_PORTABLE_DIR stands in for PORTABLE_EXECUTABLE_DIR (the .exe's folder).
const exeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-desktop-'));
const userData = path.join(exeDir, 'RetroIndiaMaps-data');

async function launch() {
  const app = await electron.launch({ args: ['.'], env: { ...process.env, RIM_TEST: '1', RIM_TEST_PORTABLE_DIR: exeDir,
    RIM_TEST_REMAP: JSON.stringify({ 'https://maps.lib.utexas.edu': FIX, 'https://zenodo.org': FIX }) } });
  const win = await app.firstWindow(); const errs = [];
  win.on('pageerror', e => errs.push(e.message));
  win.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  win.on('dialog', d => d.accept());
  await win.waitForSelector('body[data-ready]', { timeout: 30000 });
  win.errs = errs; return { app, win };
}
const text = (w, sel = '#screen') => w.evaluate(s => document.querySelector(s).innerText, sel);
const hashIs = (w, re) => w.waitForFunction(r => new RegExp(r).test(location.hash) && document.body.dataset.at === location.hash, re.source, { timeout: 15000 });
const settle = (w, ms = 400) => w.waitForTimeout(ms);
const shot = (w, name) => w.screenshot({ path: path.join(OUT, name + '.png') });
const mainGet = (app, key) => app.evaluate((_e, k) => globalThis[k] || [], key);
async function mockNet(app) {   // deterministic Wikipedia and tiles for the browsing checks (the live check is at the end)
  const ctx = app.context();
  await ctx.route(/tile\.openstreetmap\.org/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png' }));
  await ctx.route(/upload\.wikimedia\.org/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png', headers: CORS }));
  await ctx.route(/\.wikipedia\.org\//, r => {
    const u = new URL(r.request().url()); const J = o => r.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(o) });
    if (/page\/summary\/Siliguri/.test(u.pathname)) return J({ title: 'Siliguri', description: 'City in West Bengal, India', extract: 'Siliguri mock extract paragraph.', type: 'standard',
      thumbnail: { source: 'https://upload.wikimedia.org/mock/Siliguri.png' }, coordinates: { lat: 26.71, lon: 88.43 }, content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Siliguri' } } });
    if (/page\/summary\//.test(u.pathname)) return r.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{}' });
    const q = u.searchParams;
    if (q.get('list') === 'geosearch') return J({ query: { geosearch: [{ title: 'Siliguri', dist: 50 }] } });
    if (q.get('action') === 'opensearch') return J([q.get('search'), [], [], []]);
    return J({ query: { search: [], pages: {} } });
  });
  return ctx;
}

let { app, win } = await launch();
const ctx = await mockNet(app);

/* ---------- 1. launch and isolation ---------- */
ok('launch: window shows the app from rim://app/', /^rim:\/\/app\/index\.html/.test(win.url()) && (await win.title()) === 'Retro India Maps');
ok('launch: home lists the collections', /Survey of India/.test(await text(win)) && /Army Map Service/.test(await text(win)));
ok('renderer has no Node: no require, process or module', await win.evaluate(() => typeof require === 'undefined' && typeof process === 'undefined' && typeof module === 'undefined'));
ok('portable data folder: userData is RetroIndiaMaps-data next to the "exe"', path.resolve(await app.evaluate(({ app: a }) => a.getPath('userData'))) === path.resolve(userData) && fs.existsSync(userData));
ok('desktop bridge is the small frozen API', await win.evaluate(() => Object.isFrozen(window.RIM_DESKTOP) && Object.keys(window.RIM_DESKTOP).sort().join() === 'download,fileUrl,onProgress,platform,remove,stat' && RIM.ST.desktop && RIM.ST.native));
const prefs = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; const p = w.webContents.getLastWebPreferences(); return { ci: p.contextIsolation, ni: p.nodeIntegration, sb: p.sandbox, wv: p.webviewTag, ws: p.webSecurity }; });
ok('webPreferences: contextIsolation, sandbox, webSecurity on; nodeIntegration, webview off', prefs.ci === true && prefs.sb === true && prefs.ws !== false && !prefs.ni && !prefs.wv, JSON.stringify(prefs));
ok('the same CSP is sent as a header and as the meta tag', await win.evaluate(async () => { const r = await fetch('index.html'); const h = r.headers.get('content-security-policy'); const m = document.querySelector('meta[http-equiv="Content-Security-Policy"]').content; return !!h && h === m && /script-src 'self'/.test(h); }));
ok('app files outside www/ are not served', await win.evaluate(async () => (await fetch('../main.cjs').catch(() => ({ status: 0 }))).status !== 200 && (await fetch('/%2e%2e/package.json').catch(() => ({ status: 0 }))).status !== 200));
ok('About page names Electron, not Capacitor', await (async () => { await win.evaluate(() => { location.hash = '#/about'; }); await hashIs(win, /#\/about/); const t = await text(win); return /Electron/.test(t) && !/Capacitor/.test(t) && new RegExp('Version ' + RIMV()).test(t); function RIMV() { return pkg.version.replace(/\./g, '\\.'); } })());
await shot(win, '01-home-about');

/* ---------- 2. browse and search ---------- */
await win.evaluate(() => { location.hash = '#/maps'; }); await hashIs(win, /#\/maps/);
await win.click('#screen .row:has-text("U.S. Army Map Service")'); await hashIs(win, /#\/(src|series)\//);
ok('browse: AMS collection opens', /NG 45|NH 45|304|Series U502/.test(await text(win)));
await win.click('#tabs a[data-tab=stations]'); await hashIs(win, /#\/stations/);
ok('browse: stations tab', /station/i.test(await text(win)));
await win.fill('#q', 'Siliguri'); await hashIs(win, /#\/search/); await settle(win);
ok('search: Siliguri found', /Siliguri/.test(await text(win)));
await win.fill('#q', '78 B/5'); await settle(win);
ok('search: sheet number 78 B/5 found', /78 B\/5/.test(await text(win)));
await shot(win, '02-search');

/* ---------- 3. place page with Wikipedia ---------- */
const sil = await win.evaluate(() => RIM.D.places.find(p => p.name === 'Siliguri' && p.kind === 'town').i);
await win.evaluate(i => { location.hash = '#/place/' + i; }, sil); await hashIs(win, /#\/place\//);
await win.waitForSelector('#wiki[data-status]', { timeout: 20000 });
ok('place page: Wikipedia summary, picture and link', /Siliguri mock extract paragraph/.test(await text(win, '#wiki')) && !!(await win.$('#wiki img')) && !!(await win.$('#wiki a[href="https://en.wikipedia.org/wiki/Siliguri"]')));
ok('place page: covering sheets listed', /Old sheets covering this place \(\d+\)/.test(await text(win)));
await settle(win, 600); await shot(win, '03-place-siliguri');

/* ---------- 4. external links ---------- */
const before = (await mainGet(app, '__rimOpened')).length;
await win.$eval('#wiki a[href="https://en.wikipedia.org/wiki/Siliguri"]', a => a.click()); await settle(win, 600);   // a real user click; Playwright's click() would wait for the cancelled navigation
let opened = await mainGet(app, '__rimOpened');
ok('external link: https Wikipedia goes to the system browser, the app stays put', opened.length === before + 1 && opened.at(-1) === 'https://en.wikipedia.org/wiki/Siliguri' && /^rim:\/\/app\//.test(win.url()));
await win.evaluate(() => { window.open('https://evil.example/popup'); window.open('http://en.wikipedia.org/wiki/x'); });
await win.evaluate(() => { const a = document.createElement('a'); a.href = 'file:///etc/passwd'; document.body.appendChild(a); a.click(); a.remove(); });
await win.evaluate(() => { try { location.href = 'https://evil.example/nav'; } catch (e) {} }); await settle(win, 800);
const blocked = await mainGet(app, '__rimBlocked'); opened = await mainGet(app, '__rimOpened');
const nWin = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
ok('blocked: popups, http, unknown hosts and file: never open anywhere', blocked.includes('https://evil.example/popup') && blocked.includes('http://en.wikipedia.org/wiki/x') && blocked.includes('https://evil.example/nav') &&
  !opened.some(u => /evil|^http:|^file:/.test(u)) && nWin === 1 && /^rim:\/\/app\//.test(win.url()), JSON.stringify(blocked));

/* ---------- 5. the bridge refuses bad requests ---------- */
const refusals = await win.evaluate(async () => { const out = []; const t = async f => { try { await f(); out.push('allowed'); } catch (e) { out.push(e.message); } };
  await t(() => RIM_DESKTOP.download('https://evil.example/x.jpg', 'DATA', 'sheets/s_1.jpg'));
  await t(() => RIM_DESKTOP.download('http://zenodo.org/x.jpg', 'DATA', 'sheets/s_1.jpg'));
  await t(() => RIM_DESKTOP.download('https://zenodo.org/x.jpg', 'DATA', 'sheets/../../../.bashrc'));
  await t(() => RIM_DESKTOP.remove('DATA', '../Preferences'));
  await t(() => RIM_DESKTOP.stat('HOME', 'sheets/s_1.jpg'));
  await t(() => RIM_DESKTOP.download('https://zenodo.org/redirect-away.jpg', 'DATA', 'sheets/s_1.jpg'));
  return out; });
ok('bridge: other hosts, http, traversal, unknown folders and off-list redirects refused', refusals.every(m => m !== 'allowed') && /zenodo\.org and maps\.lib\.utexas\.edu/.test(refusals[0]) && /bad file name/.test(refusals[2]) && /redirect/.test(refusals[5]), JSON.stringify(refusals));

/* ---------- 6. saving a sheet (fixture server) ---------- */
const sid = 'ams:nc-43-03';
await win.evaluate(id => { location.hash = '#/sheet/' + encodeURIComponent(id); }, sid); await hashIs(win, /#\/sheet\//);
await win.click('#saveBtn'); await win.waitForFunction(() => /Saved offline/.test(document.querySelector('#saveBtn').textContent), null, { timeout: 30000 });
const saved = await win.evaluate(id => RIM.ST.downloads()[id], sid);
const file = path.join(userData, 'sheets', saved.f);
ok('save: file written to userData/sheets with the right bytes', fs.existsSync(file) && fs.statSync(file).size === BIG.length && saved.bytes === BIG.length);
ok('save: downloaded by the main process with the app User-Agent', hits.some(h => h.url === '/maps/ams/india/nc-43-03.jpg' && h.ua === UA), JSON.stringify(hits.at(-1)));
ok('save: no partial files left behind', !fs.readdirSync(path.join(userData, 'sheets')).some(f => f.endsWith('.part')));
await win.evaluate(() => { location.hash = '#/sheet/' + encodeURIComponent('ams:nc-43-04'); }); await hashIs(win, /#\/sheet\//);
await win.click('#saveBtn'); await win.waitForFunction(() => !document.querySelector('#saveBtn').disabled, null, { timeout: 30000 }); await settle(win);
ok('save: a bot-check page is rejected and not kept', !(await win.evaluate(() => RIM.ST.isDownloaded('ams:nc-43-04'))) && /not a JPEG/.test(await win.textContent('#toast')) && fs.readdirSync(path.join(userData, 'sheets')).length === 1, await win.textContent('#toast'));
await win.evaluate(id => { location.hash = '#/view/' + encodeURIComponent(id); }, sid);
await win.waitForFunction(() => /x/.test(document.body.dataset.viewer || ''), null, { timeout: 20000 });
ok('viewer: the saved scan opens from rim://app/_files/', await win.evaluate(() => [...document.querySelectorAll('#vMap img')].some(i => /^(rim:\/\/app\/_files\/sheets\/|blob:)/.test(i.src))), await win.evaluate(() => document.body.dataset.viewer));
await settle(win, 500); await shot(win, '04-viewer-saved');
const fileErr = win.errs.filter(e => /Not allowed to load local resource: file:/.test(e));
ok('file: links are refused by Chromium itself', fileErr.length >= 1);
ok('no other page errors so far', win.errs.length === fileErr.length, win.errs.join(' | '));

/* ---------- 7. near me: no location service → type a place ---------- */
await win.evaluate(() => { location.hash = '#/maps'; }); await hashIs(win, /#\/maps/);
await win.evaluate(() => { const t = document.querySelector('#toast'); t.classList.add('hidden'); t.textContent = ''; });
await win.click('#btnNear'); await win.waitForFunction(() => /location/i.test(document.querySelector('#toast').textContent) || /#\/at\//.test(location.hash), null, { timeout: 25000 });
const nearOk = await win.evaluate(() => /#\/at\/-?\d+\.\d{2},-?\d+\.\d{2}$/.test(location.hash) || (/Type a place/.test(document.querySelector('#toast').textContent) && document.activeElement && document.activeElement.id === 'q'));
ok('near me: approximate fix, or a graceful "type a place" fallback with the search box focused', nearOk, await win.textContent('#toast'));

/* ---------- 8. offline restart ---------- */
await app.close();
srv.close();
({ app, win } = await launch());
await app.evaluate(({ session }) => session.defaultSession.enableNetworkEmulation({ offline: true }));
await win.reload(); await win.waitForSelector('body[data-ready]');
await win.evaluate(() => { location.hash = '#/saved'; }); await hashIs(win, /#\/saved/);
ok('offline: saved sheet still listed after a restart', /NC 43-3/.test(await text(win)) && /1 sheet/.test(await text(win)));
await win.evaluate(id => { location.hash = '#/view/' + encodeURIComponent(id); }, sid);
await win.waitForFunction(() => /x/.test(document.body.dataset.viewer || ''), null, { timeout: 20000 }).catch(() => {});
ok('offline: saved scan opens with no network', /\d+x\d+/.test(await win.evaluate(() => document.body.dataset.viewer || '')));
await win.evaluate(() => { location.hash = '#/sheet/' + encodeURIComponent('soi:x'); location.hash = '#/maps'; });
ok('offline: no page errors', win.errs.length === 0, win.errs.join(' | '));
await app.evaluate(({ session }) => session.defaultSession.disableNetworkEmulation());

/* ---------- 9. live Wikipedia (skipped with NO_LIVE=1) ---------- */
if (!process.env.NO_LIVE) {
  await win.evaluate(i => { localStorage.removeItem('rim.wiki'); location.hash = '#/place/' + i; }, sil); await hashIs(win, /#\/place\//);
  await win.waitForSelector('#wiki[data-status]', { timeout: 30000 });
  const t = await text(win, '#wiki');
  ok('live Wikipedia: real Siliguri summary loads in the desktop app', /Siliguri/.test(t) && /West Bengal|Darjeeling|city/i.test(t), t.slice(0, 80));
} else console.log('SKIP live Wikipedia (NO_LIVE=1)');
await app.close();
fs.rmSync(exeDir, { recursive: true, force: true });
done();
