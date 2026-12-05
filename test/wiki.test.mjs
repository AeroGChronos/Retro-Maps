// Wikipedia resolution logic with a mocked network, plus live checks of the real REST API (NO_LIVE=1 skips them). Run: node test/wiki.test.mjs
import '../www/js/geo.js'; import '../www/js/wiki.js'; import { ok, done } from './_t.mjs';
const W = globalThis.RIM_WIKI;
const page = (title, o = {}) => ({ title, type: 'standard', extract: title + ' is a place.', description: 'desc', content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/' + title.replace(/ /g, '_') } }, ...o });
function mock(routes, log = []) {
  return async (url) => { log.push(url); const u = new URL(url);
    for (const [re, fn] of routes) if (re.test(url)) { const r = await fn(u); return r === 404 ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => r }; }
    return { ok: false, status: 404, json: async () => ({}) }; };
}
const mem = () => { const m = {}; return { get: k => m[k] || null, set: (k, v) => { m[k] = v; }, m }; };
const town = { name: 'Siliguri', lat: 26.71, lon: 88.4285, kind: 'town', state: 'West Bengal', wiki: [] };
const rest = t => new RegExp('rest_v1/page/summary/' + t);

// 1. curated title wins and is used verbatim
{ const log = []; const w = W.create({ fetch: mock([[rest('Darjeeling_Himalayan_Railway'), () => page('Darjeeling Himalayan Railway')]], log), cache: mem() });
  const r = await w.load({ name: 'Sevoke', kind: 'historic', lat: 26.88, lon: 88.47, wiki: ['Darjeeling Himalayan Railway'] }, 'en');
  ok('curated title → ok summary', r.status === 'ok' && r.summary.title === 'Darjeeling Himalayan Railway' && r.via === 'curated');
  ok('REST summary URL is the documented endpoint', log[0] === 'https://en.wikipedia.org/api/rest_v1/page/summary/Darjeeling_Himalayan_Railway', log[0]); }
// 2. geosearch picks the same-name article near the coordinates, ignoring noise
{ const w = W.create({ fetch: mock([[/list=geosearch/, () => ({ query: { geosearch: [{ title: 'Siliguri railway station', dist: 100 }, { title: 'Siliguri', dist: 900 }] } })],
  [rest('Siliguri$'), () => page('Siliguri', { coordinates: { lat: 26.72, lon: 88.43 }, thumbnail: { source: 'https://upload.wikimedia.org/x.jpg' } })]]), cache: mem() });
  const r = await w.load(town, 'en'); ok('geosearch near coordinates → article with thumbnail', r.status === 'ok' && r.via === 'near' && r.summary.thumb.endsWith('x.jpg')); }
// 3. an article far away with the same name is rejected (wrong Siliguri)
{ const w = W.create({ fetch: mock([[/list=geosearch/, () => ({ query: { geosearch: [] } })], [/list=search/, () => ({ query: { search: [{ title: 'Siliguri' }] } })],
  [rest('Siliguri$'), () => page('Siliguri', { coordinates: { lat: 10, lon: 70 } })]]), cache: mem() });
  const r = await w.load(town, 'en'); ok('article >25 km away is rejected → none', r.status === 'none'); }
// 4. disambiguation pages are never shown
{ const w = W.create({ fetch: mock([[/list=geosearch/, () => ({ query: { geosearch: [{ title: 'Badarpur', dist: 10 }] } })], [/list=search/, () => ({ query: { search: [] } })],
  [rest('Badarpur'), () => page('Badarpur', { type: 'disambiguation' })]]), cache: mem() });
  const r = await w.load({ ...town, name: 'Badarpur' }, 'en'); ok('disambiguation page → none', r.status === 'none'); }
// 5. no match at all
{ const w = W.create({ fetch: mock([[/list=geosearch/, () => ({ query: { geosearch: [] } })], [/list=search/, () => ({ query: { search: [] } })]]), cache: mem() });
  const r = await w.load({ ...town, name: 'Nowhereville' }, 'en'); ok('no article → status none, no throw', r.status === 'none'); }
// 6. historic site without curated title → none, no network guessing
{ const log = []; const w = W.create({ fetch: mock([], log), cache: mem() });
  const r = await w.load({ name: 'Hatighisa R.S (1931 map)', kind: 'historic', lat: 26.69, lon: 88.25, wiki: [] }, 'en'); ok('historic site with no article → none without any request', r.status === 'none' && log.length === 0); }
// 7. station search by name
{ const w = W.create({ fetch: mock([[/action=opensearch/, () => ['q', ['Kishanganj railway station']]], [rest('Kishanganj_railway_station'), () => page('Kishanganj railway station', { coordinates: { lat: 26.098, lon: 87.95 } })]]), cache: mem() });
  const r = await w.load({ name: 'Kishanganj', kind: 'station', lat: 26.0978, lon: 87.9497, wiki: [] }, 'en'); ok('station → opensearch + coordinate check', r.status === 'ok' && r.via === 'search'); }
// 8. Bengali via langlinks; missing translation falls back to English
{ const ll = (t) => () => ({ query: { pages: { 1: { langlinks: t ? [{ lang: 'bn', '*': t }] : [] } } } });
  const base = [[/list=geosearch/, () => ({ query: { geosearch: [{ title: 'Siliguri', dist: 5 }] } })], [rest('Siliguri$'), () => page('Siliguri', { coordinates: { lat: 26.71, lon: 88.43 } })]];
  let w = W.create({ fetch: mock([...base, [/prop=langlinks/, ll('শিলিগুড়ি')], [/bn\.wikipedia\.org\/api\/rest_v1/, () => page('শিলিগুড়ি', { extract: 'শিলিগুড়ি একটি শহর।' })]]), cache: mem() });
  let r = await w.load(town, 'bn'); ok('Bengali toggle → Bengali article', r.status === 'ok' && r.summary.lang === 'bn' && r.summary.extract.startsWith('শিলিগুড়ি'));
  w = W.create({ fetch: mock([...base, [/prop=langlinks/, ll(null)]]), cache: mem() });
  r = await w.load(town, 'hi'); ok('no Hindi article → lang-missing with the English summary', r.status === 'lang-missing' && r.english.title === 'Siliguri'); }
// 9. offline cache: second load works with the network gone; unsaved + offline = 'offline'
{ let online = true; const c = mem();
  const net = mock([[/list=geosearch/, () => ({ query: { geosearch: [{ title: 'Siliguri', dist: 5 }] } })], [rest('Siliguri$'), () => page('Siliguri', { coordinates: { lat: 26.71, lon: 88.43 } })]]);
  const w = W.create({ fetch: (u, o) => online ? net(u, o) : Promise.reject(new Error('offline')), cache: c, online: () => online });
  await w.load(town, 'en'); online = false;
  const r = await w.load(town, 'en'); ok('offline → cached summary served', r.status === 'ok' && r.fromCache === true);
  const r2 = await w.load({ ...town, name: 'Other', lat: 1, lon: 1 }, 'en'); ok('offline and never loaded → status offline', r2.status === 'offline'); }
// 10. network failure → error status (not an exception), cache fallback
{ const w = W.create({ fetch: async () => { throw new Error('boom'); }, cache: mem() }); const r = await w.load(town, 'en'); ok('network error → status error with message', r.status === 'error' && /boom/.test(r.error)); }
// 10b. a stalled connection ends in an error message, not an endless spinner
{ let aborted = false;
  const hang = (u, o) => new Promise((_, rej) => { if (o && o.signal) o.signal.addEventListener('abort', () => { aborted = true; rej(new Error('aborted')); }); });
  const w = W.create({ fetch: hang, cache: mem(), timeoutMs: 80 }); const t0 = Date.now(); const r = await w.load(town, 'en');
  ok('stalled request times out into status error', r.status === 'error' && /in time/.test(r.error) && Date.now() - t0 < 2000, r.error);
  ok('the stalled request is aborted', aborted); }
// 10c. only en/bn/hi hosts are ever used, whatever is stored for the language
{ const log = []; const w = W.create({ fetch: mock([[rest('Siliguri$'), () => page('Siliguri')]], log), cache: mem() });
  await w.load({ ...town, wiki: ['Siliguri'] }, 'evil.example.com/x?');
  ok('unknown language falls back to en.wikipedia.org', log.length > 0 && log.every(u => u.startsWith('https://en.wikipedia.org/')), log[0]); }
// 11. live check: real REST summary with thumbnail and extract; and one real place resolution
if (process.env.NO_LIVE) console.log('SKIP live Wikipedia checks (NO_LIVE=1)'); else try {
  const live = W.create({ cache: mem() });
  const s = await live.summary('en', 'Darjeeling Himalayan Railway');
  ok('LIVE REST summary: Darjeeling Himalayan Railway', s.extract.length > 200 && /railway/i.test(s.extract) && !!s.url, s.extract.slice(0, 70) + '…');
  ok('LIVE REST summary has a thumbnail', /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(s.thumb), s.thumb.slice(0, 60));
  const r = await live.load({ ...town }, 'en'); ok('LIVE place resolution: Siliguri → article', r.status === 'ok' && /^Siliguri/.test(r.summary.title), r.summary && r.summary.title + ' via ' + r.via);
  const bn = await live.load(town, 'bn'); ok('LIVE Bengali toggle: Siliguri', bn.status === 'ok' && /[\u0980-\u09FF]/.test(bn.summary.extract), bn.summary && bn.summary.title);
} catch (e) { ok('LIVE Wikipedia reachable', false, e.message); }
done();
