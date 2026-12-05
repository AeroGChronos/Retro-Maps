// End-to-end test of the directory app in headless Chromium at a phone viewport.
// Usage: node test/e2e.mjs [screens-dir]     Env: CHROME=/path/to/chrome   NO_LIVE=1 skips the live Wikipedia check.
import { chromium } from 'playwright';
import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
const OUT = process.argv[2] || 'test/screens'; fs.mkdirSync(OUT, { recursive: true });
const PORT = 8777, BASE = `http://127.0.0.1:${PORT}/index.html`;
const srv = spawn('python3', ['tools/serve.py', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const results = []; const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const mkCtx = () => browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA,
  geolocation: { latitude: 26.7112, longitude: 88.4261, accuracy: 25 }, permissions: ['geolocation'], serviceWorkers: 'allow' });
const CORS = { 'access-control-allow-origin': '*' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const BIG = fs.readFileSync('test/fixtures/bigsheet.jpg');
const net = { scans: 0, wiki: [], tiles: 0 };
// Deterministic Wikipedia for most tests (CORS like the real thing). The live check at the end uses the real service.
const ARTICLES = { Siliguri: ['Siliguri', 'City in West Bengal, India', 26.71, 88.43], Darjeeling_Himalayan_Railway: ['Darjeeling Himalayan Railway', 'Heritage railway in India', 27.04, 88.26],
  Kishanganj_railway_station: ['Kishanganj railway station', 'Railway station in Bihar', 26.098, 87.95], Sevoke: ['Sevoke', 'Village in West Bengal', 26.88, 88.47] };
async function mockWiki(ctx) {
  await ctx.route(/tile\.openstreetmap\.org/, r => { net.tiles++; r.fulfill({ status: 200, body: PNG, contentType: 'image/png' }); });
  await ctx.route(/upload\.wikimedia\.org|thumb\.wikimedia\.org/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png', headers: CORS }));
  await ctx.route(/(zenodo\.org|maps\.lib\.utexas\.edu)\/.*\.jpg|zenodo\.org\/records\/.*\/files\//, r => { net.scans++; r.fulfill({ status: 200, body: BIG, contentType: 'image/jpeg', headers: CORS }); });
  await ctx.route(/\.wikipedia\.org\//, r => {
    const u = new URL(r.request().url()); net.wiki.push(u.pathname + u.search);
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(o) });
    const rest = u.pathname.match(/page\/summary\/(.+)$/);
    if (rest) { const k = decodeURIComponent(rest[1]); const a = u.hostname.startsWith('bn') ? ['শিলিগুড়ি', 'ভারতের শহর', 26.71, 88.43] : ARTICLES[k];
      if (!a) return r.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{}' });
      return J({ title: a[0], description: a[1], extract: a[0] + ' mock extract paragraph.', type: 'standard', thumbnail: { source: 'https://upload.wikimedia.org/mock/' + k + '.png' }, coordinates: { lat: a[2], lon: a[3] }, content_urls: { desktop: { page: 'https://' + u.hostname + '/wiki/' + k } } }); }
    const q = u.searchParams;
    if (q.get('list') === 'geosearch') return J({ query: { geosearch: Math.abs(+q.get('gscoord').split('|')[0] - 26.71) < 0.05 ? [{ title: 'Siliguri', dist: 50 }] : [] } });
    if (q.get('prop') === 'langlinks') return J({ query: { pages: { 1: { langlinks: q.get('lllang') === 'bn' ? [{ lang: 'bn', '*': 'শিলিগুড়ি' }] : [] } } } });
    if (q.get('action') === 'opensearch') return J([q.get('search'), [], [], []]);
    if (q.get('list') === 'search') return J({ query: { search: [] } });
    return J({});
  });
}
async function openApp(ctx, hash = '') {
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.goto(BASE + hash); await page.waitForSelector('body[data-ready]'); page.errs = errs;
  return page;
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const text = (page, sel = '#screen') => page.evaluate(s => document.querySelector(s).innerText, sel);
const hashIs = (page, re) => page.waitForFunction(r => new RegExp(r).test(location.hash) && document.body.dataset.at === location.hash, re.source);
const settle = (page, ms = 350) => page.waitForTimeout(ms);
const idxOf = (page, name, kind) => page.evaluate(([n, k]) => RIM.D.places.find(p => p.name === n && (!k || p.kind === k)).i, [name, kind]);

const ctx = await mkCtx(); await mockWiki(ctx);
let page = await openApp(ctx);

/* ---------- 1. home: a directory, no overlay UI anywhere ---------- */
{ const t = await text(page);
  ok('home lists the two collections', /Survey of India/.test(t) && /Army Map Service/.test(t) && /18,967 survey sheets/.test(t));
  ok('five tabs: Maps, Places, Stations, Saved, About', (await page.$$eval('#tabs a', a => a.map(x => x.textContent.replace(/[^A-Za-z]/g, '')))).join() === 'Maps,Places,Stations,Saved,About');
  const html = await page.content();
  ok('no overlay / opacity / swipe / align UI in the page', !/opacity|swipe|align|compare|overlay/i.test(await page.evaluate(() => document.body.innerText + [...document.querySelectorAll('button,input')].map(e => e.id + e.className).join(' '))));
  await shot(page, '01-maps-home'); }

/* ---------- 2. browse: source → series/scale → degree sheet → sheet number (editions) ---------- */
await page.click('#screen .row:has-text("Survey of India")'); await hashIs(page, /#\/src\/soi/);
{ const t = await text(page); ok('SoI shows its four series with scales', /One-inch/.test(t) && /Half-inch/.test(t) && /Quarter-inch/.test(t) && /1:1M/.test(t)); await shot(page, '02-soi-series'); }
await page.click('#screen .row:has-text("One-inch")'); await hashIs(page, /#\/series\/soi-1/);
{ const t = await text(page); ok('one-inch series lists degree sheets with counts and credit', /Degree sheet 78/.test(t) && /sheets/.test(t) && /Creative Commons|Public domain|CC/i.test(t)); }
await page.click('#screen .row:has-text("Degree sheet 78")'); await hashIs(page, /#\/block\/soi-1\/78/);
{ const t = await text(page); ok('degree sheet lists sheet numbers with edition years', /78 B\/6/.test(t) && /1931/.test(await page.$$eval('.yr', a => a.map(x => x.textContent).join(' ')))); await shot(page, '03-degree-sheet'); }
await page.click('#screen .row:has-text("78 B/6") .tx b'); await hashIs(page, /#\/sheetno\/soi-1\/78%20B%2F6/);
ok('sheet-number page lists editions and places on the sheet', /Editions/.test(await text(page)) && /Siliguri/.test(await text(page)));
await page.click('#screen .shr:first-of-type .info'); await hashIs(page, /#\/sheet\//);

/* ---------- 3. sheet page: metadata + View map + Save offline ---------- */
{ const t = await text(page);
  ok('sheet page: source, series, scale, year, licence, credit, original URL', /Collection/.test(t) && /Series/.test(t) && /1:63,360/.test(t) && /Licence/.test(t) && /Credit/.test(t) && /zenodo\.org/.test(t), t.split('\n').slice(0, 3).join(' | '));
  ok('sheet page: places on this sheet', /Places on this sheet/.test(t) && /Siliguri/.test(t));
  ok('sheet page: View map + Save offline buttons', /View map/.test(t) && /Save offline/.test(t));
  ok('sheet page: no copyright caveat for a pre-1966 sheet', !/Copyright note/.test(t));
  await shot(page, '04-sheet-page'); }
/* viewer: full-screen, downsampled (the fixture is 7000×5200) */
await page.click('button:has-text("View map")'); await hashIs(page, /#\/view\//);
await page.waitForFunction(() => document.body.dataset.viewer, null, { timeout: 20000 });
{ const [w, h] = (await page.evaluate(() => document.body.dataset.viewer)).split('x').map(Number);
  ok('viewer opens full screen over the directory', await page.isVisible('#viewer') && (await page.$eval('#viewer', e => e.getBoundingClientRect().width)) >= 412);
  ok('viewer downsamples a 7000×5200 scan to ≤4096 on the long edge', Math.max(w, h) <= 4096 && Math.max(w, h) >= 3000, w + '×' + h);
  const vb = await page.$eval('#vMap .leaflet-image-layer', e => e.getBoundingClientRect().width); ok('viewer fits the sheet to the screen width', vb > 100 && vb <= 420, Math.round(vb) + 'px');
  const z0 = await page.evaluate(() => 1); await page.dblclick('#vMap', { position: { x: 200, y: 300 } }); await settle(page, 700);
  const vb2 = await page.$eval('#vMap .leaflet-image-layer', e => e.getBoundingClientRect().width); ok('double-tap zooms the sheet', vb2 > vb * 1.4, Math.round(vb) + ' → ' + Math.round(vb2) + 'px');
  await shot(page, '05-viewer'); }
await page.goBack(); await hashIs(page, /#\/sheet\//);
await page.click('#saveBtn'); await page.waitForFunction(() => /Saved offline/.test(document.querySelector('#saveBtn').textContent), null, { timeout: 20000 });
ok('Save offline stores the sheet', await page.evaluate(() => Object.keys(RIM.ST.downloads()).length === 1));
const savedId = await page.evaluate(() => Object.keys(RIM.ST.downloads())[0]);

/* ---------- 4. AMS series: zone → sheet ---------- */
await page.evaluate(() => location.hash = '#/series/ams'); await settle(page);
await page.click('#screen .row:has-text("Zone NG 45")'); await hashIs(page, /#\/block\/ams/);
ok('AMS zone lists NG 45-7 with its year', /NG 45-7/.test(await text(page)) && /1955|195\d/.test(await text(page)));

/* ---------- 5. places by state/district → place page ---------- */
await page.click('#tabs a[data-tab=places]'); await hashIs(page, /#\/places/);
{ const t = await text(page); ok('places grouped by state', /India \(/.test(t) && /West Bengal/.test(t) && /Assam/.test(t)); await shot(page, '06-places-by-state'); }
await page.click('#screen .row:has-text("West Bengal")'); await hashIs(page, /st=West%20Bengal/);
ok('state page lists districts', /Districts \(/.test(await text(page)) && /Darjeeling/.test(await text(page)));
await page.click('#screen .row:has-text("Darjeeling") >> nth=0'); await hashIs(page, /d=Darjeeling/);
await page.fill('#lst .filter', 'siliguri'); await settle(page);
ok('district page filters places', /Siliguri/.test(await text(page, '#lst')) && !/Kalimpong/.test(await text(page, '#lst')));
await page.click('#lst .row:has-text("Siliguri") >> nth=0'); await hashIs(page, /#\/place\//);
await page.waitForSelector('#wiki[data-status]');
{ const t = await text(page);
  ok('place page: name, state, coordinates', /Siliguri/.test(t) && /West Bengal/.test(t) && /26\.7\d+°N 88\.4\d+°E/.test(t));
  ok('locator map: plain base map, no overlay layers', (await page.$$('#loc .leaflet-tile-pane img')).length > 0 && (await page.$$('#loc .leaflet-image-layer')).length === 0 && (await page.$$('#loc .leaflet-marker-pane *')).length >= 1);
  ok('wiki section: title, description, extract, thumbnail, Open on Wikipedia', /Siliguri mock extract paragraph/.test(await text(page, '#wiki')) && /City in West Bengal/.test(t) && !!(await page.$('#wiki img')) && !!(await page.$('#wiki a[href*="en.wikipedia.org/wiki/Siliguri"]')));
  ok('wiki mapped by coordinates (geosearch) for an unlisted town', net.wiki.some(u => /list=geosearch/.test(u)));
  ok('old sheets grouped by source, scale and year', /Survey of India · One-inch/.test(t) && /Survey of India · Half-inch/.test(t) && /US Army Map Service/.test(t) && /1:63,360/.test(t) && /1:250,000/.test(t) && /Old sheets covering this place \(\d+\)/.test(t));
  ok('covering list has 72/78 degree sheets and 78 B/6', /78 B\/6/.test(t) && /78 B\b/.test(t));
  await shot(page, '07-place-siliguri'); }
/* tapping a covering sheet opens the viewer */
await page.click('#cover .shr:has-text("78 B/6") >> nth=0'); await hashIs(page, /#\/view\//);
await page.waitForFunction(() => document.body.dataset.viewer && document.querySelector('#vMap .leaflet-image-layer'), null, { timeout: 20000 });
ok('tapping a sheet on the place page opens the zoomable viewer', await page.isVisible('#viewer'));
await page.click('#vBack'); await hashIs(page, /#\/place\//);
ok('back from the viewer returns to the place page', /Siliguri/.test(await text(page, 'h1')) && !(await page.isVisible('#viewer')));

/* ---------- 6. language toggle (Bengali) ---------- */
await page.click('#wiki [data-lang=bn]'); await page.waitForFunction(() => /শিলিগুড়ি/.test(document.querySelector('#wiki').innerText));
ok('Bengali toggle shows the bn.wikipedia summary and link', !!(await page.$('#wiki a[href*="bn.wikipedia.org"]')));
await page.click('#wiki [data-lang=hi]'); await page.waitForFunction(() => /No हिन्दी article/.test(document.querySelector('#wiki').innerText));
ok('Hindi with no counterpart falls back to English with a note', /Siliguri mock extract/.test(await text(page, '#wiki')));
await page.click('#wiki [data-lang=en]'); await page.waitForFunction(() => /Siliguri mock extract/.test(document.querySelector('#wiki').innerText) && !/No हिन्दी/.test(document.querySelector('#wiki').innerText));

/* ---------- 7. save place (keeps its Wikipedia summary offline) ---------- */
await page.click('#savePlace'); await page.waitForFunction(() => RIM.ST.savedPlaces().length === 1 && Object.keys(JSON.parse(localStorage.getItem('rim.thumbs') || '{}')).length >= 1, null, { timeout: 15000 });
ok('Save place pins the Wikipedia summary and picture', await page.evaluate(() => JSON.parse(localStorage.getItem('rim.wikipin')).length >= 1));

/* ---------- 8. stations incl. historic DHR sites; a historic page; no-match handling ---------- */
await page.click('#tabs a[data-tab=stations]'); await hashIs(page, /#\/stations/);
{ const t = await text(page); ok('stations list has the historic DHR group and states', /Historic DHR sites \(\d+\)/.test(t) && /West Bengal/.test(t)); await shot(page, '08-stations'); }
await page.click('#screen .row:has-text("Kishanganj branch")'); await hashIs(page, /d=__hist/);
{ const t = await text(page); ok('historic list includes Siliguri Road, Kishanganj City, Sevoke', /Siliguri Road/.test(t) && /Kishanganj City/.test(t) && /Sevoke/.test(t) && /Hatighisa/.test(t)); }
await page.click('#lst .row:has-text("Kishanganj City")'); await hashIs(page, /#\/place\//); await page.waitForSelector('#wiki[data-status]');
{ const t = await text(page); ok('historic page: hand-written article link (DHR) with note, locator map and covering sheets', /historic site/i.test(t) && /Darjeeling Himalayan Railway|Kishanganj railway station/.test(await text(page, '#wiki')) && /72 N\/16/.test(t) && /72 N\b/.test(t) && !!(await page.$('#loc .leaflet-tile-pane img')), (await text(page, '#wiki')).slice(0, 60));
  ok('historic page links its related DHR article', !!(await page.$('#wiki [data-title]')));
  await shot(page, '09-place-kishanganj-city'); }
await page.evaluate(() => location.hash = '#/stations?cc=IN&st=Bihar&d=__hist'); await settle(page);
await page.click('#lst .row:has-text("Hatighisa")'); await hashIs(page, /#\/place\//); await page.waitForSelector('#wiki[data-status]');
ok('no Wikipedia match is handled gracefully (message + search link, no error)', (await page.getAttribute('#wiki', 'data-status')) === 'none' && /No matching Wikipedia article/.test(await text(page, '#wiki')) && !!(await page.$('#wiki a[href*="wikipedia.org/w/index.php?search="]')));

/* ---------- 9. search ---------- */
await page.fill('#q', 'siliguri'); await hashIs(page, /#\/search/); await settle(page);
{ const t = await text(page); ok('search: places and stations (incl. historic)', /Places/.test(t) && /Stations & railway sites/i.test(t) && /Siliguri Road/.test(t)); await shot(page, '10-search'); }
await page.fill('#q', '78 B/6'); await settle(page);
ok('search: sheet number', /Sheets/.test(await text(page)) && /78 B\/6/.test(await text(page)));
await page.fill('#q', 'NG 45-7'); await settle(page); ok('search: AMS sheet number', /NG 45-7/.test(await text(page)));
await page.fill('#q', 'Darjeeling District'); await settle(page); ok('search: sheet name', /Darjeeling District/.test(await text(page)));
await page.fill('#q', 'Lumding'); await settle(page); ok('search: another place (Lumding)', /Lumding/.test(await text(page)));
await page.fill('#q', 'zzzzqqq'); await settle(page); ok('search: no results message', /Nothing found/.test(await text(page)));
await page.fill('#q', '26.7112, 88.4261'); await settle(page);
await page.click('#sres .row:has-text("Sheets covering")'); await hashIs(page, /#\/at\//); await settle(page);
ok('search by coordinates → location page with covering sheets and nearby places', /Old sheets covering this place/.test(await text(page)) && /Nearby/.test(await text(page)) && !(await page.$('#wiki')));

/* ---------- 10. GPS near me ---------- */
await page.evaluate(() => location.hash = '#/maps'); await settle(page);
await page.click('#btnNear'); await hashIs(page, /#\/at\/26\.71,88\.43$/); await settle(page);
ok('Near me opens the location page for the GPS fix', /26\.7100°N 88\.4300°E/.test(await text(page)));

/* ---------- 11. saved list; offline reload ---------- */
await page.click('#tabs a[data-tab=saved]'); await settle(page);
{ const t = await text(page); ok('saved list shows the sheet and the place', /1 sheet on this device/.test(t) && /78 B\/6/.test(t) && /Siliguri/.test(t) && /1 place/.test(t)); await shot(page, '11-saved'); }
await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await page.waitForSelector('body[data-ready]'); await settle(page, 800);
await ctx.setOffline(true); await page.evaluate(() => dispatchEvent(new Event('offline')));
await page.reload(); await page.waitForSelector('body[data-ready]'); await settle(page, 500);
ok('app reloads offline (service worker)', /Saved/.test(await text(page, 'h1')));
await page.click('#screen .shr:has-text("78 B/6") .tx'); await hashIs(page, /#\/view\//);
await page.waitForFunction(() => document.body.dataset.viewer, null, { timeout: 20000 });
ok('saved sheet opens offline in the viewer', await page.isVisible('#viewer'));
await page.click('#vBack'); await settle(page);
await page.click('#screen .row:has-text("Siliguri")'); await hashIs(page, /#\/place\//); await page.waitForSelector('#wiki[data-status]');
ok('saved place shows its Wikipedia summary offline (from cache) with picture', /Siliguri mock extract/.test(await text(page, '#wiki')) && /cached copy/.test(await text(page, '#wiki')) && (await page.$eval('#wiki img', i => i.src.startsWith('data:'))));
await page.evaluate(() => location.hash = '#/place/' + RIM.D.places.find(p => p.name === 'Silchar' && p.kind === 'town').i); await page.waitForSelector('#wiki[data-status]');
ok('unsaved place offline says so instead of failing', (await page.getAttribute('#wiki', 'data-status')) === 'offline' && /Offline/.test(await text(page, '#wiki')));
await page.evaluate(() => location.hash = '#/sheet/' + encodeURIComponent(RIM.D.sheets.find(s => s.src === 'ams').id)); await settle(page);
await page.click('#saveBtn'); await settle(page); ok('saving while offline is refused politely', /offline/i.test(await page.textContent('#toast')) || /Save offline/.test(await page.textContent('#saveBtn')));
await ctx.setOffline(false); await page.evaluate(() => dispatchEvent(new Event('online')));

/* ---------- 12. delete a saved sheet ---------- */
await page.evaluate(() => location.hash = '#/saved'); await settle(page);
await page.click('[data-del]'); await settle(page, 600);
ok('delete removes the saved sheet', await page.evaluate(() => Object.keys(RIM.ST.downloads()).length === 0));
/* ---------- 12b. copyright caveat, privacy note, CSP ---------- */
await page.evaluate(() => location.hash = '#/sheet/' + encodeURIComponent(RIM.D.sheets.find(s => s.src === 'soi-1' && s.y >= 1966).id)); await settle(page);
{ const t = await text(page); ok('sheet dated 1966+ shows the copyright caveat', /Copyright note/.test(t) && /Government of India/.test(t) && /your own responsibility/.test(t)); }
await page.evaluate(() => location.hash = '#/about'); await settle(page);
{ const t = await text(page); ok('About page has the copyright note and the privacy note', /Copyright note/.test(t) && /Privacy/.test(t) && /nothing collected by the developer/.test(t) && /PRIVACY\.md/.test(t)); }
ok('page declares a Content-Security-Policy and uses no inline event attributes', await page.evaluate(() => !!document.querySelector('meta[http-equiv="Content-Security-Policy"]') && document.querySelectorAll('[onerror],[onclick],[onload]').length === 0));
await page.evaluate(() => location.hash = '#/place/' + RIM.D.places.find(p => p.name === 'Siliguri' && p.kind === 'town').i); await page.waitForSelector('#wiki[data-status]');
ok('Wikipedia picture has no inline handler (CSP-safe)', await page.evaluate(() => document.querySelectorAll('.wikibox img[onerror]').length === 0 && document.querySelectorAll('.wikibox img').length >= 1));
ok('no page errors during the whole run', page.errs.length === 0, page.errs.slice(0, 3).join(' | '));
ok('scans were fetched through the mocked network only', net.scans >= 2, 'scan requests: ' + net.scans);
await ctx.close();

/* ---------- 13. LIVE Wikipedia from the browser (real CORS, real REST summary; no mocks) ---------- */
if (!process.env.NO_LIVE) {
  const live = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA });
  await live.route(/tile\.openstreetmap\.org/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png' }));
  const lp = await openApp(live); const i = await idxOf(lp, 'Kishanganj City (DHR, closed c.1950)', 'historic');
  await lp.evaluate(i => location.hash = '#/place/' + i, i); await lp.waitForSelector('#wiki[data-status]', { timeout: 30000 });
  try {
    await lp.waitForFunction(() => document.querySelector('#wiki').dataset.status === 'ok', null, { timeout: 30000 });
    const w = await text(lp, '#wiki'); ok('LIVE: Wikipedia summary renders in the page (real REST + CORS)', w.length > 200 && /railway/i.test(w) && !!(await lp.$('#wiki a[href^="https://en.wikipedia.org/wiki/"]')), w.slice(0, 70).replace(/\n/g, ' '));
    ok('LIVE: thumbnail loads from Wikimedia', await lp.evaluate(() => new Promise(r => { const im = document.querySelector('#wiki img'); if (!im) return r(false); if (im.complete) return r(im.naturalWidth > 0); im.onload = () => r(true); im.onerror = () => r(false); })));
  } catch (e) { ok('LIVE: Wikipedia summary renders in the page', false, await text(lp, '#wiki')); }
  await lp.evaluate(() => location.hash = '#/place/' + RIM.D.places.find(p => p.name === 'Siliguri' && p.kind === 'town').i);
  await lp.waitForFunction(() => document.querySelector('#wiki') && ['ok', 'none', 'error'].includes(document.querySelector('#wiki').dataset.status), null, { timeout: 30000 });
  ok('LIVE: Siliguri town resolves by coordinates', (await text(lp, '#wiki')).includes('Siliguri') && (await lp.getAttribute('#wiki', 'data-status')) === 'ok');
  await live.close();
}
await browser.close(); srv.kill();
const failed = results.filter(r => !r.pass);
console.log(failed.length ? `\n${failed.length} FAILED of ${results.length}:\n - ` + failed.map(f => f.name).join('\n - ') : `\nALL ${results.length} PASSED`);
process.exit(failed.length ? 1 : 0);
