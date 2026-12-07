// Smoke-test a *packaged* desktop build (Tauri) and take screenshots: launch it, browse, open a place with live Wikipedia,
// save one real scan, and open it in the viewer.
// Linux:   xvfb-run -a -s "-screen 0 1280x900x24" node tools/packaged_smoke.mjs "desktop/target/release/bundle/appimage/<name>.AppImage" docs/screens-linux
//          (needs tauri-driver and WebKitWebDriver: cargo install tauri-driver; apt install webkit2gtk-driver)
// Windows: node tools/packaged_smoke.mjs RetroIndiaMaps-<v>-portable-x64.exe screens-windows   (driven over WebView2's DevTools port)
// The Windows portable build must keep its data in RetroIndiaMaps-data next to the .exe; that is checked.
// Uses the live network (OpenStreetMap tiles, Wikipedia, one scan from UT Austin or Zenodo). Exits non-zero on any failure.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { launch, sleep } from '../test/_desktop_driver.mjs';
const [bin, out = 'screens-packaged'] = process.argv.slice(2);
if (!bin) { console.error('usage: node tools/packaged_smoke.mjs <AppImage, binary or portable .exe> [screens-dir]'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const WIN = process.platform === 'win32', exe = path.resolve(bin);
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const results = []; const ok = (name, cond, info = '') => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
let dataDir, env = { ...process.env }, tmp = null;
if (WIN) {
  dataDir = path.join(path.dirname(exe), 'RetroIndiaMaps-data');
  fs.rmSync(dataDir, { recursive: true, force: true });
} else {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-packaged-'));
  env.XDG_DATA_HOME = tmp; env.XDG_CONFIG_HOME = tmp; env.XDG_CACHE_HOME = tmp; env.APPIMAGE_EXTRACT_AND_RUN = '1';
  dataDir = path.join(tmp, 'com.aerogenin.retroindiamaps');
}
let d, code = 1;
try {
  d = await launch(exe, { env });
  const info = await d.eval(() => ({ url: location.href, ua: navigator.userAgent, desktop: RIM.ST.desktop, platform: RIM.ST.platform, appUA: RIM.ST.APP_UA, version: RIM.ST.VERSION,
    node: typeof require !== 'undefined' || typeof process !== 'undefined', size: [innerWidth, innerHeight] }));
  console.log(JSON.stringify(info));
  ok('packaged app starts on the app origin as the desktop build, version ' + pkg.version, /^(tauri:\/\/localhost\/|https?:\/\/tauri\.localhost\/)/.test(info.url) && info.desktop && info.platform === (WIN ? 'Windows' : 'Linux') && info.version === pkg.version);
  ok('no Node.js in the page', !info.node);
  ok('test hooks are off in the release build', await d.eval(() => !window.__rimMock) && !fs.existsSync(path.join(dataDir, 'test-opened.log')));
  await d.go('#/maps'); await sleep(500);
  ok('home lists the collections', /Survey of India/.test(await d.text()) && /Army Map Service/.test(await d.text()));
  await d.shot(path.join(out, '01-home.png'));
  await d.fill('#q', 'Kishanganj'); await sleep(800);
  ok('search works', /Kishanganj/.test(await d.text()));
  const sil = await d.eval(() => RIM.D.places.find(p => p.name === 'Siliguri' && p.kind === 'town').i);
  await d.go('#/place/' + sil);
  await d.waitFor(() => !!document.querySelector('#wiki[data-status]'), null, 40000); await sleep(3000);
  const wiki = (await d.text('#wiki')).replace(/\s+/g, ' ');
  ok('place page with live Wikipedia', /Siliguri/.test(wiki) && /West Bengal/.test(wiki), wiki.slice(0, 90));
  await d.shot(path.join(out, '02-place.png'));
  let saved = null, sid = null;
  for (const pick of ['ams', 'zenodo']) {   // a UT Austin sheet first, then a small Zenodo one if that host refuses this network
    sid = await d.eval(k => RIM.D.sheets.find(s => k === 'ams' ? s.src === 'ams' && s.no === 'NG 45-7' : s.src !== 'ams' && s.mb && s.mb < 3).id, pick);
    await d.go('#/sheet/' + encodeURIComponent(sid));
    await d.click('#saveBtn'); await sleep(300);
    await d.waitFor(() => /Saved offline/.test(document.querySelector('#saveBtn').textContent) || (!document.querySelector('#saveBtn').disabled && /fail|could not|rejected|HTTP/i.test(document.querySelector('#toast').textContent)), null, 240000).catch(() => {});
    saved = await d.eval(id => RIM.ST.downloads()[id] || null, sid);
    console.log('save', sid, '->', JSON.stringify(saved), '|', await d.text('#toast'));
    if (saved) break;
  }
  const sheetsDir = path.join(dataDir, 'sheets');
  const files = fs.existsSync(sheetsDir) ? fs.readdirSync(sheetsDir).map(f => [f, fs.statSync(path.join(sheetsDir, f)).size]) : [];
  ok('a real scan was saved into ' + sheetsDir, !!saved && files.some(([f, n]) => f === saved.f && n === saved.bytes), JSON.stringify(files));
  ok('the webview keeps its data (localStorage) in the same data folder', fs.existsSync(path.join(dataDir, 'webview')) && fs.readdirSync(path.join(dataDir, 'webview')).length > 0, fs.existsSync(dataDir) ? fs.readdirSync(dataDir).join(', ') : 'missing');
  if (saved) {
    await d.go('#/view/' + encodeURIComponent(sid));
    await d.waitFor(() => /\d+x\d+/.test(document.body.dataset.viewer || ''), null, 90000);
    await d.eval(() => { document.querySelector('#toast').classList.add('hidden'); return true; }); await sleep(800);
    await d.shot(path.join(out, '03-viewer.png'));
    ok('saved scan opens in the viewer', true, await d.text('#vMsg'));
    await d.waitFor(() => [...document.querySelectorAll('#vMap img')].some(i => i.complete && i.naturalWidth === 256), null, 30000).catch(() => {});
    ok('viewer shows the scan as 256 px tiles (the page never loads the whole scan)', await d.eval(() => { const im = [...document.querySelectorAll('#vMap img')];
      return im.length > 0 && im.every(i => /\/tiles\/sheets\/s_[0-9a-z_]+\/\d+\/\d+_\d+\.jpg$/.test(i.src)) && im.some(i => i.naturalWidth === 256); }));
  }
  const popup = await d.eval(() => { const w = window.open('https://evil.example/'); return w === null || w === undefined; });
  ok('window.open is refused', popup && (await d.windows()) === 1);
  const f = results.filter(x => !x).length; console.log(f ? `${f} FAILED of ${results.length}` : `ALL ${results.length} PASSED`);
  code = f ? 1 : 0;
} catch (e) { console.error(e); }
if (d) await d.close();
if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
process.exit(code);
