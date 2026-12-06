// Linux desktop build: validation rules (desktop/policy.cjs), the store.js desktop adapter and the Electron security settings.
// No Electron needed. Run: node test/desktop-policy.test.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import vm from 'node:vm'; import { createRequire } from 'node:module';
import { ok, done } from './_t.mjs';
const require = createRequire(import.meta.url);
const P = require('../desktop/policy.cjs');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));

/* ---------- download and external-link allowlists ---------- */
ok('downloads: UT Austin and Zenodo over https', P.isDownloadUrl('https://maps.lib.utexas.edu/maps/ams/india/nc-43-03.jpg') && P.isDownloadUrl('https://zenodo.org/records/8388423/files/10%20A%20Ahwaz%20%281941%29.jpg?download=1'));
ok('downloads: http, other hosts, look-alikes, credentials and odd ports refused',
  ['http://zenodo.org/x.jpg', 'https://evil.example/x.jpg', 'https://zenodo.org.evil.example/x.jpg', 'https://evilzenodo.org/x.jpg', 'https://user:pw@zenodo.org/x.jpg',
   'https://zenodo.org:8443/x.jpg', 'file:///etc/passwd', 'javascript:alert(1)', '', null, 42].every(u => !P.isDownloadUrl(u)));
ok('every catalogue scan URL is downloadable', (() => { const c = JSON.parse(fs.readFileSync('www/data/catalog.json', 'utf8')); return c.sheets.every(s => P.isDownloadUrl(s.u)); })());
ok('external links: https Wikipedia, GitHub, OSM, Zenodo allowed', ['https://en.wikipedia.org/wiki/Siliguri', 'https://bn.wikipedia.org/wiki/x', 'https://github.com/AeroGChronos/Retro-Maps',
  'https://www.openstreetmap.org/copyright', 'https://zenodo.org/records/14027144', 'https://www.geonames.org/', 'https://www.electronjs.org'].every(P.isExternalUrl));
ok('external links: http, unknown hosts, file:, javascript:, data:, look-alikes blocked', ['http://en.wikipedia.org/wiki/x', 'https://evil.example/', 'file:///etc/passwd', 'javascript:alert(1)',
  'data:text/html,hi', 'https://wikipedia.org.evil.example/', 'https://notgithub.com/', 'smb://host/share', 'https://u:p@github.com/'].every(u => !P.isExternalUrl(u)));
ok('app origin recognised, nothing else', P.isAppUrl('rim://app/index.html') && !P.isAppUrl('rim://other/index.html') && !P.isAppUrl('https://app/') && !P.isAppUrl('file:///index.html'));

/* ---------- file names and paths from the renderer ---------- */
const fname = (() => { const ctx = {localStorage: {getItem: () => null, setItem() {}}, fetch: async () => ({}), console}; ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('www/js/store.js', 'utf8'), ctx); return ctx.RIM_STORE.fname; })();
const ids = ['ams:nc-43-03', 'soi:10 A Ahwaz (1941)', 'soi:78 B/5 ]:(x) ..\\..//etc', '../../.bashrc', 'a'.repeat(300)];
ok('every store.js file name passes the main-process check', ids.every(id => P.checkTarget('DATA', 'sheets/' + fname(id)) && P.checkTarget('CACHE', 'view/' + fname(id))));
ok('traversal, wrong folders and other names refused', [['DATA', 'sheets/../x.jpg'], ['DATA', 'sheets/s_1/../../x.jpg'], ['DATA', 'view/s_ab.jpg'], ['CACHE', 'sheets/s_ab.jpg'],
  ['DATA', '/etc/passwd'], ['DATA', 'sheets/s_ab.jpg/'], ['DATA', 'sheets/s_ab.png'], ['DOCUMENTS', 'sheets/s_ab.jpg'], ['__proto__', 'sheets/s_ab.jpg'], ['DATA', 'sheets/s_ab\u0000.jpg'], ['DATA', 42]]
  .every(([d, p]) => P.checkTarget(d, p) === null));
