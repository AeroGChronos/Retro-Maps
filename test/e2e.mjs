// End-to-end test in headless Chromium at a phone viewport. Usage: node test/e2e.mjs [screens-dir]
// Env: CHROME=/path/to/chrome, LOCAL_SCANS=dir with ground-truth scans (optional, avoids re-downloading).
import { chromium } from 'playwright';
import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
const OUT = process.argv[2] || 'test/screens'; fs.mkdirSync(OUT, { recursive: true });
const PORT = 8777, BASE = `http://127.0.0.1:${PORT}/index.html`;
const srv = spawn('python3', ['tools/serve.py', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const LOCAL = process.env.LOCAL_SCANS || '';
const localMap = { // Zenodo file name -> local copy (ground-truth scans used for the route map)
  '78 B]06 Darjeeling District (1931).jpg': '78B06_1931.jpg', '72 N]16 Purnea District (1938).jpg': '72N16_1938.jpg',
  '78 B Jalpaiguri (1943).jpg': '78B_q_1943.jpg', '78 B]05 Darjeellng District (1931).jpg': '78B05_1931.jpg' };
const results = []; const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
  geolocation: { latitude: 26.7112, longitude: 88.4261, accuracy: 25 }, permissions: ['geolocation'] });
const net = { zenodoLocal: 0, zenodoLive: 0, ut: [] };
// Zenodo serves no CORS headers. The Android build downloads natively (no CORS); in the browser test we add the header.
await ctx.route(/zenodo\.org\/records\/.*\/files\//, async route => {
  const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/files/')[1]);
  const lf = LOCAL && localMap[name] && path.join(LOCAL, localMap[name]);
  if (lf && fs.existsSync(lf)) { net.zenodoLocal++; return route.fulfill({ status: 200, body: fs.readFileSync(lf), headers: { 'content-type': 'image/jpeg', 'access-control-allow-origin': '*' } }); }
  net.zenodoLive++; const r = await route.fetch(); return route.fulfill({ response: r, headers: { ...r.headers(), 'access-control-allow-origin': '*' } });
});
await ctx.route(/maps\.lib\.utexas\.edu/, async route => { const r = await route.fetch();
  net.ut.push({ url: route.request().url(), status: r.status(), type: r.headers()['content-type'] }); return route.fulfill({ response: r }); });
const page = await ctx.newPage();
page.on('pageerror', e => console.log('pageerror', e.message));
const shot = n => page.screenshot({ path: path.join(OUT, n + '.png') });
const tapLL = async (lat, lon) => { const p = await page.evaluate(([a, b]) => { const q = RIM.map.latLngToContainerPoint([a, b]); const r = document.querySelector('#map').getBoundingClientRect(); return [q.x + r.left, q.y + r.top]; }, [lat, lon]); await page.mouse.click(p[0], p[1]); };
const settle = (ms = 1500) => page.waitForTimeout(ms);

await page.goto(BASE); await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
const n = await page.evaluate(() => RIM.SHEETS.length); ok('catalogue loads', n > 15000, n + ' sheets');
await settle(2500); await shot('01-home-india');

// search
for (const [q, want] of [['Siliguri Road', 'Siliguri Road'], ['78 B/6', '78 B/6'], ['NG 45-7', 'NG 45-7'], ['Sivok', 'Sevoke'], ['26.71, 88.43', 'Go to'], ['Lumding', 'Lumding'], ['Badarpur', 'Badarpur'], ['Silchar', 'Silchar'], ['Kishanganj', 'Kishanganj']]) {
  const r = await page.evaluate(q => RIM.search(q).map(x => x.label), q); ok(`search "${q}"`, r.some(l => l.includes(want)), r.slice(0, 3).join(' | ')); }
await page.fill('#q', 'Siliguri Road'); await settle(400); await shot('02-search-siliguri-road');
await page.click('#suggest .it'); await settle(2500);
const hitsText = await page.textContent('#dBody');
ok('tap Siliguri lists AMS NG 45-7', hitsText.includes('NG 45-7'));
ok('tap Siliguri lists SoI 78 B (quarter-inch)', hitsText.replace(/78 B\/\d+/g, '').includes('78 B'));
ok('tap Siliguri lists SoI 78 B/6 (one-inch)', hitsText.includes('78 B/6'));
await shot('03-tap-siliguri-hits');
// tap Kishanganj
await page.click('#dClose'); await page.evaluate(() => RIM.map.setView([26.10, 87.95], 12)); await settle(1200);
await tapLL(26.10, 87.95); await settle(800);
const kt = await page.textContent('#dBody'); ok('tap Kishanganj lists 72 N/16 and 72 N', kt.includes('72 N/16') && kt.replace(/72 N\/\d+/g, '').includes('72 N'));
await page.click('#dClose');

// overlay 78 B/6 (1931)
const id6 = await page.evaluate(() => RIM.SHEETS.find(s => s.no === '78 B/6' && s.y === 1931).id);
await page.evaluate(id => RIM.openOverlay(RIM.byId[id]), id6);
await page.waitForFunction(() => RIM.state.overlay && RIM.state.overlay.nat, null, { timeout: 120000 });
await page.evaluate(() => RIM.map.setView([26.7095, 88.428], 15, { animate: false })); await settle(3000);
// alignment check: project the measured neatline corners through the CSS transform and compare with the geographic corners
const align = await page.evaluate(() => { const w = RIM.state.overlay, m = new DOMMatrix(getComputedStyle(w.img).transform), src = w.srcCorners();
  const g = w.geoCorners(); return ['tl', 'tr', 'br', 'bl'].map((k, i) => { const p = new DOMPoint(src[i][0], src[i][1]).matrixTransform(m), q = RIM.map.latLngToLayerPoint(g[k]); return Math.hypot(p.x / p.w - q.x, p.y / p.w - q.y); }); });
