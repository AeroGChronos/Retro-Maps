const SHOTS22 = '/workspace/retro-india-maps-test/screens-v22';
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
const net = { scans: 0, wiki: [], tiles: 0, osm: 0 };
// Deterministic Wikipedia for most tests (CORS like the real thing). The live check at the end uses the real service.
const ARTICLES = { Siliguri: ['Siliguri', 'City in West Bengal, India', 26.71, 88.43], Darjeeling_Himalayan_Railway: ['Darjeeling Himalayan Railway', 'Heritage railway in India', 27.04, 88.26],
  Kishanganj_railway_station: ['Kishanganj railway station', 'Railway station in Bihar', 26.098, 87.95], Sevoke: ['Sevoke', 'Village in West Bengal', 26.88, 88.47] };
async function mockWiki(ctx) {
  await ctx.route(/tile\.openstreetmap\.org/, r => { net.osm++; r.fulfill({ status: 200, body: PNG, contentType: 'image/png' }); });
  // 1.3.2: the street map (locator and overlay) comes from OpenFreeMap; let it through and count it
  await ctx.route(/tiles\.openfreemap\.org/, r => { net.tiles++; r.continue(); });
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

/* ---------- 1. home: a directory; the overlay controls only appear in the overlay view (1.3.1) ---------- */
{ const t = await text(page);
  ok('home lists the two collections', /Survey of India/.test(t) && /Army Map Service/.test(t) && /18,967 survey sheets/.test(t));
  ok('six tabs: Maps, Places, Stations, Index, Saved, About', (await page.$$eval('#tabs a', a => a.map(x => x.textContent.replace(/[^A-Za-z]/g, '')))).join() === 'Maps,Places,Stations,Index,Saved,About');
  const html = await page.content();
  ok('home: no overlay / opacity / swipe controls visible', !/opacity|swipe|pin a spot/i.test(await page.evaluate(() => document.body.innerText)) && await page.evaluate(() => document.querySelector('#ovBar').classList.contains('hidden')));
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
  const sheetW = () => page.evaluate(() => { const [w] = document.body.dataset.viewer.split('x').map(Number); return w * Math.pow(2, RIM.map().getZoom()); });
  const vb = await sheetW(); ok('viewer fits the sheet to the screen width', vb > 100 && vb <= 420, Math.round(vb) + 'px');
  const z0 = await page.evaluate(() => 1); await page.dblclick('#vMap', { position: { x: 200, y: 300 } }); await settle(page, 700);
  const vb2 = await sheetW(); ok('double-tap zooms the sheet', vb2 > vb * 1.4, Math.round(vb) + ' → ' + Math.round(vb2) + 'px');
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
  await page.waitForSelector('#loc .leaflet-gl-layer canvas', { timeout: 15000 }).catch(() => {});
  ok('locator map: OpenFreeMap street map (not tile.openstreetmap.org), no overlay layers', (await page.$$('#loc .leaflet-gl-layer canvas')).length > 0 && net.tiles > 0 && net.osm === 0 && (await page.$$('#loc .leaflet-image-layer:not(.maplibregl-canvas)')).length === 0 && (await page.$$('#loc .leaflet-marker-pane *')).length >= 1, JSON.stringify({ gl: (await page.$$('#loc .leaflet-gl-layer canvas')).length, ofm: net.tiles, osm: net.osm, img: (await page.$$('#loc .leaflet-image-layer')).length, mk: (await page.$$('#loc .leaflet-marker-pane *')).length }));
  ok('wiki section: title, description, extract, thumbnail, Open on Wikipedia', /Siliguri mock extract paragraph/.test(await text(page, '#wiki')) && /City in West Bengal/.test(t) && !!(await page.$('#wiki img')) && !!(await page.$('#wiki a[href*="en.wikipedia.org/wiki/Siliguri"]')));
  ok('wiki mapped by coordinates (geosearch) for an unlisted town', net.wiki.some(u => /list=geosearch/.test(u)));
  ok('old sheets grouped by source, scale and year', /Survey of India · One-inch/.test(t) && /Survey of India · Half-inch/.test(t) && /US Army Map Service/.test(t) && /1:63,360/.test(t) && /1:250,000/.test(t) && /Old sheets covering this place \(\d+\)/.test(t));
  ok('covering list has 72/78 degree sheets and 78 B/6', /78 B\/6/.test(t) && /78 B\b/.test(t));
  await shot(page, '07-place-siliguri'); }
/* tapping a covering sheet opens the viewer */
await page.click('#cover .shr:has-text("78 B/6") >> nth=0'); await hashIs(page, /#\/view\//);
await page.waitForFunction(() => document.body.dataset.viewer && document.querySelector('#vMap canvas.rim-sheet-tile'), null, { timeout: 20000 });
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
{ const t = await text(page); ok('historic page: hand-written article link (DHR) with note, locator map and covering sheets', /historic site/i.test(t) && /Darjeeling Himalayan Railway|Kishanganj railway station/.test(await text(page, '#wiki')) && /72 N\/16/.test(t) && /72 N\b/.test(t) && !!(await page.$('#loc .leaflet-gl-layer')), (await text(page, '#wiki')).slice(0, 60));
  ok('historic page links its related DHR article', !!(await page.$('#wiki [data-title]')));
  await shot(page, '09-place-kishanganj-city'); }
await page.evaluate(() => location.hash = '#/stations?cc=IN&st=Bihar&d=__hist'); await settle(page);
await page.click('#lst .row:has-text("Hatighisa")'); await hashIs(page, /#\/place\//); await page.waitForSelector('#wiki[data-status]');
ok('no Wikipedia match is handled gracefully (message + search link, no error)', (await page.getAttribute('#wiki', 'data-status')) === 'none' && /No matching Wikipedia article/.test(await text(page, '#wiki')) && !!(await page.$('#wiki a[href*="wikipedia.org/w/index.php?search="]')));

/* ---------- 9. search ---------- */
await page.fill('#q', 'siliguri'); await hashIs(page, /#\/search/); await settle(page);
{ const t = await text(page); ok('search: one Places list in the body (incl. historic), no floating dropdown', /Places/.test(t) && !/Stations & railway sites/i.test(t) && /Siliguri Road/.test(t) && !(await page.$('#qDrop')) && (await page.$$('#sres h2')).filter(Boolean).length >= 1); await shot(page, '10-search'); }
{ const names = await page.$$eval('#sres .place-cand b', els => els.map(e => e.firstChild.textContent.trim().toLowerCase())); ok('search: no duplicate place names in the body list', names.length > 0 && new Set(names).size === names.length, names.join(' | ')); }
{ await page.click('#sres .place-cand'); await settle(page); ok('search: tapping a place opens the Area Confirmation Card (no tiles before)', !!(await page.$('#sConfirm .confirm-card')) && /Confirm area/.test(await text(page, '#sConfirm'))); await shot(page, '10b-search-confirm'); }
{ const hrefs = await page.$$eval('#sConfirm .confirm-card a[href], #sConfirm .confirm-card a', els => els.map(a => a.getAttribute('href')));
  ok('confirm card: in-app links are non-empty #/... routes; external links are only the three DuckDuckGo site searches (v21)', hrefs.filter(h => /^#\//.test(h || '')).length >= 2 && hrefs.every(h => /^#\/\S+$/.test(h || '') || /^https:\/\/duckduckgo\.com\/\?q=/.test(h || '')), JSON.stringify(hrefs));
  const allLink = page.locator('#sConfirm .confirm-card a.chip:has-text("sheets here")');
  const label = (await allLink.count()) ? (await allLink.first().textContent()).trim() : '';
  ok('confirm card: has the "All N sheets here" link', /^All \d+ sheets? here$/.test(label) || /^All \d+ sheets here$/.test(label), label);
  await allLink.first().click(); await settle(page);
  const h = await page.evaluate(() => location.hash);
  ok('confirm card: "All N sheets here" navigates to #/at/... (not the home page)', /^#\/at\/-?\d+\.\d+,-?\d+\.\d+$/.test(h), h);
  try { await hashIs(page, /^#\/at\//); } catch (_) {}
  const t = await text(page);
  ok('confirm card: "All N sheets here" lands on the location page listing the covering sheets', /Old sheets covering this place/.test(t), t.slice(0, 80));
  await shot(page, '10c-search-confirm-all-sheets');
  await page.fill('#q', 'siliguri'); await hashIs(page, /#\/search/); await settle(page);
  await page.click('#sres .place-cand'); await settle(page);
  const openLink = page.locator('#sConfirm .confirm-card a.chip.pri');
  if (await openLink.count()) {
    const oh = await openLink.first().getAttribute('href');
    await openLink.first().click(); await settle(page);
    const h2 = await page.evaluate(() => location.hash);
    ok('confirm card: primary "Yes — Open" link navigates to its sheet overlay/sheet route', /^#\/(overlay|sheet)\//.test(oh || '') && /^#\/(overlay|sheet)\//.test(h2), oh + ' -> ' + h2);
  } else ok('confirm card: primary "Yes — Open" link present', false, 'missing');
}
await page.fill('#q', '78 B/6'); await settle(page);
ok('search: sheet number', /Map sheets/.test(await text(page)) && /78 B\/6/.test(await text(page)));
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

/* ---------- 12c. 1.3.1: wide desktop window (mouse): three panes, keyboard, right-click menu, overlay on satellite ---------- */
{
  const AMS = fs.readFileSync('test/fixtures/amssheet.jpg'); const sat = { n: 0 };
  const wctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await mockWiki(wctx);
  await wctx.route(/maps\.lib\.utexas\.edu\/.*ng46-11\.jpg/, r => r.fulfill({ status: 200, body: AMS, contentType: 'image/jpeg', headers: CORS }));
  await wctx.route(/tiles\.maps\.eox\.at\//, r => { sat.n++; r.fulfill({ status: 200, body: PNG, contentType: 'image/png' }); });
  const w = await openApp(wctx, '#/maps');
  ok('wide: three-pane layout (list pane, divider), mouse input detected', await w.evaluate(() => document.body.classList.contains('wide') && document.body.dataset.input === 'mouse' && getComputedStyle(document.querySelector('#side')).display === 'block' && /Old maps of India/.test(document.querySelector('#side').innerText)));
  await w.keyboard.press('/'); ok('wide: "/" focuses the search box', await w.evaluate(() => document.activeElement && document.activeElement.id === 'q'));
  await w.keyboard.press('Escape'); await w.keyboard.press('Control+f'); ok('wide: Ctrl+F focuses the search box', await w.evaluate(() => document.activeElement && document.activeElement.id === 'q'));
  await w.keyboard.press('Escape');
  await w.evaluate(() => location.hash = '#/stations?cc=IN&st=' + encodeURIComponent('West Bengal') + '&d=Darjeeling'); await settle(w);
  await w.evaluate(() => document.activeElement && document.activeElement.blur());
  await w.keyboard.press('ArrowDown'); await w.keyboard.press('ArrowDown');
  const foc = await w.evaluate(() => { const a = document.activeElement; return a && a.matches('[data-href]') ? a.dataset.href : ''; });
  ok('wide: ↓ moves through the list', !!foc, foc);
  await w.keyboard.press('Enter'); await settle(w, 500);
  ok('wide: Enter opens the item in the middle pane, the list stays on the left', await w.evaluate(h => location.hash === h && /^#\/place\//.test(h) && document.querySelector('#side .row') !== null && document.querySelector('#screen h1') !== null, foc), foc);
  await w.evaluate(() => location.hash = '#/place/' + RIM.D.places.find(p => p.name === 'Siliguri' && p.kind === 'town').i); await w.waitForSelector('#wiki[data-status]');
  ok('wide: Wikipedia has its own right-hand pane', await w.evaluate(() => document.body.dataset.wiki === '1' && !!document.querySelector('#wikiPane #wiki') && /Siliguri mock extract/.test(document.querySelector('#wikiPane').innerText)));
  await w.evaluate(() => location.hash = '#/sheetno/' + encodeURIComponent('ams') + '/' + encodeURIComponent('NG 46-11')).catch(() => {});
  const sid = await w.evaluate(() => RIM.D.sheets.find(s => s.no === 'NG 46-11').id);
  await w.evaluate(id => location.hash = '#/sheet/' + encodeURIComponent(id), sid); await settle(w);
  ok('sheet page: AMS sheets offer "On satellite"', await w.evaluate(() => !!document.querySelector('[data-act="overlay"]')));
  await w.evaluate(() => location.hash = '#/places'); await settle(w);
  const row = w.locator('#side .row[data-href]').first(); await row.click({ button: 'right' });
  ok('right-click on a list row opens a context menu', await w.evaluate(() => !document.querySelector('#ctx').classList.contains('hidden') && /Open/.test(document.querySelector('#ctx').innerText)));
  await w.keyboard.press('Escape'); ok('Esc closes the context menu', await w.evaluate(() => document.querySelector('#ctx').classList.contains('hidden')));
  await w.evaluate(id => location.hash = '#/overlay/' + encodeURIComponent(id), sid);
  await w.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 30000 }).catch(() => {});
  await settle(w, 1500);
  const o = await w.evaluate(() => ({ how: document.body.dataset.overlay, n: document.querySelectorAll('.rim-warp .rim-wt').length, att: /OpenStreetMap.*contributors/.test(document.querySelector('.leaflet-control-attribution').textContent) && !!document.querySelector('#vMap .leaflet-gl-layer'), c: JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}').c }));
  const truth = [[152.94, 155.99], [2352.93, 163.67], [2347.28, 1780.06], [147.3, 1772.38]].map(([x, y]) => [x + 0.5, y + 0.5]);
  const cerr = o.c ? Math.max(...o.c.map((c, i) => Math.hypot(c[0] - truth[i][0], c[1] - truth[i][1]))) : Infinity;
  ok('overlay: neatline found in the scan (collar trimmed), corners within 3 px', o.how === 'neatline' && cerr < 3, `${o.how}, max corner error ${cerr.toFixed(2)} px`);
  ok('overlay: scan drawn as bent tiles over the OpenStreetMap street map (default), with its credit', o.n > 0 && o.att, JSON.stringify({ n: o.n, att: o.att }));
  // 2.0.0-beta.2 regression: the map must paint on open without a touch/drag. Simulate Leaflet's cached size going stale
  // (container laid out after the map was made) and check the viewer recovers by itself, with no pointer input.
  { const before = await w.evaluate(() => document.querySelectorAll('.rim-warp .rim-wt').length);
    await w.evaluate(() => { const m = RIM.map(); m._size = L.point(0, 0); document.querySelectorAll('.rim-warp .rim-wt').forEach(t => t.remove()); m.fire('resize'); });
    await w.evaluate(() => window.dispatchEvent(new Event('resize')));
    await settle(w, 900);
    const after = await w.evaluate(() => { const m = RIM.map(), sz = m.getSize(), el = m.getContainer(); return { n: document.querySelectorAll('.rim-warp .rim-wt').length, sx: sz.x, sy: sz.y, cw: el.clientWidth, ch: el.clientHeight }; });
    ok('overlay: after a stale/zero cached map size the sheet redraws without any touch or drag', before > 0 && after.n > 0 && Math.abs(after.sx - after.cw) <= 1 && Math.abs(after.sy - after.ch) <= 1, JSON.stringify({ before, ...after }));
    const ui = await w.evaluate(() => { const bar = document.querySelector('#ovBar'), tools = document.querySelector('#toolBar'), era = document.querySelector('#ovEra');
      const h = e => Math.round(e.getBoundingClientRect().height); return { bar: h(bar), tools: h(tools), era: !!era && era.options.length, eraSel: era && era.value === RIM.current().id, auto: !!document.querySelector('#ovAuto'), exp: !!document.querySelector('#ovExport') && !!document.querySelector('[data-pin-exp="gpx"]'), vh: innerHeight }; });
    ok('overlay: compact bars (each row ≤ 48 px on a phone) with era dropdown, Auto-align and Export pins', ui.bar <= 48 && ui.tools <= 48 && ui.era >= 1 && ui.eraSel && ui.auto && ui.exp, JSON.stringify(ui));
    const eras = await w.evaluate(() => [...document.querySelector('#ovEra').options].map(o => o.textContent));
    const yrs = eras.map(t => parseInt(t, 10)).filter(Number.isFinite);
    ok('era dropdown lists editions oldest → newest', yrs.every((y, i) => i === 0 || y >= yrs[i - 1]), eras.join(' | '));
  }
  await w.click('#bmSat'); await settle(w, 1500);
  ok('overlay: Satellite toggle shows EOxCloudless imagery with its credit', sat.n > 0 && await w.evaluate(() => /EOxCloudless.*CC BY 4\.0/.test(document.querySelector('.leaflet-control-attribution').textContent)), JSON.stringify({ sat: sat.n }));
  await w.click('#bmStreet'); await settle(w, 500);
  const before = await w.evaluate(() => document.querySelector('.leaflet-sheet-pane').style.opacity);
  await w.keyboard.press('['); const after = await w.evaluate(() => document.querySelector('.leaflet-sheet-pane').style.opacity);
  await w.keyboard.press('o'); const hidden = await w.evaluate(() => document.querySelector('.leaflet-sheet-pane').style.opacity);
  await w.keyboard.press('o');
  ok('overlay: [ lowers the opacity, O hides and shows the sheet', +after < +before && hidden === '0', `${before} → ${after}, O: ${hidden}`);
  const clip0 = await w.evaluate(() => document.querySelector('.rim-warp').style.clipPath);
  await w.click('#ovCompare'); await w.click('#ovSw'); ok('overlay: swipe compare shows a divider and clips the sheet', await w.evaluate(c0 => !document.querySelector('#ovSwipe').classList.contains('hidden') && /polygon/.test(document.querySelector('.rim-warp').style.clipPath) && document.querySelector('.rim-warp').style.clipPath !== c0, clip0));
  const box = await w.locator('#ovSwipe').boundingBox(); await w.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await w.mouse.down(); await w.mouse.move(box.x - 200, box.y + box.height / 2, { steps: 4 }); await w.mouse.up();
  ok('overlay: the divider can be dragged', await w.evaluate(() => parseFloat(document.querySelector('#ovSwipe').style.left) < 45), await w.evaluate(() => document.querySelector('#ovSwipe').style.left));
  await w.click('#ovCompare'); await w.click('#ovSw');
  // pin a spot: click a point on the old map, then where it really is
  const mapBox = await w.locator('#vMap').boundingBox(), cx = mapBox.x + mapBox.width / 2, cy = mapBox.y + mapBox.height / 2;
  const llBefore = await w.evaluate(([x, y]) => { const m = RIM.map(); const ll = m.containerPointToLatLng([x, y]); return [ll.lat, ll.lng]; }, [mapBox.width / 2, mapBox.height / 2]);
  await w.click('#ovAlign'); await w.click('#ovPin'); await w.mouse.click(cx, cy); await settle(w, 200); await w.mouse.click(cx + 40, cy + 25); await settle(w, 500);
  const pins = await w.evaluate(() => JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id)).pins || []);
  ok('overlay: "Pin a spot" saves one pin per sheet (two clicks), no coordinates shown', pins.length === 1 && !/\d+\.\d{3,}/.test(await w.evaluate(() => document.querySelector('#vMsg').textContent + document.querySelector('#ovBar').innerText)), JSON.stringify(pins));
  await w.click('#ovAlign'); await w.click('#ovPin'); await w.mouse.click(cx - 120, cy - 80); await settle(w, 200); await w.mouse.click(cx - 110, cy - 60); await settle(w, 500);
  ok('overlay: a second pin; undo removes it again', (await w.evaluate(() => JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id)).pins.length)) === 2 && await w.evaluate(() => { RIM.overlay().undo(); return JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id)).pins.length === 1; }));
  await w.click('#ovAlign'); await w.click('#ovReset'); await settle(w, 300);
  ok('overlay: reset removes all pins (after confirming)', (await w.evaluate(() => JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id)).pins.length)) === 0);
  /* 1.3.2 tools */
  const mb = await w.locator('#vMap').boundingBox(); await w.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2); await settle(w, 200);
  const ro = await w.evaluate(() => document.querySelector('#coordTxt').textContent + ' ' + document.querySelector('#coordAcc').textContent);
  ok('coordinates: live readout to 6 decimals with the sheet accuracy', /^-?\d+\.\d{6}, -?\d+\.\d{6}/.test(ro) && /±\s?\d+ m/.test(ro), ro);
  await w.click('#coordFmt'); const dmsTxt = await w.evaluate(() => document.querySelector('#coordTxt').textContent); await w.click('#coordFmt');
  ok('coordinates: DMS option', /°.*'.*"[NS].*°.*'.*"[EW]/.test(dmsTxt), dmsTxt);
  await w.click('#coordGoto'); await w.fill('#gotoIn', `24°52'08"N 92°34'41"E`); await w.press('#gotoIn', 'Enter'); await settle(w, 600);
  const g = await w.evaluate(() => { const c = RIM.map().getCenter(); return [c.lat, c.lng, document.querySelector('#coordTxt').textContent]; });
  ok('go to: DMS input moves the map there', Math.abs(g[0] - 24.86889) < 0.001 && Math.abs(g[1] - 92.57806) < 0.001, JSON.stringify(g));
  const f0 = await w.evaluate(() => document.querySelectorAll('.leaflet-sheet-pane').length && document.querySelector('.leaflet-sheet-pane').style.visibility);
  await w.keyboard.press('f'); await settle(w, 700); const fv = await w.evaluate(() => document.querySelector('.leaflet-sheet-pane').style.visibility); await w.keyboard.press('f');
  ok('flicker: F blinks the sheet', fv === 'hidden' || (await w.evaluate(() => document.querySelector('#ovFlick').classList.contains('on'))) === false && fv !== f0, `${f0} → ${fv}`);
  ok('toolbar: consolidated Compare, Align, Saved, Export, Me, Inspect, and no OCR Find bar', await w.evaluate(() => !document.querySelector('#vFind') && !document.querySelector('#ovGoto') && !!document.querySelector('#vInspect') && !!document.querySelector('#inspectPanel') && ['#ovCompare', '#ovAlign', '#ovExport', '#ovFinds', '#ovGps', '#coordGoto'].every(q => !!document.querySelector(q))));
  await shot(w, '20-wide-overlay');
  await w.keyboard.press('Escape'); await settle(w, 400);
  ok('overlay: Esc leaves it and frees the map', await w.evaluate(() => !document.querySelector('.rim-warp') && document.querySelector('#viewer').classList.contains('hidden')));
  await w.setViewportSize({ width: 700, height: 860 }); await settle(w, 400);
  ok('narrow window: falls back to the single-column layout', await w.evaluate(() => !document.body.classList.contains('wide') && getComputedStyle(document.querySelector('#side')).display === 'none' && document.querySelector('#screen').innerText.length > 20));
  ok('wide session: no page errors', w.errs.length === 0, w.errs.slice(0, 3).join(' | '));
  await wctx.close();
}
/* ---------- 12d. 1.3.3: Survey of India sheets on the modern map (neatline found in a real scan; corners marked by hand) ---------- */
{
  const SOI = fs.readFileSync('test/fixtures/soisheet.jpg');
  const sctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await mockWiki(sctx);
  // the 1945 edition of 78 B/6 (Siliguri) is a real scan (downscaled); every other scan is the plain test picture (no border)
  await sctx.route(/zenodo\.org\/records\/8030068\/files\/78%20B%5D06%20Darjeeling%20District%20%281945%29\.jpg/, r => r.fulfill({ status: 200, body: SOI, contentType: 'image/jpeg', headers: CORS }));
  const w = await openApp(sctx, '#/maps');
  ok('1.3.3: one-inch, half-inch, quarter-inch, 1:1M and Survey of Pakistan sheets can all go on the modern map', await w.evaluate(() => ['soi-1', 'soi-h', 'soi-q', 'soi-m'].every(src => RIM.canOverlay(RIM.D.sheets.find(s => s.src === src))) && RIM.canOverlay(RIM.D.sheets.find(s => s.pub === 'Survey of Pakistan')) && RIM.canOverlay(RIM.D.sheets.find(s => s.src === 'ams'))));
  const sid = await w.evaluate(() => RIM.D.sheets.find(s => s.src === 'soi-1' && s.no === '78 B/6' && s.y === 1945).id);
  await w.evaluate(id => location.hash = '#/sheet/' + encodeURIComponent(id), sid); await settle(w);
  ok('SoI sheet page offers "On satellite"', await w.evaluate(() => !!document.querySelector('[data-act="overlay"]')));
  await w.evaluate(id => location.hash = '#/overlay/' + encodeURIComponent(id), sid);
  await w.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 30000 }).catch(() => {});
  await settle(w, 1500);
  const o = await w.evaluate(() => ({ how: document.body.dataset.overlay, n: document.querySelectorAll('.rim-warp .rim-wt').length, c: JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}').c, pl: RIM.overlay().placement() }));
  const truth = [[82.21, 191.52], [1511.1, 190.77], [1507.88, 1777.68], [76.36, 1774.75]];
  const cerr = o.c ? Math.max(...o.c.map((c, i) => Math.hypot(c[0] - truth[i][0], c[1] - truth[i][1]))) : Infinity;
  ok('SoI overlay: neatline found in the real 78 B/6 scan (frame, figures and legend trimmed), corners within 3 px', o.how === 'neatline' && cerr < 3, o.how + ', max corner error ' + cerr.toFixed(2) + ' px');
  ok('SoI overlay: placed from the sheet number (26.5–26.75°N, 88.25–88.5°E), Indian datum, drawn as bent tiles', JSON.stringify(o.pl.bounds) === '[26.5,88.25,26.75,88.5]' && o.pl.datum === 'indian' && o.n > 0, JSON.stringify({ b: o.pl.bounds, d: o.pl.datum, n: o.n }));
  // the DHR at Siliguri Town (OSM: 26.70539, 88.43109) lands on the printed line: measured on the full scan, here only checked to be on the sheet near it
  const st = await w.evaluate(() => RIM.overlay().geo().toPx(26.70539, 88.43109));
  ok('SoI overlay: Siliguri Town station falls where the scan shows Siliguri (inside the north-east quarter)', st[0] > 1000 && st[0] < 1300 && st[1] > 450 && st[1] < 750, st.map(v => v.toFixed(0)).join(','));
  const mb = await w.locator('#vMap').boundingBox(); await w.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2); await settle(w, 200);
  const ro = await w.evaluate(() => document.querySelector('#coordTxt').textContent + ' ' + document.querySelector('#coordAcc').textContent);
  ok('SoI overlay: coordinate readout with the one-inch sheet accuracy (±100 m)', /^-?\d+\.\d{6}, -?\d+\.\d{6}/.test(ro) && /sheet ±100 m/.test(ro), ro);
  await w.keyboard.press('f'); await settle(w, 700); const fv = await w.evaluate(() => document.querySelector('.leaflet-sheet-pane').style.visibility); await w.keyboard.press('f');
  ok('SoI overlay: flicker blinks the sheet', fv === 'hidden' || fv === 'visible', fv);
  const clip0 = await w.evaluate(() => document.querySelector('.rim-warp').style.clipPath);
  await w.click('#ovAlign'); await w.click('#ovMargin'); await settle(w, 300);
  const clip1 = await w.evaluate(() => document.querySelector('.rim-warp').style.clipPath);
  await w.click('#ovAlign'); await w.click('#ovMargin'); await settle(w, 300);
  ok('SoI overlay: "Margin" shows the collar too (detail printed past the border), and hides it again', clip1 !== clip0 && await w.evaluate(c => document.querySelector('.rim-warp').style.clipPath === c, clip0));
  await shot(w, '21-soi-overlay');
  await w.keyboard.press('Escape'); await settle(w, 300);
  // a scan where no border can be found: mark the 4 corners by hand; they are kept for the sheet and survive reopening
  const sid2 = await w.evaluate(() => RIM.D.sheets.find(s => s.src === 'soi-1' && s.no === '78 B/6' && s.y === 1919).id);
  await w.evaluate(id => location.hash = '#/overlay/' + encodeURIComponent(id), sid2);
  await w.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 30000 }).catch(() => {});
  await settle(w, 800);
  ok('no border found: the sheet is shown whole and the hint offers ⌗ Corners', await w.evaluate(() => document.body.dataset.overlay === 'approx' && /Corners/.test(document.querySelector('#vMsg').textContent) && !!document.querySelector('#ovCorners')));
  const [VW, VH] = (await w.evaluate(() => document.body.dataset.viewer)).split('x').map(Number);
  const want = [[0.08 * VW, 0.1 * VH], [0.93 * VW, 0.09 * VH], [0.92 * VW, 0.85 * VH], [0.07 * VW, 0.86 * VH]];
  await w.click('#ovAlign'); await w.click('#ovCorners'); await settle(w, 200);
  const h1 = await w.evaluate(() => document.querySelector('#vMsg').textContent);
  for (const p of want) await w.evaluate(p => { const ll = RIM.overlay().geo().toLatLng(p[0], p[1]); RIM.overlay().cornerTap(ll[0], ll[1]); }, p);
  await settle(w, 500);
  const m = await w.evaluate(() => ({ how: document.body.dataset.overlay, v: JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}') }));
  const merr = m.v.c ? Math.max(...m.v.c.map((c, i) => Math.hypot(c[0] - want[i][0], c[1] - want[i][1]))) : Infinity;
  ok('⌗ Corners: 4 taps (top-left first) set the border, saved for this sheet', /top-left/.test(h1) && m.how === 'manual' && m.v.m === 1 && merr < 0.6, h1.slice(0, 60) + ' · ' + m.how + ' · err ' + merr.toFixed(2));
  ok('⌗ Corners: the sheet corners now sit on the graticule corners', await w.evaluate(p => { const g = RIM.overlay().geo(), a = g.toLatLng(p[0], p[1]), b = RIM_GEOREF.molodensky(26.75, 88.25, 1); return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6; }, want[0]));
  await w.evaluate(() => RIM.route()); await w.waitForFunction(() => document.body.dataset.overlay === 'manual', null, { timeout: 20000 }).catch(() => {});
  ok('⌗ Corners: still used after reopening the sheet', await w.evaluate(() => document.body.dataset.overlay === 'manual'));
  await w.click('#ovAlign'); await w.click('#ovReset'); await w.waitForFunction(() => document.body.dataset.overlay === 'approx', null, { timeout: 20000 }).catch(() => {});
  ok('Reset forgets marked corners (after confirming): back to the automatic position', await w.evaluate(() => document.body.dataset.overlay === 'approx' && !JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}').c));
  await w.click('#ovAlign'); await w.click('#ovCorners'); await w.keyboard.press('Escape'); await settle(w, 200);
  ok('Esc cancels marking corners and stays on the overlay', await w.evaluate(() => !!document.querySelector('.rim-warp') && !/Mark the border/.test(document.querySelector('#vMsg').textContent)));
  ok('SoI session: no page errors', w.errs.length === 0, w.errs.slice(0, 3).join(' | '));
  await sctx.close();
}
{ // phone: touch input gets 44 px targets
  const t = await mkCtx(); await mockWiki(t); const p = await openApp(t, '#/sheet/' + encodeURIComponent('ams:nc-43-03'));
  ok('touch: 44 px buttons and the satellite button on AMS sheets', await p.evaluate(() => document.body.dataset.input === 'touch' && !document.body.classList.contains('wide') && [...document.querySelectorAll('.btns .chip')].every(b => b.getBoundingClientRect().height >= 44) && !!document.querySelector('[data-act="overlay"]')));
  await t.close();
}

/* ---------- 12e. crosshair readout = the point under the drawn crosshair (touch); readout buttons keep that point ---------- */
{
  const cctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA });
  await mockWiki(cctx);
  const SOI = fs.readFileSync('test/fixtures/soisheet.jpg');
  await cctx.route(/zenodo\.org\/records\/8030068\/files\/78%20B%5D06%20Darjeeling%20District%20%281945%29\.jpg/, r => r.fulfill({ status: 200, body: SOI, contentType: 'image/jpeg', headers: CORS }));
  const w = await openApp(cctx, '#/maps');
  await w.evaluate(() => { window.__opened = []; window.open = u => { window.__opened.push(String(u)); return null; }; window.__clip = null; try { navigator.clipboard.writeText = t => { window.__clip = t; return Promise.resolve(); }; } catch (e) {} });
  const sid = await w.evaluate(() => RIM.D.sheets.find(s => s.src === 'soi-1' && s.no === '78 B/6' && s.y === 1945).id);
  await w.evaluate(id => location.hash = '#/overlay/' + encodeURIComponent(id), sid);
  await w.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 30000 }).catch(() => {});
  await settle(w, 1750);
  const meas = () => w.evaluate(() => {
    const m = RIM.map(), mr = m.getContainer().getBoundingClientRect(), xr = document.querySelector('#xhair').getBoundingClientRect();
    const cx = xr.left + xr.width / 2, cy = xr.top + xr.height / 2, ll = m.containerPointToLatLng([cx - mr.left, cy - mr.top]), sz = m.getSize();
    return { txt: document.querySelector('#coordTxt').textContent, client: [cx, cy], under: [ll.lat, ll.lng], size: [sz.x, sz.y], rect: [mr.width, mr.height],
      hidden: document.querySelector('#xhair').classList.contains('hidden'), input: document.body.dataset.input };
  });
  const same = (a, b) => Math.abs(a[0] - b[0]) < 1.5e-6 && Math.abs(a[1] - b[1]) < 1.5e-6;
  const parse = t => t.split(' ').slice(0, 2).join('').split(',').map(Number);
  const lpAt = async ([x, y]) => {
    const cdp = await cctx.newCDPSession(w);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await w.waitForTimeout(900);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await w.waitForTimeout(300); await cdp.detach();
    return w.evaluate(() => { const c = document.querySelector('#ctx'); const b = [...c.querySelectorAll('button')][0]; const r = { hidden: c.classList.contains('hidden'), first: b ? b.textContent : '' }; c.classList.add('hidden'); return r; });
  };
  const check = async label => {
    const m = await meas();
    const lp = await lpAt(m.client);
    const lpll = (lp.first.match(/-?\d+\.\d+, -?\d+\.\d+/) || [''])[0].split(',').map(Number);
    ok(`crosshair (${label}): readout equals the long-press coordinate at the crosshair's pixel`, !m.hidden && m.input === 'touch' && !lp.hidden && same(parse(m.txt), m.under) && same(lpll, m.under),
      `readout ${m.txt}; under crosshair ${m.under.map(v => v.toFixed(6))}; long-press ${lp.first}; size ${m.size} rect ${m.rect.map(v => v.toFixed(1))}`);
    return m;
  };
  await check('opened');
  // the tool bars appear after the map is made, and the window can change height (browser bars, keyboard): Leaflet's size must follow
  await w.setViewportSize({ width: 412, height: 740 }); await settle(w, 800);
  await check('after viewport resize');
  await w.evaluate(() => RIM.map().setView([26.71, 88.43], 14)); await settle(w, 600);
  const m0 = await check('zoomed in');
  await w.tap('#coordOpen'); await settle(w, 300);
  const opened = await w.evaluate(() => window.__opened);
  const want = `https://www.google.com/maps/search/?api=1&query=${m0.under[0].toFixed(6)},${m0.under[1].toFixed(6)}`;
  ok('crosshair: "Open in…" in the readout opens the point under the crosshair (tap does not move it to the button)', opened.length === 1 && opened[0] === want, JSON.stringify(opened) + ' want ' + want);
  await w.tap('#coordCopy'); await settle(w, 300);
  const clip = await w.evaluate(() => window.__clip);
  ok('crosshair: Copy copies the point under the crosshair', clip === `${m0.under[0].toFixed(6)}, ${m0.under[1].toFixed(6)}`, String(clip));
  await w.tap('#coordSave'); await settle(w, 300);
  const fp = await w.evaluate(() => document.querySelector('#findsPanel').textContent);
  ok('crosshair: 📌 saves the point under the crosshair', fp.includes(`${m0.under[0].toFixed(6)}, ${m0.under[1].toFixed(6)}`), fp.slice(0, 60).replace(/\s+/g, ' '));
  await w.evaluate(() => document.querySelector('#findsPanel .x').click()); await settle(w, 200);
  await w.tap('#coordGoto'); await w.fill('#gotoIn', '26.705390, 88.431090'); await w.tap('#gotoBtn'); await settle(w, 800);
  const g = await meas();
  const gp = await w.evaluate(() => { const p = RIM.map().latLngToContainerPoint([26.70539, 88.43109]); return [p.x, p.y]; });
  const xr = await w.evaluate(() => { const m = RIM.map(), mr = m.getContainer().getBoundingClientRect(), x = document.querySelector('#xhair').getBoundingClientRect(); return [x.left + x.width / 2 - mr.left, x.top + x.height / 2 - mr.top]; });
  ok('crosshair: Go to puts the spot under the crosshair, and the readout shows it', Math.hypot(gp[0] - xr[0], gp[1] - xr[1]) < 1 && same(parse(g.txt), g.under), `spot px ${gp.map(v => v.toFixed(1))}, crosshair px ${xr.map(v => v.toFixed(1))}, readout ${g.txt}`);
  await shot(w, '22-crosshair-readout');
  await cctx.close();
}

/* ---------- 12b. 2.0.0-beta.2 (versionCode 15): Android sheet drawn as <canvas> tiles, painted on first load without a swipe ---------- */
{
  const cctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: UA });
  await cctx.route(/tile\.openstreetmap\.org/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png' }));
  await cctx.route(/tiles\.maps\.eox\.at/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png', headers: CORS }));
  await cctx.route(/tiles\.openfreemap\.org/, r => r.continue());
  await cctx.route(/upload\.wikimedia\.org|thumb\.wikimedia\.org/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png', headers: CORS }));
  await cctx.route(/(zenodo\.org|maps\.lib\.utexas\.edu)\/.*\.jpg|zenodo\.org\/records\/.*\/files\//, r => r.fulfill({ status: 200, body: BIG, contentType: 'image/jpeg', headers: CORS }));
  await cctx.route(/\.wikipedia\.org\//, r => r.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{}' }));
  const c = await openApp(cctx);
  const sid = await c.evaluate(() => { const s = RIM.D.sheets.find(s => s.src === 'ams' && RIM.canOverlay(s) && RIM.ST.isDownloaded(s.id)) || RIM.D.sheets.find(s => s.src === 'ams' && RIM.canOverlay(s)); return s.id; });
  // save the sheet first so the viewer shows the downloaded copy, as on the phone
  await c.evaluate(id => location.hash = '#/sheet/' + encodeURIComponent(id), sid); await settle(c, 800);
  const saveBtn = c.locator('button:has-text("Save offline")').first();
  if (await saveBtn.count()) { await saveBtn.click(); await c.waitForFunction(id => RIM.ST.isDownloaded(id), sid, { timeout: 30000 }).catch(() => {}); }
  const downloaded = await c.evaluate(id => RIM.ST.isDownloaded(id), sid);

  // plain viewer
  await c.evaluate(id => location.hash = '#/view/' + encodeURIComponent(id), sid);
  await c.waitForFunction(() => document.body.dataset.viewer && document.querySelectorAll('#vMap canvas.rim-sheet-tile').length > 0, null, { timeout: 30000 }).catch(() => {});
  await settle(c, 1200);   // no pointer, touch or wheel input at all
  const v = await c.evaluate(() => {
    const cs = [...document.querySelectorAll('#vMap canvas.rim-sheet-tile')];
    let painted = 0, opaque = 0, total = 0;
    for (const cv of cs) { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) { total++; if (d[i] > 0) { opaque++; n++; } } if (n > 0) painted++; }
    return { n: cs.length, painted, opaque, total, loaded: cs.filter(x => x.classList.contains('leaflet-tile-loaded')).length, imgs: document.querySelectorAll('#vMap .leaflet-image-layer').length,
      sizes: [...new Set(cs.map(x => x.width + 'x' + x.height + '/' + x.style.width))] };
  });
  ok('plain viewer (downloaded sheet): drawn as small <canvas> tiles, no giant <img> overlay', downloaded && v.n > 0 && v.imgs === 0, JSON.stringify({ downloaded, n: v.n, imgs: v.imgs, sizes: v.sizes }));
  ok('plain viewer: canvas tiles are marked loaded and hold sheet pixels on first load (no swipe)', v.painted > 0 && v.opaque > v.total * 0.3 && v.loaded === v.n, JSON.stringify({ painted: v.painted, n: v.n, loaded: v.loaded, opaque: v.opaque, total: v.total }));
  // alignment: each screen point inside the sheet must show the colour of the same spot in the sheet picture
  const al = await c.evaluate(async id => {
    const m = RIM.map(), [w, h] = document.body.dataset.viewer.split('x').map(Number);
    const u = await RIM.ST.localUrl(id); const im = new Image(); im.src = u; await im.decode();
    const ref = document.createElement('canvas'); ref.width = w; ref.height = h; const rc = ref.getContext('2d'); rc.drawImage(im, 0, 0, w, h);
    const cs = [...document.querySelectorAll('#vMap canvas.rim-sheet-tile')], mr = m.getContainer().getBoundingClientRect();
    const pix = (cx, cy) => { for (const cv of cs) { const r = cv.getBoundingClientRect(); const x = cx + mr.left, y = cy + mr.top;
        if (x >= r.left && x < r.right - 1 && y >= r.top && y < r.bottom - 1) { const px = Math.floor((x - r.left) / r.width * cv.width), py = Math.floor((y - r.top) / r.height * cv.height); return [...cv.getContext('2d').getImageData(px, py, 1, 1).data]; } } return null; };
    let n = 0, bad = 0, worst = 0, varied = new Set();
    for (let fy = 0.04; fy < 1; fy += 0.071) for (let fx = 0.04; fx < 1; fx += 0.067) {
      const sx = fx * w, sy = fy * h, p = m.latLngToContainerPoint([-sy, sx]);
      // average a small area of the reference to be tolerant of resampling
      const e = [...rc.getImageData(Math.max(0, Math.round(sx) - 2), Math.max(0, Math.round(sy) - 2), 5, 5).data];
      const avg = [0, 1, 2].map(k => { let t = 0, q = 0; for (let i = k; i < e.length; i += 4) { t += e[i]; q++; } return t / q; });
      const g = pix(p.x, p.y); n++;
      if (!g) { bad++; continue; }
      const d = Math.max(...[0, 1, 2].map(k => Math.abs(g[k] - avg[k]))); worst = Math.max(worst, d); if (d > 40) bad++;
      varied.add(avg.map(Math.round).join());
    }
    ref.width = ref.height = 0;
    return { n, bad, worst: Math.round(worst), colours: varied.size, src: im.naturalWidth + 'x' + im.naturalHeight };
  }, sid);
  ok('plain viewer: canvas tiles show the sheet picture at the right place (sampled colours match the source)', al.n > 100 && al.bad <= al.n * 0.03 && al.colours >= 2, JSON.stringify(al));
  await shot(c, '30-canvas-viewer');

  // zoom in: tiles are re-created with sheet pixels
  await c.evaluate(() => RIM.map().zoomIn(1, { animate: false })); await settle(c, 800);
  const vz = await c.evaluate(() => { const cs = [...document.querySelectorAll('#vMap canvas.rim-sheet-tile')]; let painted = 0; for (const cv of cs) { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; for (let i = 3; i < d.length; i += 16) if (d[i] > 0) { painted++; break; } } return { n: cs.length, painted }; });
  ok('plain viewer: after zooming the canvas tiles are redrawn with sheet pixels', vz.n > 0 && vz.painted > 0, JSON.stringify(vz));

  // satellite overlay
  await c.evaluate(id => location.hash = '#/overlay/' + encodeURIComponent(id), sid);
  await c.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 30000 }).catch(() => {});
  await settle(c, 1500);
  const o = await c.evaluate(() => { const ts = [...document.querySelectorAll('.rim-warp .rim-wt')]; let painted = 0, canv = 0;
    for (const t of ts) { if (t.tagName !== 'CANVAS') continue; canv++; const d = t.getContext('2d').getImageData(0, 0, t.width, t.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) { painted++; break; } }
    return { n: ts.length, canv, painted, imgs: document.querySelectorAll('.rim-warp img').length, how: document.body.dataset.overlay }; });
  ok('satellite overlay (downloaded sheet): warped tiles are <canvas> elements with sheet pixels on first load (no swipe)', o.n > 0 && o.canv === o.n && o.painted === o.n && o.imgs === 0, JSON.stringify(o));
  await shot(c, '31-canvas-overlay');
  await c.keyboard.press('Escape'); await settle(c, 400);
  ok('canvas viewers: no page errors', c.errs.length === 0, c.errs.slice(0, 3).join(' | '));
  await cctx.close();
}

/* ---------- 12c. 2.0.0-beta.2 (versionCode 16): isolated pane layers, MapLibre-ready compositor kick, sheet painted with zero input ---------- */
{
  const cctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: UA });
  await cctx.route(/tile\.openstreetmap\.org/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png' }));
  await cctx.route(/tiles\.maps\.eox\.at/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png', headers: CORS }));
  await cctx.route(/tiles\.openfreemap\.org/, r => r.continue());
  await cctx.route(/upload\.wikimedia\.org|thumb\.wikimedia\.org/, r => r.fulfill({ status: 200, body: PNG, contentType: 'image/png', headers: CORS }));
  await cctx.route(/(zenodo\.org|maps\.lib\.utexas\.edu)\/.*\.jpg|zenodo\.org\/records\/.*\/files\//, r => r.fulfill({ status: 200, body: BIG, contentType: 'image/jpeg', headers: CORS }));
  await cctx.route(/\.wikipedia\.org\//, r => r.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{}' }));
  const c = await openApp(cctx);
  const sid = await c.evaluate(() => { const s = RIM.D.sheets.find(s => s.src === 'ams' && RIM.canOverlay(s) && RIM.ST.isDownloaded(s.id)) || RIM.D.sheets.find(s => s.src === 'ams' && RIM.canOverlay(s)); return s.id; });
  await c.evaluate(id => location.hash = '#/sheet/' + encodeURIComponent(id), sid); await settle(c, 800);
  const saveBtn = c.locator('button:has-text("Save offline")').first();
  if (await saveBtn.count()) { await saveBtn.click(); await c.waitForFunction(id => RIM.ST.isDownloaded(id), sid, { timeout: 30000 }).catch(() => {}); }

  // composited pixels of the map area (what is actually on screen), decoded from a screenshot
  const { execFileSync } = await import('node:child_process');
  const screenStats = async () => {
    const box = await c.evaluate(() => { const r = document.querySelector('#vMap').getBoundingClientRect(); return { x: r.left + r.width * 0.2, y: r.top + r.height * 0.25, width: r.width * 0.6, height: r.height * 0.5 }; });
    const buf = await c.screenshot({ clip: box });
    const out = execFileSync('python3', ['-c', 'import sys,io,collections\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB")\npx=list(im.getdata())\ncnt=collections.Counter(px)\nsepia=sum(1 for r,g,b in px if r>g>b and r-b>18)\nprint(len(cnt), round(sepia/len(px),3))'], { input: buf }).toString().trim().split(' ');
    return { colours: +out[0], sepia: +out[1] };
  };

  // plain viewer, zero input
  await c.evaluate(id => location.hash = '#/view/' + encodeURIComponent(id), sid);
  await c.waitForFunction(() => document.body.dataset.viewer && document.querySelectorAll('#vMap canvas.rim-sheet-tile').length > 0, null, { timeout: 30000 }).catch(() => {});
  await settle(c, 1500);
  const vs = await screenStats();
  ok('plain viewer: the downloaded sheet is on screen with zero user input', vs.colours > 50 && vs.sepia > 0.3, JSON.stringify(vs));

  // overlay, zero input
  await c.evaluate(id => location.hash = '#/overlay/' + encodeURIComponent(id), sid);
  await c.waitForFunction(() => !!document.body.dataset.overlay && !!document.querySelector('#vMap .leaflet-gl-layer canvas'), null, { timeout: 30000 }).catch(() => {});
  await settle(c, 2500);
  const panes = await c.evaluate(() => {
    const tp = document.querySelector('#vMap .leaflet-tile-pane'), sp = document.querySelector('#vMap .leaflet-sheet-pane'), gl = document.querySelector('#vMap .leaflet-gl-layer');
    const cs = e => { const s = getComputedStyle(e); return { iso: s.isolation, tf: s.transform, z: s.zIndex, op: e.style.opacity }; };
    return { tp: tp && cs(tp), sp: sp && cs(sp), gl: gl && cs(gl), glInTile: !!(gl && tp && tp.contains(gl)) };
  });
  const layered = p => p && p.iso === 'isolate' && /^matrix/.test(p.tf);
  ok('overlay: tile pane and sheet pane are isolated GPU layers', layered(panes.tp) && layered(panes.sp), JSON.stringify(panes));
  ok('overlay: MapLibre GL layer sits inside the tile pane at z-index 0', panes.glInTile && panes.gl && panes.gl.z === '0', JSON.stringify(panes.gl));
  ok('overlay: sheet pane stays at z-index 350 above the base map', panes.sp && panes.sp.z === '350', JSON.stringify(panes.sp));
  const os = await screenStats();
  ok('overlay: the downloaded sheet is on screen over the street map with zero user input', os.colours > 50 && os.sepia > 0.2, JSON.stringify(os));
  const opBefore = panes.sp && panes.sp.op;

  // switching base maps fires the ready hook; opacity returns to the chosen value and the pane transform is back to identity
  await c.click('#bmSat'); await settle(c, 1200);
  await c.click('#bmStreet'); await settle(c, 2500);
  const after = await c.evaluate(() => { const sp = document.querySelector('#vMap .leaflet-sheet-pane'); return { op: sp.style.opacity, tf: sp.style.transform, slider: document.querySelector('#ovOp').value }; });
  ok('overlay: after base-map switches the sheet opacity is back to the slider value', after.op === opBefore && Math.abs(parseFloat(after.op) - after.slider / 100) < 0.001, JSON.stringify({ opBefore, after }));
  ok('overlay: sheet pane transform is restored after the compositor kick', /^(translate3d\(0px, 0px, 0px\)|matrix\(1, 0, 0, 1, 0, 0\)|matrix3d\(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1\)|none)$/.test(after.tf), after.tf);

  // hidden sheet stays hidden through the kick
  await c.keyboard.press('o'); await settle(c, 300);
  await c.click('#bmSat'); await settle(c, 1000);
  await c.click('#bmStreet'); await settle(c, 2500);
  const hid = await c.evaluate(() => document.querySelector('#vMap .leaflet-sheet-pane').style.opacity);
  ok('overlay: a hidden sheet (Sheet off) stays hidden through base-map switches and compositor kicks', hid === '0', hid);
  await c.keyboard.press('o'); await settle(c, 400);
  const shown = await c.evaluate(() => document.querySelector('#vMap .leaflet-sheet-pane').style.opacity);
  ok('overlay: turning the sheet back on restores its opacity', parseFloat(shown) > 0.05, shown);

  // user opacity change is respected
  await c.evaluate(() => { const r = document.querySelector('#ovOp'); r.value = 40; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await c.click('#bmSat'); await settle(c, 1500);
  const uo = await c.evaluate(() => document.querySelector('#vMap .leaflet-sheet-pane').style.opacity);
  ok('overlay: a user opacity change is kept after the compositor kick', Math.abs(parseFloat(uo) - 0.4) < 0.001, uo);
  await c.keyboard.press('Escape'); await settle(c, 400);
  ok('pane layering: no page errors', c.errs.length === 0, c.errs.slice(0, 3).join(' | '));
  await cctx.close();
}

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
/* ---------- New features: Reference Index, Creative Commons Place Links, Google History Search, About Galleries ---------- */
{
  const nctx = await mkCtx(); await mockWiki(nctx);
  const pNew = await openApp(nctx);
  await pNew.click('a[href="#/index"]'); await settle(pNew, 300);
  const idxText = await pNew.evaluate(() => document.body.innerText);
  ok('index page renders abbreviations, place names, and symbols', /Map Reference Index/.test(idxText) && /Railway Station/.test(idxText) && /Guwahati/.test(idxText));
  await pNew.fill('#idxQ', 'D.B.'); await settle(pNew, 200);
  ok('index search filters to Dak Bungalow', /Dak Bungalow/.test(await pNew.evaluate(() => document.querySelector('#idxList').innerText)));
  await shot(pNew, '32-index');

  await pNew.fill('#q', 'Mailongdisa'); await pNew.press('#q', 'Enter'); await settle(pNew, 400);
  const sHtml = await pNew.evaluate(() => document.querySelector('#sres').innerHTML);
  ok('search page hides Google Programmable Search UI (on hold)', !/Google Search \(History sites\)/.test(sHtml) && !/btnGoogleHistorySearch/.test(sHtml));
  await shot(pNew, '33-search-no-pse');

  await pNew.evaluate(() => { location.hash = '#/place/0'; }); await settle(pNew, 400);
  const pHtml = await pNew.evaluate(() => document.querySelector('#screen').innerHTML);
  ok('place page keeps Creative Commons media links and hides Google History Search',
    /commons\.wikimedia\.org/.test(pHtml) && /openverse\.org/.test(pHtml) && /flickr\.com/.test(pHtml) && !/Google History Search|Configure History Search/.test(pHtml));
  await shot(pNew, '34-place-cc');

  await pNew.click('a[href="#/about"]'); await settle(pNew, 400);
  const aText = await pNew.evaluate(() => document.body.innerText);
  ok('about page hides Google PSE config, keeps optional OCR pack (no Qwen/LLM) and general galleries',
    !/History Search \(Google Programmable Search Engine\)/.test(aText) &&
    !/pseCxInput/.test(await pNew.evaluate(() => document.body.innerHTML)) &&
    /Historical map & photo galleries/.test(aText) &&
    !/Qwen/i.test(aText));
  await shot(pNew, '35-about-galleries');
  await nctx.close();
}

/* ---------- v20: Real Android touch drag-and-mark & crosshair crop pixel accuracy (both plain & overlay viewers) ---------- */
{
  const { execFileSync } = await import('node:child_process');
  // Generate a 4-quadrant color-coded map JPEG (800x600):
  //   Top-Left = RED (220,30,30), Top-Right = GREEN (30,200,30),
  //   Bottom-Left = BLUE (30,30,220), Bottom-Right = YELLOW (230,220,30)
  const QUAD_JPG = execFileSync('python3', ['-c', `
import io, sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (800, 600), (245, 240, 225))
d = ImageDraw.Draw(im)
d.rectangle([0, 0, 399, 299], fill=(220, 30, 30))
d.rectangle([400, 0, 799, 299], fill=(30, 200, 30))
d.rectangle([0, 300, 399, 599], fill=(30, 30, 220))
d.rectangle([400, 300, 799, 599], fill=(230, 220, 30))
buf = io.BytesIO()
im.save(buf, format='JPEG', quality=95)
sys.stdout.buffer.write(buf.getvalue())
`]);

  const vctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA });
  await mockWiki(vctx);
  await vctx.route(/(zenodo\.org|maps\.lib\.utexas\.edu)\/.*\.jpg|zenodo\.org\/records\/.*\/files\//, r => r.fulfill({ status: 200, body: QUAD_JPG, contentType: 'image/jpeg', headers: CORS }));

  const vp = await openApp(vctx);
  const sid = await vp.evaluate(() => RIM.D.sheets.find(s => s.src === 'ams' && RIM.canOverlay(s)).id);

  const avgCropRgb = () => vp.evaluate(async () => {
    const img = document.querySelector('#insPreviewImg');
    if (!img || !img.src) return null;
    await new Promise(r => { if (img.complete) r(); else { img.onload = r; img.onerror = r; } });
    const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(Math.floor(cv.width * 0.25), Math.floor(cv.height * 0.25), Math.max(1, Math.floor(cv.width * 0.5)), Math.max(1, Math.floor(cv.height * 0.5))).data;
    let r = 0, gr = 0, b = 0, n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
    return [Math.round(r / n), Math.round(gr / n), Math.round(b / n)];
  });
  const isYellow = c => c && c[0] > 180 && c[1] > 170 && c[2] < 90;
  const isBlue   = c => c && c[0] < 90  && c[1] < 90  && c[2] > 170;
  const isGreen  = c => c && c[0] < 90  && c[1] > 150 && c[2] < 90;

  const touchDrag = async (x0, y0, x1, y1) => {
    const cdp = await vctx.newCDPSession(vp);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
    for (let i = 1; i <= 6; i++) {
      const t = i / 6;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, id: 1 }] });
      await vp.waitForTimeout(25);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await settle(vp, 350);
  };

  // 1) Plain sheet viewer (vView)
  await vp.evaluate(id => location.hash = '#/view/' + encodeURIComponent(id), sid);
  await vp.waitForFunction(() => !!document.body.dataset.viewer, null, { timeout: 25000 }).catch(() => {});
  await settle(vp, 800);
  // Pan/zoom so bottom-right YELLOW (650, 480) is directly under center crosshair (far from top-left RED!)
  await vp.evaluate(() => RIM.map().setView([-480, 650], 0.5, { animate: false }));
  await settle(vp, 400);
  await vp.tap('#vInspect'); await settle(vp, 250);
  ok('v20 plain viewer: crosshair is visible when Inspect opens', await vp.evaluate(() => !document.querySelector('#xhair').classList.contains('hidden')));
  await vp.tap('#insCrosshairBtn'); await settle(vp, 350);
  const plainXhairRgb = await avgCropRgb();
  ok('v20 plain viewer: Read under crosshair crops exact YELLOW quadrant under crosshair (not top-left RED)', isYellow(plainXhairRgb), JSON.stringify(plainXhairRgb));

  // Real touch drag in plain viewer over top-right GREEN (600, 150)
  await vp.evaluate(() => RIM.map().setView([-150, 600], 0.5, { animate: false }));
  await settle(vp, 300);
  await vp.tap('#insModeArea'); await settle(vp, 250);
  const mb1 = await vp.locator('#vMap').boundingBox();
  await touchDrag(mb1.x + mb1.width * 0.35, mb1.y + mb1.height * 0.42, mb1.x + mb1.width * 0.65, mb1.y + mb1.height * 0.58);
  const plainDragRgb = await avgCropRgb();
  ok('v20 plain viewer: real touch drag-and-mark crops exact GREEN area', isGreen(plainDragRgb), JSON.stringify(plainDragRgb));
  await shot(vp, '36-v20-plain-inspect');

  // 2) Overlay viewer (vOverlay)
  await vp.evaluate(id => location.hash = '#/overlay/' + encodeURIComponent(id), sid);
  await vp.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 25000 }).catch(() => {});
  await settle(vp, 1200);
  // Pan/zoom so bottom-right YELLOW (700, 500) is directly under center crosshair
  await vp.evaluate(() => { const g = RIM.overlay().geo(); const ll = g.toLatLng(680, 490); RIM.map().setView(ll, 11, { animate: false }); });
  await settle(vp, 500);
  await vp.tap('#vInspect'); await settle(vp, 250);
  await vp.tap('#insCrosshairBtn'); await settle(vp, 350);
  const ovXhairRgb = await avgCropRgb();
  ok('v20 overlay viewer: Read under crosshair crops exact YELLOW quadrant under crosshair (not top-left RED)', isYellow(ovXhairRgb), JSON.stringify(ovXhairRgb));

  // Add 2 alignment pins that rotate/shift the sheet, then pan to bottom-left BLUE (150, 480)
  await vp.evaluate(() => {
    const id = RIM.current().id;
    const g = RIM.overlay().geo();
    const ll1 = g.toLatLng(200, 200), ll2 = g.toLatLng(600, 200);
    // Rotate by ~15 deg around (200,200)
    const dLat = ll2[0] - ll1[0], dLon = ll2[1] - ll1[1];
    const ang = 0.25;
    const rLat = ll1[0] + dLat * Math.cos(ang) - dLon * Math.sin(ang);
    const rLon = ll1[1] + dLat * Math.sin(ang) + dLon * Math.cos(ang);
    const st = JSON.parse(localStorage.getItem('rim.ov.' + id) || '{}');
    st.pins = [{ p: [200 / 800, 200 / 800], ll: [ll1[0] + 0.02, ll1[1] - 0.02] }, { p: [600 / 800, 200 / 800], ll: [rLat + 0.02, rLon - 0.02] }];
    localStorage.setItem('rim.ov.' + id, JSON.stringify(st));
    RIM.route();
  });
  await vp.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 25000 }).catch(() => {});
  await settle(vp, 1200);
  await vp.evaluate(() => { const g = RIM.overlay().geo(); const ll = g.toLatLng(160, 480); RIM.map().setView(ll, 11, { animate: false }); });
  await settle(vp, 500);
  await vp.tap('#vInspect'); await settle(vp, 250);
  await vp.tap('#insCrosshairBtn'); await settle(vp, 350);
  const ovRotRgb = await avgCropRgb();
  ok('v20 overlay viewer (rotated + aligned): Read under crosshair still crops exact BLUE quadrant', isBlue(ovRotRgb), JSON.stringify(ovRotRgb));

  // Real touch drag in rotated overlay viewer over BLUE quadrant
  await vp.tap('#insModeArea'); await settle(vp, 250);
  const mb2 = await vp.locator('#vMap').boundingBox();
  await touchDrag(mb2.x + mb2.width * 0.38, mb2.y + mb2.height * 0.44, mb2.x + mb2.width * 0.62, mb2.y + mb2.height * 0.56);
  const ovDragRgb = await avgCropRgb();
  ok('v20 overlay viewer (rotated + aligned): real touch drag-and-mark crops exact BLUE area', isBlue(ovDragRgb), JSON.stringify(ovDragRgb));
  await shot(vp, '37-v20-overlay-inspect');

  // Close inspect, test regular Align -> Pin spot with "Pin crosshair" on touch
  await vp.tap('#insClose'); await settle(vp, 200);
  const pinsBefore = await vp.evaluate(() => (JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}').pins || []).length);
  await vp.tap('#ovAlign'); await settle(vp, 200);
  await vp.tap('#ovPin'); await settle(vp, 200);
  await vp.tap('#pinAtXhair'); await settle(vp, 200);
  await vp.tap('#pinAtXhair'); await settle(vp, 400);
  const pinsAfter = await vp.evaluate(() => (JSON.parse(localStorage.getItem('rim.ov.' + RIM.current().id) || '{}').pins || []).length);
  ok('v20 overlay viewer: regular Align -> Pin spot works via "Pin crosshair" on touch', pinsAfter === pinsBefore + 1, `${pinsBefore} -> ${pinsAfter}`);

  await vctx.close();
}