ok('saved sheets live in userData/sheets', P.checkTarget('DATA', 'sheets/s_ab12_x.jpg').dir === 'sheets');
ok('file URLs round-trip', P.fileUrl('DATA', 'sheets/s_ab12_x.jpg') === 'rim://app/_files/sheets/s_ab12_x.jpg' && P.fileFromUrlPath('/_files/sheets/s_ab12_x.jpg').name === 's_ab12_x.jpg' && P.fileFromUrlPath('/_files/sheets/..%2Fx.jpg') === null);
ok('static paths: no traversal or dot files', P.staticPath('/') === 'index.html' && P.staticPath('/js/app.js') === 'js/app.js' &&
  [ '/../main.cjs', '/js/../../x', '/%2e%2e/x', '/.git/config', '/js/.hidden', '/a\\b', '/%00', '/%E0%A4%A'].every(p => P.staticPath(p) === null));
ok('JPEG checks: start and end markers', P.isJpegHead(Buffer.from([0xFF, 0xD8, 0xFF])) && !P.isJpegHead(Buffer.from('<ht')) && P.hasJpegEnd(Buffer.from([1, 0xFF, 0xD9, 0])) && !P.hasJpegEnd(Buffer.from([1, 2, 3])));
ok('desktop User-Agent matches the store.js format', P.userAgent(pkg.version) === `RetroIndiaMaps/${pkg.version} (Linux; open-source historical map viewer; +https://github.com/AeroGChronos/Retro-Maps)`);
ok('Windows User-Agent says Windows', P.userAgent(pkg.version, 'win32') === `RetroIndiaMaps/${pkg.version} (Windows; open-source historical map viewer; +https://github.com/AeroGChronos/Retro-Maps)` && P.platformLabel('freebsd') === 'Linux');

/* ---------- Windows portable data folder ---------- */
{ const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-portable-'));
  const got = P.portableDataDir(tmp, fs, path);
  ok('portable: a writable folder next to the .exe gets RetroIndiaMaps-data', got === path.join(tmp, 'RetroIndiaMaps-data') && fs.statSync(got).isDirectory() && !fs.existsSync(path.join(got, '.write-test')));
  fs.writeFileSync(path.join(got, 'keep.txt'), 'x');
  ok('portable: an existing data folder is reused as is', P.portableDataDir(tmp, fs, path) === got && fs.existsSync(path.join(got, 'keep.txt')));
  const ro = path.join(tmp, 'readonly'); fs.mkdirSync(ro); fs.chmodSync(ro, 0o555);
  const canWrite = (() => { try { fs.writeFileSync(path.join(ro, 'x'), ''); fs.unlinkSync(path.join(ro, 'x')); return true; } catch (e) { return false; } })();
  if (!canWrite) ok('portable: a read-only folder falls back to the normal data folder (null)', P.portableDataDir(ro, fs, path) === null);
  else console.log('SKIP read-only folder check (this account can write anywhere)');
  const fakeFs = { mkdirSync() {}, writeFileSync() { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); }, unlinkSync() {} };
  ok('portable: a folder that refuses writes (e.g. ACLs on Windows) falls back (null)', P.portableDataDir('C:\\Apps', fakeFs, path.win32) === null);
  ok('portable: no PORTABLE_EXECUTABLE_DIR means no portable folder', P.portableDataDir('', fs, path) === null && P.portableDataDir(undefined, fs, path) === null);
  fs.chmodSync(ro, 0o755); fs.rmSync(tmp, { recursive: true, force: true }); }
ok('main.cjs uses the portable folder only from PORTABLE_EXECUTABLE_DIR (or a dev-only test variable), before anything else',
  (() => { const m = fs.readFileSync('desktop/main.cjs', 'utf8'); const i = m.indexOf("app.setPath('userData', PORTABLE_DATA_DIR)"), j = m.indexOf('app.whenReady'); return i > 0 && i < j && /process\.env\.PORTABLE_EXECUTABLE_DIR \|\| \(DEV && process\.env\.RIM_TEST_PORTABLE_DIR\)/.test(m); })());

