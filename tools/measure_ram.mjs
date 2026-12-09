// Memory use of a packaged desktop build on Linux (run under xvfb): total PSS and RSS over the app's whole process tree
// (UI process plus its web/network/GPU/zygote helpers; the WebDriver/CDP tooling is excluded), at idle on the home screen
// after saving and opening 3 real UT Austin scans in the viewer one after another (the third stays open), and after
// closing the viewer.
// Usage: xvfb-run -a -s "-screen 0 1280x900x24" node tools/measure_ram.mjs tauri <AppImage|binary>
//        xvfb-run -a -s "-screen 0 1280x900x24" node tools/measure_ram.mjs electron <v1.1.3 AppImage>
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process';
import { launch, processTree, findPids, memory, sleep, killTree } from '../test/_desktop_driver.mjs';
const [kind, bin] = process.argv.slice(2);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-ram-'));
const env = { ...process.env, XDG_DATA_HOME: tmp, XDG_CONFIG_HOME: tmp, XDG_CACHE_HOME: tmp, APPIMAGE_EXTRACT_AND_RUN: '1' };
const before = new Set(findPids(/retro-india-maps$/));
let d, stopElectron = null;
if (kind === 'electron') {   // v1.1.3: drive it over Chromium's DevTools port, as tools/packaged_smoke.mjs did then
  const { chromium } = await import('playwright');
  const proc = spawn(path.resolve(bin), ['--appimage-extract-and-run', '--remote-debugging-port=9339'], { env, stdio: 'ignore', detached: true });
  let browser = null; for (let i = 0; i < 120 && !browser; i++) { await sleep(500); browser = await chromium.connectOverCDP('http://127.0.0.1:9339').catch(() => null); }
  let page = null; for (let i = 0; i < 60 && !page; i++) { page = browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('rim://')); if (!page) await sleep(500); }
  d = { eval: (fn, ...a) => page.evaluate(`(${fn}).apply(null, ${JSON.stringify(a)})`) };
  d.waitFor = async (fn, arg, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await d.eval(fn, arg).catch(() => false); if (v) return v; if (Date.now() > end) throw new Error('timeout'); await sleep(200); } };
  stopElectron = async () => { await browser.close().catch(() => {}); killTree(proc); };
  await d.waitFor(() => document.body && document.body.hasAttribute('data-ready'), null, 60000);
} else {
  d = await launch(path.resolve(bin), { env });
}
const go = async h => { await d.eval(x => { location.hash = x; }, h); await d.waitFor(x => document.body.dataset.at === location.hash && location.hash.startsWith(x), h.split('/').slice(0, 2).join('/'), 20000); };
// the app's UI process: a retro-india-maps process that is not a Chromium helper (--type=) and was not running before
const appPid = () => findPids(/retro-india-maps$/).filter(p => !before.has(p)).filter(p => !/--type=/.test(fs.readFileSync(`/proc/${p}/cmdline`, 'utf8'))).sort((a, b) => a - b)[0];
const measure = label => { const pids = processTree(appPid()); const m = memory(pids); console.log(JSON.stringify({ kind, label, pssMB: +m.pssMB.toFixed(1), rssMB: +m.rssMB.toFixed(1), processes: pids.length, detail: m.procs })); return m; };
await go('#/maps'); await sleep(15000);
const idle = measure('idle (home screen, 15 s after start)');
const ids = await d.eval(() => RIM.D.sheets.filter(s => s.src === 'ams' && /^NG 45-/.test(s.no)).slice(0, 3).map(s => s.id));
for (const id of ids) {
  await go('#/sheet/' + encodeURIComponent(id));
  await d.eval(() => { document.querySelector('#saveBtn').click(); return true; }); await sleep(300);
  await d.waitFor(() => /Saved offline/.test(document.querySelector('#saveBtn').textContent) || /fail/i.test(document.querySelector('#toast').textContent), null, 240000);
  await go('#/view/' + encodeURIComponent(id));
  await d.waitFor(() => /\d+x\d+/.test(document.body.dataset.viewer || ''), null, 90000);
  await sleep(3000);
}
await sleep(10000);
const three = measure('3 sheets saved and opened in the viewer one after another (third still open), 10 s settle');
// 1.3.1: the third sheet on satellite imagery (Tauri builds that have it), panned and zoomed a little
let overlay = null;
if (await d.eval(() => !!(window.RIM && RIM.canOverlay))) {
  await go('#/overlay/' + encodeURIComponent(ids[2]));
  await d.waitFor(() => !!document.body.dataset.overlay, null, 90000);
  await sleep(4000);
  for (const z of [1, 1, -1]) { await d.eval(k => { const m = RIM.map(); if (k > 0) m.zoomIn(); else m.zoomOut(); return true; }, z); await sleep(2500); }
  await d.eval(() => { RIM.map().panBy([300, 200]); return true; }); await sleep(10000);
  overlay = measure('third sheet "On satellite" (zoomed in twice, out once, panned), 10 s settle');
}
await go('#/maps'); await sleep(10000);
const closed = measure('viewer closed, back on the home screen, 10 s settle');
const saved = await d.eval(() => Object.values(RIM.ST.downloads()).map(r => r.no + ':' + r.bytes));
console.log(JSON.stringify({ kind, sheets: saved }));
fs.writeFileSync(path.join(process.env.RAM_OUT || '.', `ram-${kind}.json`), JSON.stringify({ kind, bin: path.basename(bin), idle: { pss: idle.pssMB, rss: idle.rssMB, procs: idle.procs }, three: { pss: three.pssMB, rss: three.rssMB, procs: three.procs }, overlay: overlay && { pss: overlay.pssMB, rss: overlay.rssMB, procs: overlay.procs }, closed: { pss: closed.pssMB, rss: closed.rssMB, procs: closed.procs }, sheets: saved }, null, 1));
if (stopElectron) await stopElectron(); else await d.close();
await sleep(1000); fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
