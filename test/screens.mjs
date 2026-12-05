// Takes the README screenshots with REAL data: live Wikipedia, live OpenStreetMap tiles and real scans.
// Usage: node test/screens.mjs [out-dir]   Env: CHROME, LOCAL_SCANS=dir with copies of the scans (otherwise they are downloaded).
import { chromium } from 'playwright';
import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
const OUT = process.argv[2] || 'docs/screens'; fs.mkdirSync(OUT, { recursive: true });
const LOCAL = process.env.LOCAL_SCANS || '';
const localMap = { '78 B]06 Darjeeling District (1931).jpg': '78B06_1931.jpg', '72 N]16 Purnea District (1938).jpg': '72N16_1938.jpg' };
const srv = spawn('python3', ['tools/serve.py', '8778'], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.route(/zenodo\.org\/records\/.*\/files\//, async route => {   // Zenodo sends no CORS header; the Android app downloads natively instead
  const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/files/')[1]), lf = LOCAL && localMap[name] && path.join(LOCAL, localMap[name]);
  if (lf && fs.existsSync(lf)) return route.fulfill({ status: 200, body: fs.readFileSync(lf), headers: { 'content-type': 'image/jpeg', 'access-control-allow-origin': '*' } });
  const r = await route.fetch(); return route.fulfill({ response: r, headers: { ...r.headers(), 'access-control-allow-origin': '*' } });
});
const page = await ctx.newPage(); page.on('dialog', d => d.accept());
await page.goto('http://127.0.0.1:8778/index.html'); await page.waitForSelector('body[data-ready]');
const go = async (hash, name, ms = 600, fn) => { await page.evaluate(h => location.hash = h, hash); await page.waitForFunction(h => document.body.dataset.at === h, hash); await page.waitForTimeout(ms); if (fn) await fn(); await page.screenshot({ path: path.join(OUT, name + '.png') }); console.log('shot', name); };
const idx = (n, k) => page.evaluate(([n, k]) => RIM.D.places.find(p => p.name === n && p.kind === k).i, [n, k]);
const waitWiki = () => page.waitForFunction(() => document.querySelector('#wiki') && document.querySelector('#wiki').dataset.status === 'ok', null, { timeout: 30000 });
const sid = (no, y) => page.evaluate(([no, y]) => encodeURIComponent(RIM.D.sheets.find(s => s.src === 'soi-1' && s.no === no && s.y === y).id), [no, y]);
await go('#/maps', '01-maps-home');
await go('#/block/soi-1/78', '02-browse-degree-sheet');
await go('#/place/' + await idx('Siliguri', 'town'), '03-place-siliguri', 500, async () => { await waitWiki(); await page.waitForTimeout(1500); });
await page.evaluate(() => document.querySelector('#cover').scrollIntoView()); await page.waitForTimeout(300); await page.screenshot({ path: path.join(OUT, '04-place-old-sheets.png') }); console.log('shot 04');
await go('#/place/' + await idx('Kishanganj City (DHR, closed c.1950)', 'historic'), '05-historic-dhr-site', 500, async () => { await waitWiki(); await page.waitForTimeout(1500); });
await go('#/sheet/' + await sid('78 B/6', 1931), '06-sheet-page');
await go('#/view/' + await sid('78 B/6', 1931), '07-viewer', 500, async () => { await page.waitForFunction(() => document.body.dataset.viewer, null, { timeout: 90000 }); await page.dblclick('#vMap', { position: { x: 200, y: 330 } }); await page.waitForTimeout(1500); });
await page.evaluate(() => location.hash = '#/search'); await page.fill('#q', 'kishanganj'); await page.waitForTimeout(500); await page.screenshot({ path: path.join(OUT, '08-search.png') }); console.log('shot 08');
await page.fill('#q', ''); await go('#/stations?cc=IN&st=West%20Bengal&d=__hist', '09-historic-stations-list');
await go('#/places?cc=IN&st=West%20Bengal', '10-places-by-district');
await browser.close(); srv.kill();