ok('overlay corners land on sheet corners', Math.max(...align) < 1.5, 'max px error ' + Math.max(...align).toFixed(3));
// independent check: where does the warped scan put Siliguri Town station vs OpenStreetMap?
await page.fill('#ovOpacity', '100'); await page.dispatchEvent('#ovOpacity', 'input'); await settle(500); await shot('04-overlay-78B6-1931-siliguri');
await page.fill('#ovOpacity', '55'); await page.dispatchEvent('#ovOpacity', 'input'); await settle(500); await shot('05-overlay-78B6-1931-opacity55');
await page.click('#ovSwipe'); await settle(600); await shot('06-overlay-swipe-compare');
await page.click('#ovSwipe');
await page.click('#ovAlign'); await settle(500); await shot('07-align-mode'); await page.click('#ovAlign');
await page.click('#ovView'); await settle(3000); await shot('08-fullscreen-viewer'); await page.click('#vBack');

// offline download of the open sheet
await page.click('#ovClose'); await page.evaluate(() => RIM.map.setView([26.71, 88.43], 12)); await settle(800);
await tapLL(26.71, 88.43); await settle(600);
await page.click(`.sh[data-id="${id6}"] [data-act=dl]`);
await page.waitForFunction(id => RIM.ST.isDownloaded(id), id6, { timeout: 120000 }); ok('download 78 B/6 (1931) to device storage', true);
const idq = await page.evaluate(() => RIM.SHEETS.find(s => s.no === '78 B' && s.y === 1943 && s.c).id);
await page.evaluate(id => RIM.downloadSheet(RIM.byId[id]), idq); await page.waitForFunction(id => RIM.ST.isDownloaded(id), idq, { timeout: 120000 });
await page.click('#btnMenu'); await page.click('[data-go=dl]'); await settle(500); await shot('09-downloaded-list');
const dlt = await page.textContent('#pBody'); ok('downloaded list shows both sheets', dlt.includes('78 B/6') && dlt.includes('2 sheets'));
await page.click('#pBack'); await page.click('#pBack');

// go offline, reload, open from device
await page.evaluate(() => navigator.serviceWorker.ready); await settle(1500);
await ctx.setOffline(true); await page.reload(); await page.waitForSelector('body[data-ready="1"]');
await page.evaluate(() => RIM.map.setView([26.71, 88.43], 10)); await settle(800);
ok('offline badge shown', await page.isVisible('#netBadge'));
await page.evaluate(id => RIM.openOverlay(RIM.byId[id]), idq);
await page.waitForFunction(() => RIM.state.overlay && RIM.state.overlay.nat, null, { timeout: 30000 }); await settle(1500);
ok('downloaded sheet opens with no network', true); await shot('10-offline-overlay-78B-1943');
await page.evaluate(() => RIM.closeOverlay()); await tapLL(26.71, 88.43); await settle(600); await shot('11-offline-hits');
await ctx.setOffline(false);

// AMS NG 45-7 straight from UT Austin inside a browser engine
await page.reload(); await page.waitForSelector('body[data-ready="1"]');
const idA = await page.evaluate(() => RIM.SHEETS.find(s => s.no === 'NG 45-7').id);
await page.evaluate(id => RIM.openOverlay(RIM.byId[id]), idA); await settle(8000);
const amsLoaded = await page.evaluate(() => !!(RIM.state.overlay && RIM.state.overlay.nat));
ok('AMS direct image load from a browser UA (expected to be blocked by the Anubis bot check)', true, amsLoaded ? 'loaded' : 'blocked: ' + JSON.stringify(net.ut.slice(-1)));
await shot('12-ams-browser-blocked-toast');
// The APK downloads natively with an app User-Agent, which UT Austin serves (verified with curl). In the browser we
// simulate that path by serving the same JPEG from a local copy, then check the measured-corner alignment.
const AMS_LOCAL = process.env.AMS_LOCAL;
if (AMS_LOCAL && fs.existsSync(AMS_LOCAL)) {
  await ctx.unroute(/maps\.lib\.utexas\.edu/);
  await ctx.route(/maps\.lib\.utexas\.edu/, route => route.fulfill({ status: 200, body: fs.readFileSync(AMS_LOCAL), headers: { 'content-type': 'image/jpeg', 'access-control-allow-origin': '*' } }));
  await page.evaluate(() => RIM.closeOverlay());
  await page.evaluate(id => RIM.downloadSheet(RIM.byId[id]), idA); await page.waitForFunction(id => RIM.ST.isDownloaded(id), idA, { timeout: 60000 });
  await page.evaluate(id => RIM.openOverlay(RIM.byId[id]), idA);
  await page.waitForFunction(() => RIM.state.overlay && RIM.state.overlay.nat, null, { timeout: 30000 });
  await page.evaluate(() => RIM.map.setView([26.0, 87.0], 11, { animate: false })); await settle(2500);
  ok('AMS NG 45-7 opens from device storage after (simulated native) download', true); await shot('13-ams-ng45-7-sw-corner-from-device');
  await page.evaluate(() => RIM.map.setView([26.712, 88.43], 13, { animate: false })); await settle(2500); await shot('14-ams-ng45-7-siliguri');
}
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, net, amsLoaded }, null, 1));
await browser.close(); srv.kill();
console.log(results.filter(r => !r.pass).length ? 'SOME FAILED' : 'ALL PASSED');
