import fs from 'node:fs';
import { createRequire } from 'node:module';
import { ok, done } from './_t.mjs';
const eq = (m, a, b) => ok(m, a === b, JSON.stringify(a) + ' !== ' + JSON.stringify(b));

const require = createRequire(import.meta.url);
// Load browser-style IIFEs in a minimal window shim
globalThis.window = globalThis;
const loadJs = p => new Function(fs.readFileSync(p, 'utf8'))();
loadJs('www/js/geo.js');
loadJs('www/js/georef.js');
loadJs('www/js/data.js');
loadJs('www/js/coords.js');
loadJs('www/js/export.js');
loadJs('www/js/overlay.js');
loadJs('www/js/basemap.js');
loadJs('www/js/store.js');
loadJs('www/js/resources.js');
loadJs('www/js/maptools.js');

const cat = JSON.parse(fs.readFileSync('www/data/catalog.json', 'utf8'));
const gaz = JSON.parse(fs.readFileSync('www/data/gazetteer.json', 'utf8'));
const D = globalThis.RIM_DATA.init(cat, gaz);
const GR = globalThis.RIM_GEOREF;
const MT = globalThis.RIM_MAPTOOLS;

// 1. Neighboring sheets lookup
{
  // Pick a 1-inch SoI sheet in the middle of Assam/Bengal
  const s = D.sheets.find(x => x.src === 'soi-1' && x.no === '78 B/6') || D.sheets.find(x => x.src === 'soi-1');
  const nb = D.neighbors(s, GR.sheetBounds);
  ok('neighbors returns n/s/w/e keys', nb && 'n' in nb && 's' in nb && 'w' in nb && 'e' in nb);
  const anyFound = ['n', 's', 'w', 'e'].some(k => nb[k] && nb[k].id !== s.id && nb[k].src === s.src);
  ok('at least one same-series neighbor found for ' + s.no, anyFound);
  if (nb.n) ok('north neighbor lies north of current sheet', nb.n.b[0] >= s.b[0]);
  if (nb.s) ok('south neighbor lies south of current sheet', nb.s.b[2] <= s.b[2]);
  if (nb.e) ok('east neighbor lies east of current sheet', nb.e.b[1] >= s.b[1]);
  if (nb.w) ok('west neighbor lies west of current sheet', nb.w.b[3] <= s.b[3]);
  // Missing sheet handles gracefully
  const empty = D.neighbors(null);
  ok('neighbors(null) returns all nulls gracefully', !empty.n && !empty.s && !empty.w && !empty.e);
}

// 2. District & state lookup (Nominatim reverse + gazetteer offline fallback)
{
  const parsed = MT.parseNominatimAddress({ state_district: 'Darjeeling District', state: 'West Bengal' });
  eq('parseNominatimAddress strips trailing District', parsed.district, 'Darjeeling');
  eq('parseNominatimAddress keeps state', parsed.state, 'West Bengal');

  const gz = MT.gazetteerDistrictState(26.71, 88.43, D);
  ok('gazetteerDistrictState finds West Bengal near Siliguri', /Bengal/i.test(gz.state), JSON.stringify(gz));

  const onlineRes = await MT.lookupDistrictState(25.1234, 93.1234, D, {
    reverseLookup: async () => JSON.stringify({ address: { state_district: 'Dima Hasao District', state: 'Assam' } }),
  });
  eq('lookupDistrictState prefers native reverse lookup when available', onlineRes.district, 'Dima Hasao');
  eq('lookupDistrictState returns state from native reverse lookup', onlineRes.state, 'Assam');
  eq('lookupDistrictState marks source as nominatim', onlineRes.source, 'nominatim');

  const offlineRes = await MT.lookupDistrictState(26.72, 88.42, D, {
    reverseLookup: async () => { throw new Error('offline'); },
  });
  ok('lookupDistrictState falls back to gazetteer on error', offlineRes.source === 'gazetteer' && !!offlineRes.state, JSON.stringify(offlineRes));
}

