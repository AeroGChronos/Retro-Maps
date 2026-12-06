// Smoke-test a *packaged* desktop build and take screenshots: launch it, drive it over the DevTools protocol
// (Chromium's --remote-debugging-port; Playwright's _electron driver can't attach because the Node inspect fuse is off),
// browse, open a place with live Wikipedia, save one real scan, and open it in the viewer.
// Linux:   xvfb-run -a -s "-screen 0 1280x900x24" node tools/packaged_smoke.mjs desktop/dist/RetroIndiaMaps-<v>-x86_64.AppImage docs/screens-linux
// Windows: node tools/packaged_smoke.mjs desktop\dist\RetroIndiaMaps-<v>-portable-x64.exe screens-windows
// The Windows portable build must keep its data in RetroIndiaMaps-data next to the .exe; that is checked.
// Uses the live network (OpenStreetMap tiles, Wikipedia, one scan from UT Austin or Zenodo). Exits non-zero on any failure.
import { chromium } from 'playwright'; import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [bin, out = 'screens-packaged'] = process.argv.slice(2);
if (!bin) { console.error('usage: node tools/packaged_smoke.mjs <AppImage or portable .exe> [screens-dir]'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const WIN = process.platform === 'win32', exe = path.resolve(bin);
const results = []; const ok = (name, cond, info = '') => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
let dataDir, env = { ...process.env }, args = ['--remote-debugging-port=9334'], cfg = null;
if (WIN) {
  dataDir = path.join(path.dirname(exe), 'RetroIndiaMaps-data');
  fs.rmSync(dataDir, { recursive: true, force: true });
} else {
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-packaged-'));
  env.XDG_CONFIG_HOME = cfg; env.APPIMAGE_EXTRACT_AND_RUN = '1';
  args.unshift('--appimage-extract-and-run');
  dataDir = path.join(cfg, 'Retro India Maps');
}
const proc = spawn(exe, args, { env, stdio: ['ignore', 'ignore', 'pipe'], detached: !WIN });
let log = ''; proc.stderr.on('data', d => { log += d; });
const stop = () => {
  try { if (WIN) execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(-proc.pid, 'SIGTERM'); } catch (e) {}
};
const finish = code => { stop(); setTimeout(() => { if (cfg) fs.rmSync(cfg, { recursive: true, force: true }); process.exit(code); }, 2000); };
let browser;
for (let i = 0; i < 180 && !browser; i++) { await new Promise(r => setTimeout(r, 500)); browser = await chromium.connectOverCDP('http://127.0.0.1:9334').catch(() => null); }
if (!browser) { console.error('could not connect to the app\n' + log.slice(-2000)); finish(1); }
else try {
  let page;
  for (let i = 0; i < 40 && !page; i++) { page = browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('rim://')); if (!page) await new Promise(r => setTimeout(r, 500)); }
  page.on('dialog', d => d.accept());
  await page.waitForSelector('body[data-ready]', { timeout: 60000 });
  const info = await page.evaluate(() => ({ url: location.href, ua: navigator.userAgent, desktop: RIM.ST.desktop, platform: RIM.ST.platform, appUA: RIM.ST.APP_UA, version: RIM.ST.VERSION,
    node: typeof require !== 'undefined' || typeof process !== 'undefined', size: [innerWidth, innerHeight] }));
  console.log(JSON.stringify(info));
  ok('packaged app starts on rim://app/ as the desktop build', info.url.startsWith('rim://app/index.html') && info.desktop && info.platform === (WIN ? 'Windows' : 'Linux'));
  ok('no Node.js in the page', !info.node);
  const go = async h => { await page.evaluate(x => { location.hash = x; }, h); await page.waitForFunction(x => document.body.dataset.at === x, h, { timeout: 20000 }); };
  await go('#/maps'); await page.waitForTimeout(500);
  ok('home lists the collections', /Survey of India/.test(await page.textContent('#screen')) && /Army Map Service/.test(await page.textContent('#screen')));
  await page.screenshot({ path: path.join(out, '01-home.png') });
  await page.fill('#q', 'Kishanganj'); await page.waitForTimeout(600);
  ok('search works', /Kishanganj/.test(await page.textContent('#screen')));
  const sil = await page.evaluate(() => RIM.D.places.find(p => p.name === 'Siliguri' && p.kind === 'town').i);
  await go('#/place/' + sil);
  await page.waitForSelector('#wiki[data-status]', { timeout: 40000 }); await page.waitForTimeout(3000);
  const wiki = (await page.textContent('#wiki')).replace(/\s+/g, ' ');
  ok('place page with live Wikipedia', /Siliguri/.test(wiki) && /West Bengal/.test(wiki), wiki.slice(0, 90));
  await page.screenshot({ path: path.join(out, '02-place.png') });
  let saved = null, sid = null;
  for (const pick of ['ams', 'zenodo']) {   // a UT Austin sheet first, then a small Zenodo one if that host refuses this network
    sid = await page.evaluate(k => RIM.D.sheets.find(s => k === 'ams' ? s.src === 'ams' && s.no === 'NG 45-7' : s.src !== 'ams' && s.mb && s.mb < 3).id, pick);
    await go('#/sheet/' + encodeURIComponent(sid));
    await page.click('#saveBtn');
    await page.waitForFunction(() => /Saved offline/.test(document.querySelector('#saveBtn').textContent) || (!document.querySelector('#saveBtn').disabled && /fail|could not|rejected|HTTP/i.test(document.querySelector('#toast').textContent)), null, { timeout: 240000 });
    saved = await page.evaluate(id => RIM.ST.downloads()[id] || null, sid);
    console.log('save', sid, '->', JSON.stringify(saved), '|', await page.textContent('#toast'));
    if (saved) break;
  }
  const sheetsDir = path.join(dataDir, 'sheets');
  const files = fs.existsSync(sheetsDir) ? fs.readdirSync(sheetsDir).map(f => [f, fs.statSync(path.join(sheetsDir, f)).size]) : [];
  ok('a real scan was saved into ' + sheetsDir, !!saved && files.some(([f, n]) => f === saved.f && n === saved.bytes), JSON.stringify(files));
  if (WIN) ok('portable: data folder next to the .exe holds the app data (Local Storage too)', fs.existsSync(path.join(dataDir, 'Local Storage')), fs.existsSync(dataDir) ? fs.readdirSync(dataDir).join(', ') : 'missing');
  if (saved) {
    await go('#/view/' + encodeURIComponent(sid));
    await page.waitForFunction(() => /\d+x\d+/.test(document.body.dataset.viewer || ''), null, { timeout: 90000 });
    await page.evaluate(() => document.querySelector('#toast').classList.add('hidden')); await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(out, '03-viewer.png') });
    ok('saved scan opens in the viewer', true, await page.textContent('#vMsg'));
  }
  const opened = await page.evaluate(() => { const w = window.open('https://evil.example/'); return w === null; });
  ok('window.open is refused', opened);
  await browser.close().catch(() => {});
  const f = results.filter(x => !x).length; console.log(f ? `${f} FAILED of ${results.length}` : `ALL ${results.length} PASSED`);
  finish(f ? 1 : 0);
} catch (e) { console.error(e); finish(1); }