/* ---------- store.js with the desktop bridge (what desktop/preload.cjs exposes) ---------- */
function loadStore(bridge) {
  const m = new Map();
  const ctx = {localStorage: {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}, console, Blob, Uint8Array, URL, Promise, setTimeout, clearTimeout};
  ctx.window = ctx; ctx.RIM_DESKTOP = bridge;
  ctx.fetch = async u => { const f = bridge.files.get(String(u).replace('rim://app/_files/', '')); if (!f) return {ok: false, status: 404}; return {ok: true, blob: async () => new Blob([f])}; };
  ctx.navigator = {geolocation: {getCurrentPosition: (res, rej) => rej({code: 2})}};
  vm.createContext(ctx); vm.runInContext(fs.readFileSync('www/js/store.js', 'utf8'), ctx); return ctx.RIM_STORE;
}
function bridge(kind = 'jpeg') {
  const files = new Map(), calls = []; let prog = new Set();
  const body = () => { const b = new Uint8Array(250000); if (kind === 'html') b.set(Buffer.from('<!doctype html>bot check')); else { b.set([0xFF, 0xD8, 0xFF]); if (kind === 'jpeg') b.set([0xFF, 0xD9], b.length - 2); } return b; };
  return { files, calls, platform: 'linux',
    async download(url, d, p) { calls.push(['download', url, d, p]); if (!P.checkTarget(d, p) || !P.isDownloadUrl(url)) throw new Error('bad file name'); for (const f of prog) f({url, bytes: 125000, contentLength: 250000}); files.set(p, body()); return {size: 250000}; },
    async stat(d, p) { calls.push(['stat', d, p]); const f = files.get(p); if (!f) throw new Error('File does not exist'); return {size: f.length}; },
    async remove(d, p) { calls.push(['remove', d, p]); files.delete(p); return true; },
    async fileUrl(d, p) { return P.fileUrl(d, p); },
    onProgress(cb) { prog.add(cb); return () => prog.delete(cb); } };
}
const sheet = {id: 'ams:nc-43-03', u: 'https://maps.lib.utexas.edu/maps/ams/india/nc-43-03.jpg', no: 'NC 43-3', name: 'Calicut', y: 1955, src: 'ams'};
{ const b = bridge(), S = loadStore(b);
  ok('desktop: store reports native + desktop, Linux User-Agent', S.native && S.desktop && S.platform === 'Linux' && S.APP_UA.includes('(Linux;'));
  const seen = []; const rec = await S.download(sheet, (got, tot) => seen.push([got, tot]));
  const name = S.fname(sheet.id);
  ok('desktop: save goes through the bridge into sheets/', b.calls.some(c => c[0] === 'download' && c[2] === 'DATA' && c[3] === 'sheets/' + name) && rec.bytes === 250000);
  ok('desktop: progress events reach the page', seen.length === 1 && seen[0][0] === 125000 && seen[0][1] === 250000);
  ok('desktop: saved sheet loads from rim://app/_files/', (await S.localUrl(sheet.id)) === 'rim://app/_files/sheets/' + name);
  const v = await S.fetchTemp(Object.assign({}, sheet, {id: 'ams:x'}));
  ok('desktop: viewing without saving uses the view cache', /^rim:\/\/app\/_files\/view\/s_[0-9a-f]+_ams_x\.jpg$/.test(v));
  await S.remove(sheet.id);
  ok('desktop: delete removes the file and the record', !S.isDownloaded(sheet.id) && !b.files.has('sheets/' + name));
  let geo = ''; try { await S.plugin('Geolocation').getCurrentPosition({timeout: 20000}); } catch (e) { geo = e.message; }
  ok('desktop: geolocation failure is reported as unavailable (app.js then suggests typing a place)', geo === 'position unavailable');
  ok('desktop: no Capacitor-only plugins', S.plugin('App') === null && S.plugin('CapacitorHttp') === null); }
{ const b = bridge(); b.platform = 'win32'; const S = loadStore(b);
  ok('desktop on Windows: store reports Windows in the User-Agent', S.platform === 'Windows' && S.APP_UA.includes('(Windows;')); }
{ const b = bridge('html'), S = loadStore(b); let err = '';
  try { await S.download(sheet); } catch (e) { err = e.message; }
  ok('desktop: a bot-check page saved as .jpg is rejected and deleted', /not a JPEG/.test(err) && !b.files.size && !S.isDownloaded(sheet.id), err); }
{ const b = bridge('truncated'), S = loadStore(b); let err = '';
  try { await S.download(sheet); } catch (e) { err = e.message; }
  ok('desktop: a truncated JPEG is rejected', /incomplete/.test(err) && !b.files.size, err); }