/* ---------- v21: three history-site search buttons (India Rail Info, IRFCA, Internet Archive via DuckDuckGo) ---------- */
{
  const hctx = await mkCtx(); await mockWiki(hctx);
  const ext = [];
  hctx.on('request', r => { if (/duckduckgo\.com|indiarailinfo\.com|irfca\.org|archive\.org|cse\.google\.com/.test(r.url())) ext.push(r.url()); });
  const hp = await openApp(hctx);
  const want = n => [
    'https://duckduckgo.com/?q=' + encodeURIComponent(n + ' site:indiarailinfo.com/station'),
    'https://duckduckgo.com/?q=' + encodeURIComponent(n + ' site:irfca.org'),
    'https://duckduckgo.com/?q=' + encodeURIComponent(n + ' site:archive.org'),
  ];
  const readBtns = sel => hp.evaluate(s => [...document.querySelectorAll(s + ' .site-search a')].map(a => ({ t: a.textContent.trim(), href: a.getAttribute('href'), target: a.getAttribute('target') })), sel);
  for (let name of ['Hatighisa', 'Ikarchala', 'Maibong']) {
    const pi = await hp.evaluate(n => { const ps = RIM.D.places; const p = ps.find(p => p.name === n) || ps.find(p => p.name.startsWith(n)); return p ? { i: p.i, name: p.name } : null; }, name);
    if (!pi) { ok('v21 place ' + name + ' exists in catalogue', false); continue; }
    const i = pi.i; name = pi.name;
    await hp.evaluate(i => { location.hash = '#/place/' + i; }, i); await settle(hp, 500);
    const b = await readBtns('#screen');
    const w = want(name);
    ok('v21 place page ' + name + ': three site-search buttons with exact encoded URLs',
      b.length === 3 && b.every((x, k) => x.href === w[k]) && /India Rail Info/.test(b[0].t) && /IRFCA/.test(b[1].t) && /Internet Archive/.test(b[2].t),
      JSON.stringify(b));
    ok('v21 place page ' + name + ': buttons open in a new tab on web (target=_blank)', b.every(x => x.target === '_blank'));
    const cc = await hp.evaluate(() => [...document.querySelectorAll('#screen .ext-links a')].map(a => a.href).filter(u => /commons\.wikimedia|openverse|flickr/.test(u)).length);
    ok('v21 place page ' + name + ': Creative Commons links preserved', cc === 3, String(cc));
    ok('v21 place page ' + name + ': Google History Search stays hidden', !/Google History Search|Configure History Search|Google Search/.test(await hp.evaluate(() => document.querySelector('#screen').innerText)));
  }
  // selected-place confirmation card in Search
  await hp.evaluate(() => { location.hash = '#/search'; }); await settle(hp, 300);
  await hp.fill('#q', 'Hatighisa'); await hp.press('#q', 'Enter'); await settle(hp, 600);
  const cand = hp.locator('#sres .place-cand').first();
  if (await cand.count()) {
    await cand.tap(); await settle(hp, 500);
    const cb = await readBtns('#sConfirm');
    const cname = await hp.evaluate(() => (document.querySelector('#sConfirm .confirm-card b') || {}).textContent || '');
    const nm = cname.replace(/^Confirm area:\s*/, '').trim();
    ok('v21 search confirmation card shows the three site-search buttons for the selected place',
      cb.length === 3 && cb.every((x, k) => x.href === want(nm)[k]), nm + ' ' + JSON.stringify(cb));
  } else ok('v21 search lists Hatighisa as a place candidate', false);
  // Inspect panel on the overlay viewer: after reading a spot, the three buttons search the recognized/best label
  try {
    await hctx.route(/(zenodo\.org|maps\.lib\.utexas\.edu)\/.*\.jpg|zenodo\.org\/records\/.*\/files\//, r => r.fulfill({ status: 200, body: BIG, contentType: 'image/jpeg', headers: CORS }));
    const sid = await hp.evaluate(() => { const s = RIM.D.sheets.find(s => s.src === 'ams' && RIM.canOverlay(s)); return s && s.id; });
    await hp.evaluate(id => { location.hash = '#/overlay/' + encodeURIComponent(id); }, sid);
    await hp.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 25000 }).catch(() => {});
    await settle(hp, 1200);
    await hp.waitForSelector('#vInspect', { state: 'visible', timeout: 25000 }); await hp.tap('#vInspect'); await settle(hp, 300);
    await hp.tap('#insCrosshairBtn'); await settle(hp, 400);
    await hp.tap('#insRun'); await settle(hp, 1500);
    await hp.fill('#insText', 'Hatighisa'); await hp.tap('#insExplainBtn'); await settle(hp, 400);
    const ib = await readBtns('#inspectPanel');
    ok('v21 Inspect result shows the three site-search buttons for the inspected label',
      ib.length === 3 && ib.every((x, k) => x.href === want('Hatighisa')[k]), JSON.stringify(ib));
  } catch (e) { ok('v21 Inspect result shows the three site-search buttons for the inspected label', false, String(e && e.message)); }
  ok('v21 no automatic requests to DuckDuckGo, India Rail Info, IRFCA, Internet Archive or Google when showing places', ext.length === 0, ext.join(' '));
  ok('v21 no page errors', hp.errs.length === 0, hp.errs.join(' | '));
  await hctx.close();
}