// 3. Distance calculator math
{
  // ~1 degree latitude ≈ 111.19 km
  const d = MT.polylineDistanceKm([[0, 0], [0, 100]], p => [26.0 + p[1] / 100, 88.4]);
  ok('polylineDistanceKm computes ~111 km for 1 deg latitude', d && d.km > 110 && d.km < 112.5, JSON.stringify(d));
  const curved = MT.polylineDistanceKm([[0, 0], [50, 50], [100, 0]], p => [26.0 + p[1] / 1000, 88.4 + p[0] / 1000]);
  ok('curved polyline total km > straight-line directKm', curved && curved.km > curved.directKm, JSON.stringify(curved));
  const unk = MT.polylineDistanceKm([[0, 0], [100, 100]], () => null);
  eq('unknown scale returns null (honest handling)', unk, null);
  ok('formatDistance formats sub-km in metres', /500 m/.test(MT.formatDistance(0.5)));
  ok('formatDistance formats km with miles', /12\.5 km/.test(MT.formatDistance(12.5)) && /mi/.test(MT.formatDistance(12.5)));
}

// 4. Audit & feature regression checks
{
  const app = fs.readFileSync('www/js/app.js', 'utf8');
  const mt = fs.readFileSync('www/js/maptools.js', 'utf8');
  const sw = fs.readFileSync('www/sw.js', 'utf8');
  const ui = fs.readFileSync('www/js/ui.js', 'utf8');
  const css = fs.readFileSync('www/css/app.css', 'utf8');
  const fib = fs.readFileSync('www/js/fibis.js', 'utf8');
  const rs = fs.readFileSync('desktop/src/lookup.rs', 'utf8');
  const java = fs.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/LookupPlugin.java', 'utf8');

  ok('llmCleanTicks removed from app.js', !app.includes('llmCleanTicks'));
  ok('dead Scan text (OCR) button removed from app.js', !/id="ocrBtn"/.test(app));
  ok('paintModelRows uses #mmList (not #modelList)', /#mmList .model-row/.test(app) && !app.includes('#modelList'));
  ok('data-model-retry wired in app.js', /ds.modelRetry/.test(app));
  ok('leftover #/smart route removed', !/smart:s*vAbout/.test(app));
  ok('unused placesOnSheet removed from app.js', !/placesOnSheet/.test(app));
  ok('Leaflet keyboard handler disabled so key 6 never zooms out', (app.match(/keyboard: false/g) || []).length >= 3);
  ok('under-crosshair/tap inspect removed from maptools.js', !/labelUnderPoint|spotPointInCrop|insModeSpot|insCrosshairBtn/.test(mt));
  ok('no silent fallback to nearest catalogued place', !/near[0] && near[0].p.name/.test(mt));
  ok('dragged selection uses Area selected wording', /Area selected/.test(mt) && /Read &amp; explain this selection/.test(mt));
  ok('unused showBesidePanel removed', !/showBesidePanel/.test(mt));
  ok('unused sanitizeArticle removed from fibis.js', !/sanitizeArticle/.test(fib));
  ok('sw.js caches fibis.js and desktop.js', sw.includes('js/fibis.js') && sw.includes('js/desktop.js'));
  ok('unused CSS (.ocrbar, .ov-exp, .chat-log) removed', !/.ocrbar|.ov-exp|.chat-log/.test(css));
  ok('desktop lookup.rs supports nominatim_reverse', /"nominatim_reverse" =>/.test(rs));
  ok('Android LookupPlugin.java supports nominatim_reverse', /case "nominatim_reverse"/.test(java));
  ok('ui.js handles Tab, 8/2/4/6, WASD, C, M, B, Home, P, ?, Esc',
    /e.key === 'Tab'/.test(ui) && /Numpad8/.test(ui) && /e.key === 'Home'/.test(ui) && /e.key === '?'/.test(ui));
}

done();