/* ---------- Electron settings (static checks on the source) ---------- */
const main = fs.readFileSync('desktop/main.cjs', 'utf8'), pre = fs.readFileSync('desktop/preload.cjs', 'utf8');
ok('renderer: contextIsolation on, nodeIntegration off, sandbox on, no webview', /contextIsolation: true/.test(main) && /nodeIntegration: false/.test(main) && /sandbox: true/.test(main) && /webviewTag: false/.test(main) && /app\.enableSandbox\(\)/.test(main));
ok('no remote module, no insecure flags', !/enableRemoteModule|@electron\/remote|webSecurity: false|allowRunningInsecureContent: true|--no-sandbox|disable-web-security/.test(main + pre));
ok('navigation and new windows are blocked', /setWindowOpenHandler\([^]*action: 'deny'/.test(main) && /'will-navigate'/.test(main) && /'will-redirect'/.test(main) && /will-attach-webview/.test(main));
ok('external links only through the https allowlist', /function openExternal[^]*isExternalUrl/.test(main) && (main.match(/shell\.openExternal/g) || []).length === 1);
ok('every IPC handler checks the sender and the arguments', (main.match(/ipcMain\.handle\(/g) || []).length === 4 && (main.match(/ipcMain\.handle\('[^']+', guard\(/g) || []).length === 4 && /isDownloadUrl\(arg\.url\)/.test(main));
ok('permissions: geolocation only', /perm === 'geolocation' && P\.isAppUrl/.test(main));
ok('preload exposes only the small API', /exposeInMainWorld\('RIM_DESKTOP'/.test(pre) && !/ipcRenderer\s*[,}]\s*\)/.test(pre.replace(/require\('electron'\)/, '')) && !/exposeInMainWorld\('(ipcRenderer|electron|require)/.test(pre));
ok('test hooks only when unpackaged', /const TEST = DEV && process\.env\.RIM_TEST === '1'/.test(main) && /const DEV = !app\.isPackaged/.test(main));
ok('same CSP as index.html', /http-equiv="Content-Security-Policy"/.test(main) && /'content-security-policy': CSP/.test(main));
const ebc = require('../desktop/electron-builder.config.cjs');
ok('package: productName, AppImage + deb, Education;Geography', ebc.productName === 'Retro India Maps' && JSON.stringify(ebc.linux.target).includes('AppImage') && JSON.stringify(ebc.linux.target).includes('deb') && ebc.linux.category === 'Education;Geography');
ok('package: Electron fuses lock down run-as-node, NODE_OPTIONS, inspect flags and file://', ebc.electronFuses && ebc.electronFuses.runAsNode === false && ebc.electronFuses.enableNodeOptionsEnvironmentVariable === false && ebc.electronFuses.enableNodeCliInspectArguments === false && ebc.electronFuses.onlyLoadAppFromAsar === true && ebc.electronFuses.grantFileProtocolExtraPrivileges === false);
ok('package: Windows portable .exe (one file, no admin), icon and file name', JSON.stringify(ebc.win.target) === JSON.stringify([{ target: 'portable', arch: ['x64', 'arm64'] }]) && ebc.portable.requestExecutionLevel === 'user' && /portable-\$\{arch\}\.exe$/.test(ebc.portable.artifactName) && fs.existsSync(ebc.win.icon));
ok('package: Electron pinned to the installed version', ebc.electronVersion === pkg.devDependencies.electron && /^\d+\.\d+\.\d+$/.test(ebc.electronVersion));
ok('desktop version comes from package.json (stage.mjs)', /version: pkg\.version/.test(fs.readFileSync('desktop/stage.mjs', 'utf8')) && pkg.main === 'desktop/main.cjs');
done();