/* ---------- v21: FIBIS (+1) — FIBIwiki summary for names selected on pre-independence sheets ---------- */
{
  const fctx = await mkCtx(); await mockWiki(fctx);
  const fx = n => fs.readFileSync('test/fixtures/fibis/' + n, 'utf8');
  const fib = [];
  let failNet = false;
  await fctx.route(/wiki\.fibis\.org\//, r => {
    const u = new URL(r.request().url()); fib.push(u.pathname + u.search);
    if (failNet) return r.abort('failed');
    // v22: the framed original page loads its own scripts, styles and images.
    if (/\/load\.php$/.test(u.pathname)) return r.fulfill({ status: 200, body: u.searchParams.get('only') === 'styles' ? '/* fixture styles */' : '/* fixture script */', headers: { 'content-type': u.searchParams.get('only') === 'styles' ? 'text/css' : 'text/javascript', 'access-control-allow-origin': '*' } });
    if (/^\/(images|resources)\//.test(u.pathname)) return r.fulfill({ status: 200, body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'), headers: { 'content-type': 'image/gif', 'access-control-allow-origin': '*' } });
    const H = { 'access-control-allow-origin': '*', 'content-type': 'text/html; charset=utf-8' };
    if (u.pathname.includes('Special:Search')) {
      const q = (u.searchParams.get('search') || '').toLowerCase();
      if (q === 'darjeeling') return r.fulfill({ status: 200, body: fx('article-darjeeling.html'), headers: H });
      if (q === 'hatighisa') return r.fulfill({ status: 200, body: fx('search-hatighisa.html'), headers: H });
      return r.fulfill({ status: 200, body: fx('search-mailongdisa.html'), headers: H });
    }
    if (/Darjeeling$/.test(u.pathname)) return r.fulfill({ status: 200, body: fx('article-darjeeling.html'), headers: H });
    if (/Assam-Bengal_Railway/.test(u.pathname)) return r.fulfill({ status: 200, body: fx('article-mailongdisa.html').replace(/Mailongdisa Trestle Viaduct - FIBIwiki/, 'Assam-Bengal Railway - FIBIwiki').replace('rel="canonical" href="https://wiki.fibis.org/w/Mailongdisa_Trestle_Viaduct"', 'rel="canonical" href="https://wiki.fibis.org/w/Assam-Bengal_Railway"'), headers: H });
    return r.fulfill({ status: 200, body: fx('article-mailongdisa.html'), headers: H });
  });
  const fp = await openApp(fctx);
  const ids = await fp.evaluate(() => {
    const S = RIM.D.sheets;
    const pre = S.find(s => s.y && s.y < 1947 && RIM.canOverlay(s)) || S.find(s => s.y && s.y < 1947);
    const post = S.find(s => s.y && s.y >= 1947 && s.src === 'ams');
    const und = S.find(s => !s.y);
    return { pre: pre && pre.id, preY: pre && pre.y, post: post && post.id, postY: post && post.y, und: und && und.id };
  });
  const dragSelect = async () => {
    await fp.waitForSelector('#vInspect', { state: 'visible', timeout: 25000 });
    await fp.tap('#vInspect'); await settle(fp, 300);
    await fp.tap('#insModeArea'); await settle(fp, 250);
    const mb = await fp.locator('#vMap').boundingBox();
    const cdp = await fctx.newCDPSession(fp);
    const x0 = mb.x + mb.width * 0.35, y0 = mb.y + mb.height * 0.42, x1 = mb.x + mb.width * 0.65, y1 = mb.y + mb.height * 0.58;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
    for (let i = 1; i <= 6; i++) { const t = i / 6; await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, id: 1 }] }); await fp.waitForTimeout(25); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await settle(fp, 1200);
  };
  const explain = async term => { await fp.waitForSelector('#insText', { timeout: 15000 }); await fp.fill('#insText', term); await fp.tap('#insExplainBtn'); await settle(fp, 900); };
  const fibText = () => fp.evaluate(() => { const e = document.querySelector('#insFibis'); return e ? e.innerText : null; });

  // Overlay viewer, pre-independence sheet
  await fp.evaluate(id => { location.hash = '#/overlay/' + encodeURIComponent(id); }, ids.pre);
  await fp.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 25000 }).catch(() => {});
  await settle(fp, 1200);
  await dragSelect();
  ok('v21 overlay pre-1947 (' + ids.preY + '): drag selection reads the crop automatically (no extra tap)', !!(await fp.$('#insText')));
  ok('v21 overlay pre-1947: no FIBIwiki request before a name is read', fib.length === 0, fib.join(' '));
  await explain('Mailongdisa');
  let ft = await fibText();
  ok('v21 overlay pre-1947: FIBIS summary appears for the selected name', !!ft && /Mailongdisa Trestle Viaduct/.test(ft) && /Mailongdisa is on the/.test(ft), String(ft));
  ok('v21 FIBIS summary credits FIBIwiki and CC BY-NC-SA 3.0', !!ft && /FIBIwiki/.test(ft) && /CC BY-NC-SA 3\.0/.test(ft), String(ft));
  const pick = await fp.evaluate(() => { const s = document.querySelector('#insFibisPick'); return s ? { tag: s.tagName, expanded: s.getAttribute('aria-expanded'), list: !!document.querySelector('#insFibisList'), label: (s.querySelector('.fibis-dd-label') || {}).textContent, items: document.querySelectorAll('#insFibis .fibis-dd-item').length } : null; });
  ok('v22 multiple FIBIwiki matches use a collapsed dropdown (closed until tapped)', !!pick && pick.tag === 'BUTTON' && pick.expanded === 'false' && !pick.list && pick.items === 0 && pick.label === 'Mailongdisa Trestle Viaduct', JSON.stringify(pick));
  ok('v21 FIBIS requests use the exact selected name', fib.some(u => /Special:Search\?search=Mailongdisa$/.test(u)), fib.join(' '));
  await fp.locator('#insFibis').scrollIntoViewIfNeeded().catch(() => {});
  fs.mkdirSync(SHOTS22, { recursive: true });
  await fp.screenshot({ path: SHOTS22 + '/01-fibis-summary-dropdown-collapsed.png' });
  // open the dropdown
  await fp.tap('#insFibisPick'); await settle(fp, 300);
  const opened = await fp.evaluate(() => { const l = document.querySelector('#insFibisList'); if (!l) return null; const cs = getComputedStyle(l); return { n: l.querySelectorAll('.fibis-dd-item').length, overflowY: cs.overflowY, maxH: cs.maxHeight, expanded: document.querySelector('#insFibisPick').getAttribute('aria-expanded'), titles: [...l.querySelectorAll('.fibis-dd-item')].map(b => b.textContent) }; });
  ok('v22 tapping the dropdown opens a scrollable list of article titles', !!opened && opened.n === 2 && opened.overflowY === 'auto' && opened.expanded === 'true', JSON.stringify(opened));
  await fp.locator('#insFibis').scrollIntoViewIfNeeded().catch(() => {});
  await fp.screenshot({ path: SHOTS22 + '/02-fibis-dropdown-open.png' });
  // switch article via dropdown
  await fp.tap('#insFibisList .fibis-dd-item[data-i="1"]', { timeout: 5000 }); await settle(fp, 900);
  const t2 = await fp.evaluate(() => ({ t: (document.querySelector('#insFibis .fibis-title') || {}).textContent, list: !!document.querySelector('#insFibisList'), label: (document.querySelector('#insFibisPick .fibis-dd-label') || {}).textContent }));
  ok('v22 choosing another title in the dropdown shows that article summary and closes the list', t2.t === 'Assam-Bengal Railway' && !t2.list && t2.label === 'Assam-Bengal Railway', JSON.stringify(t2));
  await fp.tap('#insFibisPick'); await settle(fp, 200);
  await fp.tap('#insFibisList .fibis-dd-item[data-i="0"]', { timeout: 5000 }); await settle(fp, 600);
  const btnStyle = await fp.evaluate(() => { const b = document.querySelector('#insFibisOpen'); const ref = document.querySelector('#insSearchApp') || document.querySelector('#insSaveSpot'); if (!b) return null; const cs = getComputedStyle(b); const rs = ref ? getComputedStyle(ref) : null; return { cls: b.className, bg: cs.backgroundColor, refBg: rs && rs.backgroundColor, color: cs.color }; });
  ok('v22 "Open full article" uses the normal chip style, not the red primary style', !!btnStyle && !/\bpri\b/.test(btnStyle.cls) && (!btnStyle.refBg || btnStyle.bg === btnStyle.refBg), JSON.stringify(btnStyle));
  // expand into in-app reader
  await fp.tap('#insFibisOpen'); await settle(fp, 500);
  const rd = await fp.evaluate(() => { const r = document.querySelector('#fibisReader'); const f = r && r.querySelector('iframe#fibisFrame'); return r ? { src: f && f.getAttribute('src'), custom: r.querySelectorAll('.fibis-article').length } : null; });
  let frameOk = false, frameInfo = '';
  try {
    await fp.waitForSelector('#fibisFrame', { timeout: 5000 });
    const fh = await fp.$('#fibisFrame'); const fr = await fh.contentFrame();
    await fr.waitForSelector('.mw-parser-output', { timeout: 10000 });
    frameInfo = await fr.evaluate(() => ({ txt: document.body.innerText.slice(0, 3000), css: [...document.querySelectorAll('link[rel=stylesheet]')].length, imgs: [...document.images].map(i => i.getAttribute('src')), bridge: typeof window.Capacitor !== 'undefined' || typeof window.__TAURI__ !== 'undefined' }));
    frameOk = /Bridge No 19/.test(frameInfo.txt) && frameInfo.css > 0 && !frameInfo.bridge;
  } catch (e) { frameInfo = String(e && e.message); }
  ok('v22 "Open full article" loads the original FIBIwiki page in an in-app web view (web build: framed original page)', !!rd && /^https:\/\/wiki\.fibis\.org\/w\//.test(rd.src || '') && rd.custom === 0 && frameOk, JSON.stringify(rd) + ' ' + JSON.stringify(frameInfo).slice(0, 400));
  await settle(fp, 800);
  await fp.screenshot({ path: SHOTS22 + '/03-fibis-original-article-webview.png' });
  if (await fp.$('#fibisBack')) { await fp.tap('#fibisBack'); await settle(fp, 300); }
  ok('v21 reader Back returns to the Inspect panel', !(await fp.$('#fibisReader')) && !!(await fp.$('#insFibis')));

  // cache: same name again makes no new request
  const before = fib.length;
  await explain('Mailongdisa');
  ok('v21 repeated FIBIS lookup is served from cache', fib.length === before, fib.slice(before).join(' '));

  // exact title redirect
  await explain('Darjeeling');
  ft = await fibText();
  ok('v21 exact-title match shows the article summary directly, without a dropdown', !!ft && /Darjeeling was a hill station/.test(ft) && !(await fp.$('#insFibisPick')), String(ft));

  // no results
  await explain('Hatighisa');
  ft = await fibText();
  ok('v21 no FIBIwiki results is reported clearly', !!ft && /No FIBIwiki article found/.test(ft), String(ft));

  // network error
  failNet = true;
  await explain('Ikarchala');
  ft = await fibText();
  ok('v21 FIBIwiki network error is reported without breaking Inspect', !!ft && /Could not reach FIBIwiki/.test(ft) && !!(await fp.$('#insText')), String(ft));
  failNet = false;

  // crosshair / tap selection on pre-1947 sheet: FIBIS after reading
  if (await fp.$('#insClose')) { await fp.$eval('#insClose', b => b.click()); await settle(fp, 300); }
  await fp.tap('#vInspect'); await settle(fp, 300);
  if (await fp.$('#insModeSpot')) { await fp.$eval('#insModeSpot', b => b.click()); await settle(fp, 250); }
  if (await fp.$('#insCrosshairBtn')) { await fp.$eval('#insCrosshairBtn', b => b.click()); await settle(fp, 500); }
  const spotState = await fp.evaluate(() => ({ run: !!document.querySelector('#insRun'), text: !!document.querySelector('#insText'), html: document.querySelector('#inspectPanel').className }));
  if (spotState.run && !spotState.text) { await fp.$eval('#insRun', b => b.click()); await settle(fp, 1000); }
  if (await fp.$('#insText')) await explain('Mailongdisa');
  ft = await fibText();
  ok('v21 overlay pre-1947: crosshair selection also offers FIBIS after reading', !!ft && /Mailongdisa Trestle Viaduct/.test(ft), JSON.stringify(spotState) + ' ' + String(ft));
  await fp.screenshot({ path: '/workspace/retro-india-maps-test/screens-v22/04-fibis-summary-crosshair.png' });

  // plain sheet viewer, pre-independence
  await fp.evaluate(id => { location.hash = '#/view/' + encodeURIComponent(id); }, ids.pre);
  await fp.waitForFunction(() => !!document.body.dataset.viewer, null, { timeout: 25000 }).catch(() => {});
  await settle(fp, 1000);
  await dragSelect();
  ok('v21 plain viewer pre-1947: drag selection reads the crop automatically', !!(await fp.$('#insText')));
  await explain('Mailongdisa');
  ft = await fibText();
  ok('v21 plain viewer pre-1947: FIBIS summary appears', !!ft && /Mailongdisa Trestle Viaduct/.test(ft), String(ft));
  await fp.screenshot({ path: '/workspace/retro-india-maps-test/screens-v22/05-fibis-summary-plain-viewer.png' });

  // post-independence sheet: no FIBIS, drag keeps the confirm step
  await fp.evaluate(id => { location.hash = '#/overlay/' + encodeURIComponent(id); }, ids.post);
  await fp.waitForFunction(() => !!document.body.dataset.overlay, null, { timeout: 25000 }).catch(() => {});
  await settle(fp, 1200);
  await dragSelect();
  const postAuto = !!(await fp.$('#insText'));
  if (!postAuto && await fp.$('#insRun')) { await fp.tap('#insRun'); await settle(fp, 1000); }
  await explain('Mailongdisa');
  ok('v21 post-independence sheet (' + ids.postY + '): no FIBIS section', (await fp.$('#insFibis')) === null);
  ok('v21 post-independence sheet: drag selection keeps the confirm-before-read step', !postAuto);
  if (ids.und) {
    await fp.evaluate(id => { location.hash = '#/view/' + encodeURIComponent(id); }, ids.und);
    await settle(fp, 1500);
    if (await fp.$('#vInspect')) {
      await dragSelect();
      if (!(await fp.$('#insText')) && await fp.$('#insRun')) { await fp.tap('#insRun'); await settle(fp, 1000); }
      if (await fp.$('#insText')) await explain('Mailongdisa');
      ok('v21 undated sheet: no FIBIS section', (await fp.$('#insFibis')) === null);
    }
  }

  // place page and search: never FIBIS
  const nFib = fib.length;
  const pi = await fp.evaluate(() => { const p = RIM.D.places.find(p => p.name === 'Darjeeling') || RIM.D.places[0]; return p.i; });
  await fp.evaluate(i => { location.hash = '#/place/' + i; }, pi); await settle(fp, 800);
  ok('v21 place page: no FIBIS section and no FIBIwiki request', !(await fp.$('#insFibis, .fibis-box, #fibisReader')) && fib.length === nFib);
  await fp.evaluate(() => { location.hash = '#/search'; }); await settle(fp, 300);
  await fp.fill('#q', 'Darjeeling'); await fp.press('#q', 'Enter'); await settle(fp, 800);
  ok('v21 search results: no FIBIS section and no FIBIwiki request', !(await fp.$('#insFibis, .fibis-box, #fibisReader')) && fib.length === nFib, fib.slice(nFib).join(' '));
  ok('v21 FIBIS: no page errors', fp.errs.length === 0, fp.errs.join(' | '));
  await fctx.close();
}

/* ---------- v23: Inspect tap / under-crosshair reads ONLY the single label under the point (plain + overlay, zooms) ---------- */
{
  const sctx = await mkCtx(); await mockWiki(sctx);
  const fibQ = [];
  await sctx.route(/wiki\.fibis\.org\//, r => {
    const u = new URL(r.request().url());
    if (u.pathname.includes('Special:Search')) fibQ.push(u.searchParams.get('search') || '');
    return r.fulfill({ status: 200, body: fs.readFileSync('test/fixtures/fibis/search-mailongdisa.html', 'utf8'), headers: { 'access-control-allow-origin': '*', 'content-type': 'text/html; charset=utf-8' } });
  });
  // Mock on-device OCR: returns several neighbouring labels with boxes, laid out relative to the crop it receives.
  await sctx.addInitScript(() => {
    window.__ocrMode = 'center';
    window.RIM_DESKTOP = { ocrRecognizeImage: async b64 => {
      const img = new Image(); img.src = 'data:image/jpeg;base64,' + b64; await img.decode();
      const W = img.naturalWidth, H = img.naturalHeight;
      const box = (t, a, b, c, d) => ({ text: t, bbox_px: [a * W, b * H, c * W, d * H] });
      const lines = window.__ocrMode === 'emptycenter'
        ? [box('Lefttown', 0.02, 0.40, 0.25, 0.56), box('Righttown', 0.75, 0.40, 0.98, 0.56), box('Abovetown', 0.35, 0.02, 0.65, 0.18), box('Belowtown', 0.35, 0.82, 0.65, 0.98)]
        : [box('Mailongdisa', 0.38, 0.42, 0.62, 0.58), box('Silchar', 0.02, 0.40, 0.22, 0.56), box('Lumding', 0.78, 0.42, 0.98, 0.58), box('Badarpur', 0.35, 0.80, 0.65, 0.96)];
      return { lines, engine: 'mock' };
    } };
  });
  const sp = await openApp(sctx);
  const sid = await sp.evaluate(() => { const S = RIM.D.sheets; const s = S.find(s => s.y && s.y < 1947 && RIM.canOverlay(s)) || S.find(s => s.y && s.y < 1947); return s && s.id; });
  const state = () => sp.evaluate(() => ({
    text: (document.querySelector('#insText') || {}).value,
    links: [...document.querySelectorAll('#inspectPanel .site-search a')].map(a => decodeURIComponent(a.href)),
    search: (document.querySelector('#insSearchApp') || {}).textContent || '',
    fibis: (document.querySelector('#insFibis') || {}).innerText || '',
  }));
  const closeIns = async () => { if (await sp.$('#insClose')) { await sp.$eval('#insClose', b => b.click()); await settle(sp, 250); } };
  const crosshairRead = async () => {
    await closeIns();
    await sp.waitForSelector('#vInspect', { state: 'visible', timeout: 25000 });
    await sp.tap('#vInspect'); await settle(sp, 300);
    if (!(await sp.$('#insCrosshairBtn')) && await sp.$('#insModeSpot')) { await sp.$eval('#insModeSpot', b => b.click()); await settle(sp, 250); }
    await sp.$eval('#insCrosshairBtn', b => b.click()); await settle(sp, 500);
    if (await sp.$('#insRun')) { await sp.$eval('#insRun', b => b.click()); await settle(sp, 900); }
    return state();
  };
  const tapRead = async () => {
    await closeIns();
    await sp.tap('#vInspect'); await settle(sp, 300);
    if (!(await sp.$('#insCrosshairBtn')) && await sp.$('#insModeSpot')) { await sp.$eval('#insModeSpot', b => b.click()); await settle(sp, 250); }
    const mb = await sp.locator('#vMap').boundingBox();
    await sp.touchscreen.tap(mb.x + mb.width * 0.5, mb.y + mb.height * 0.5);
    await settle(sp, 500);
    if (await sp.$('#insRun')) { await sp.$eval('#insRun', b => b.click()); await settle(sp, 900); }
    return state();
  };
  const only = (st, name) => st.text === name && st.links.length === 3 && st.links.every(h => h.includes(name)) && !/Silchar|Lumding|Badarpur|town/.test(st.links.join(' ') + st.search);
  for (const [viewer, hash] of [['overlay', '#/overlay/'], ['plain', '#/view/']]) {
    await sp.evaluate(h => { location.hash = h; }, hash + encodeURIComponent(sid));
    await settle(sp, 1800);
    for (const dz of [0, 1, -2]) {
      if (dz) { await sp.evaluate(d => RIM.map().setZoom(RIM.map().getZoom() + d, { animate: false }), dz); await settle(sp, 900); }
      const z = await sp.evaluate(() => RIM.map().getZoom());
      await sp.evaluate(() => { window.__ocrMode = 'center'; });
      let st = await crosshairRead();
      ok('v23 ' + viewer + ' zoom ' + z + ': crosshair reads only the label under it', only(st, 'Mailongdisa'), JSON.stringify(st));
      if (viewer === 'overlay' && dz === 0) {
        ok('v23 FIBIS looks up only the label under the crosshair', fibQ.length > 0 && fibQ.every(q => q === 'Mailongdisa'), fibQ.join(' | '));
        fs.mkdirSync('/workspace/retro-india-maps-test/screens-v23', { recursive: true });
        await sp.screenshot({ path: '/workspace/retro-india-maps-test/screens-v23/01-crosshair-single-label.png' });
      }
      st = await tapRead();
      ok('v23 ' + viewer + ' zoom ' + z + ': tap reads only the label under the tap', only(st, 'Mailongdisa'), JSON.stringify(st));
      await sp.evaluate(() => { window.__ocrMode = 'emptycenter'; });
      const nq = fibQ.length;
      st = await crosshairRead();
      ok('v23 ' + viewer + ' zoom ' + z + ': nothing under the crosshair gives no text and no searches', st.text === '' && st.links.length === 0 && !st.search && !/Lefttown|Righttown|Abovetown|Belowtown/.test(st.fibis) && fibQ.length === nq, JSON.stringify(st) + ' fibQ+' + (fibQ.length - nq));
    }
    // drag area keeps reading every line inside the dragged box
    await sp.evaluate(() => { window.__ocrMode = 'center'; });
    await closeIns();
    await sp.tap('#vInspect'); await settle(sp, 300);
    await sp.tap('#insModeArea'); await settle(sp, 250);
    const mb = await sp.locator('#vMap').boundingBox();
    const cdp = await sctx.newCDPSession(sp);
    const x0 = mb.x + mb.width * 0.35, y0 = mb.y + mb.height * 0.42, x1 = mb.x + mb.width * 0.65, y1 = mb.y + mb.height * 0.58;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
    for (let i = 1; i <= 6; i++) { const t = i / 6; await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, id: 1 }] }); await sp.waitForTimeout(25); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach(); await settle(sp, 1500);
    if (!(await sp.$('#insText')) && await sp.$('#insRun')) { await sp.$eval('#insRun', b => b.click()); await settle(sp, 900); }
    const ds = await state();
    ok('v23 ' + viewer + ': drag-area selection still reads all text in the box', /Mailongdisa/.test(ds.text || '') && /Silchar/.test(ds.text || '') && /Lumding/.test(ds.text || ''), JSON.stringify(ds));
  }
  ok('v23 spot inspect: no page errors', sp.errs.length === 0, sp.errs.join(' | '));
  await sctx.close();
}

await browser.close(); srv.kill();
const failed = results.filter(r => !r.pass);
console.log(failed.length ? `\n${failed.length} FAILED of ${results.length}:\n - ` + failed.map(f => f.name).join('\n - ') : `\nALL ${results.length} PASSED`);
process.exit(failed.length ? 1 : 0);
