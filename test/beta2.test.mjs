// 2.0.0-beta.2: Qwen3-4B model metadata, relaxed combined-sheet neatline, corner-tick DMS parser, calibrated OCR pinpoints,
// pin exports, era switcher candidates, compact viewer markup, version. Run: node test/beta2.test.mjs
import fs from 'node:fs'; import { ok, done } from './_t.mjs';
import '../www/js/georef.js'; import '../www/js/export.js'; import '../www/js/geo.js'; import '../www/js/data.js'; import '../www/js/smartsearch.js';
const GR = globalThis.RIM_GEOREF, EX = globalThis.RIM_EXPORT, SM = globalThis.RIM_SMART;
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// 1. model
const SHA = '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597';
const js3 = SM.MODEL_MANIFEST.find(p => p.id === 'llm-3b');
ok('JS manifest: upper tier is Qwen3-4B-Instruct-2507, Apache-2.0', js3 && /Qwen3-4B-Instruct-2507/.test(js3.label) && js3.licence === 'Apache-2.0' && js3.approxBytes === 2497281120, JSON.stringify(js3));
ok('JS manifest: mid-range default stays Qwen2.5-1.5B-Instruct, Apache-2.0', SM.MODEL_MANIFEST.some(p => p.id === 'llm-1.5b' && /Qwen2\.5-1\.5B/.test(p.label) && p.licence === 'Apache-2.0'));
const rs = fs.readFileSync('desktop/src/models.rs', 'utf8'), java = fs.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/ModelManagerPlugin.java', 'utf8');
const svc = fs.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/LlmService.java', 'utf8');
ok('desktop models.rs pins the unsloth Qwen3-4B-Instruct-2507 Q4_K_M file, size and SHA-256', rs.includes('unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf') && rs.includes(SHA) && rs.includes('2_497_281_120'));
ok('Android ModelManager pins the same file, size and SHA-256', java.includes('unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf') && java.includes(SHA) && java.includes('2497281120L'));
ok('Android LLM service loads the Qwen3-4B file for the upper tier', svc.includes('"Qwen3-4B-Instruct-2507-Q4_K_M.gguf"'));
const all = ['www/js/smartsearch.js', 'desktop/src/models.rs', 'android/app/src/main/java/com/aerogenin/retroindiamaps/ModelManagerPlugin.java', 'android/app/src/main/java/com/aerogenin/retroindiamaps/LlmService.java'].map(f => fs.readFileSync(f, 'utf8')).join('\n');
ok('no Qwen2.5-3B reference left in the model manifests', !/Qwen2\.5-3B|qwen2\.5-3b/.test(all));

// 2. relaxed combined/coastal neatline
function synth(o) {
  const w = o.w, h = o.h, d = new Uint8ClampedArray(w * h * 4).fill(238);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  const put = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; };
  const rect = (x0, y0, x1, y1, c) => { for (let y = Math.round(y0); y < y1; y++) for (let x = Math.round(x0); x < x1; x++) put(x, y, c); };
  const hl = (x0, x1, y, t, c) => rect(x0, y, x1, y + t, c), vl = (y0, y1, x, t, c) => rect(x, y0, x + t, y1, c);
  const [L, T, R, B] = o.nl; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  rect(L, T, R, B, [222, 214, 170]);
  for (let i = 0; i < 400; i++) { const x = L + rnd() * (R - L - 40), y = T + rnd() * (B - T - 6); hl(x, x + 8 + rnd() * 30, y, 3, [40, 30, 30]); }
  hl(L, R, T, 2, [25, 25, 25]); hl(L, R, B, 2, [25, 25, 25]); vl(T, B, L, 2, [25, 25, 25]); vl(T, B + 2, R, 2, [25, 25, 25]);
  const g = o.gap, F = [L - g, T - g, R + g, B + g];
  hl(F[0] - 12, F[2] + 12, F[1] - 12, 7, [20, 20, 20]); hl(F[0] - 12, F[2] + 12, F[3] + 5, 7, [20, 20, 20]); vl(F[1] - 12, F[3] + 12, F[0] - 12, 7, [20, 20, 20]); vl(F[1] - 12, F[3] + 12, F[2] + 5, 7, [20, 20, 20]);
  hl(F[0], F[2], F[1], 2, [20, 20, 20]); hl(F[0], F[2], F[3], 2, [20, 20, 20]); vl(F[1], F[3], F[0], 2, [20, 20, 20]); vl(F[1], F[3], F[2], 2, [20, 20, 20]);
  return {data: d, width: w, height: h};
}
const cat = JSON.parse(fs.readFileSync('www/data/catalog.json', 'utf8'));
const dhan = cat.sheets.find(s => s.no === '58 O/7 + O/8' && s.y === 1921);
ok('catalogue has 58 O/7 + O/8 (1921) with the joined union bounds', !!dhan && JSON.stringify(dhan.b) === '[9,79.25,9.5,79.5]', dhan && JSON.stringify(dhan.b));
ok('isCombinedNo recognises joined sheet numbers', GR.isCombinedNo('58 O/7 + O/8') && GR.isCombinedNo('58 O]07 and O]08') && !GR.isCombinedNo('58 O/7'));
// printed frame roughly square (sea cropped) while the union block is tall (ratio ~0.5)
const unionRatio = GR.blockRatio(dhan.b);
const nl = [420, 150, 420 + 1400, 150 + 1380], im = synth({w: 2240, h: 1900, nl, gap: 60});
const truth = [[nl[0], nl[1]], [nl[2], nl[1]], [nl[2], nl[3]], [nl[0], nl[3]]].map(([x, y]) => [x + 0.5, y + 0.5]);
const err = r => r.corners ? Math.max(...r.corners.map((c, i) => Math.hypot(c[0] - truth[i][0], c[1] - truth[i][1]))) : Infinity;
const strict = GR.detectSoiNeatline(im, {ratio: unionRatio});
const relaxed = GR.detectSoiNeatline(im, {ratio: unionRatio, combined: true});
ok('combined sheet with cropped sea: strict pass refuses the frame (unexpected shape)', !strict.ok, strict.why);
ok('combined sheet: relaxed frame pass accepts the printed double border and flags partialFrame', relaxed.ok && relaxed.partialFrame === true && relaxed.framed && err(relaxed) < 2, JSON.stringify({ok: relaxed.ok, pf: relaxed.partialFrame, dev: relaxed.ratioDev, err: err(relaxed)}));
ok('relaxed result reports how far the ratio is from the union block', relaxed.ratioDev > 0.2, String(relaxed.ratioDev));
const single = GR.detectSoiNeatline(im, {ratio: unionRatio, combined: false});
ok('single sheets keep the strict behaviour (wrong shape still refused)', !single.ok);
{ const b = GR.soiBounds('78 B/6'), ratio = GR.blockRatio(b), n2 = [170, 160, 170 + 1900, 160 + Math.round(1900 / ratio)], im2 = synth({w: 2240, h: n2[3] + 640, nl: n2, gap: 60});
  const r = GR.detectSoiNeatline(im2, {ratio, combined: true}), t2 = [[n2[0], n2[1]], [n2[2], n2[1]], [n2[2], n2[3]], [n2[0], n2[3]]].map(([x, y]) => [x + 0.5, y + 0.5]);
  ok('a combined sheet whose frame matches the union is still found by the strict pass (no partialFrame)', r.ok && !r.partialFrame && Math.max(...r.corners.map((c, i) => Math.hypot(c[0] - t2[i][0], c[1] - t2[i][1]))) < 2); }

// 3. DMS corner-tick parser
const toks = GR.parseDmsTokens("79° 15' 9° 10' 79°15' 9° 05' 1969 1:63,360").map(t => [+t.value.toFixed(4), t.kind]);
ok('DMS tokens: 79° 15\', 9° 10\', 79°15\', 9° 05\' parsed; years and scales ignored', JSON.stringify(toks) === JSON.stringify([[79.25, 'lon'], [9.1667, 'lat'], [79.25, 'lon'], [9.0833, 'lat']]), JSON.stringify(toks));
const nominal = dhan.b;
const p1 = GR.parseCornerBoundsFromText({tl: "79° 15' 9° 30'", tr: "79° 30' 9° 30'", br: "79° 30' 9° 15'", bl: "79° 15' 9° 15'"}, nominal);
ok('corner strips → true bounds [9.25, 79.25, 9.5, 79.5] (cropped south half of the union)', p1.ok && p1.bounds.every((v, i) => near(v, [9.25, 79.25, 9.5, 79.5][i])), JSON.stringify(p1.bounds || p1.why));
const p2 = GR.parseCornerBoundsFromText("79°15' 79°30' 9°05' 9°20'", nominal);
ok('plain text with two latitudes and two longitudes → bounds', p2.ok && near(p2.bounds[0], 9 + 5 / 60) && near(p2.bounds[2], 9 + 20 / 60), JSON.stringify(p2.bounds || p2.why));
const p3 = GR.parseCornerBoundsFromText({tl: '28° 30\' 77° 10\'', tr: '77° 15\' 28° 30\'', br: '77° 15\' 28° 15\'', bl: '77° 10\' 28° 15\''}, nominal);
ok('garbage / wrong-region OCR is rejected (never corrupts alignment)', !p3.ok, JSON.stringify(p3));
const p4 = GR.parseCornerBoundsFromText({tl: "79° 15'", tr: '', br: '', bl: ''}, nominal);
ok('missing edges → not aligned', !p4.ok);
ok('saneBounds rejects inverted or out-of-India bounds', !GR.saneBounds([9.5, 79.25, 9.25, 79.5]) && !GR.saneBounds([9, 20, 9.5, 21]) && GR.saneBounds([9.25, 79.25, 9.5, 79.5], nominal));

// 4. calibrated OCR hit mapping
const sheet = cat.sheets.find(s => s.src === 'soi-1' && s.no === '78 B/6');
const hit = {bbox_px: [2000, 1500, 2100, 1540], text: 'Siliguri'};
const raw = SM.pinpointOcrHit(hit, sheet, GR, 4000, 4400, {calibration: null});
const shifted = SM.pinpointOcrHit(hit, sheet, GR, 4000, 4400, {calibration: {ab: [26.5, 88.25, 26.7, 88.45]}});
ok('OCR pinpoint without calibration uses the sheet block', raw && Number.isFinite(raw.lat));
ok('OCR pinpoint uses Auto-align bounds saved for the sheet', shifted && (Math.abs(shifted.lat - raw.lat) > 1e-4 || Math.abs(shifted.lon - raw.lon) > 1e-4), JSON.stringify({raw, shifted}));
const o = {calibrated: false};
const withCorners = SM.pinpointOcrHit(hit, sheet, GR, 4000, 4400, {calibration: {c: [[300, 200], [3700, 220], [3680, 4200], [280, 4180]], w: 4000}, calibrated: false});
SM.pinpointOcrHit(hit, sheet, GR, 4000, 4400, o);
ok('OCR pinpoint uses saved neatline/marked corners instead of the whole scan', withCorners && Math.abs(withCorners.lat - raw.lat) > 1e-4, JSON.stringify({raw, withCorners}));
const expect = GR.Georef(GR.sheetBounds(sheet), [[300, 200], [3700, 220], [3680, 4200], [280, 4180]], [], {datum: GR.sheetDatum(sheet)}).toLatLng(2050, 1520);
ok('calibrated OCR pinpoint equals the overlay georeference for the same pixels', withCorners && near(withCorners.lat, +expect[0].toFixed(5), 1e-5) && near(withCorners.lon, +expect[1].toFixed(5), 1e-5));

// 5. pin exports
const pins = [{lat: 9.287654, lon: 79.312345, x: 1234.5, y: 678.9, sheetId: dhan.id, sheetNo: dhan.no, year: 1921, label: 'Pin 1 · 58 O/7 + O/8 (1921)'},
  {lat: 9.17, lon: 79.42, x: 3000, y: 2500, sheetId: dhan.id, sheetNo: dhan.no, year: 1921, label: 'Pin <2> & co'}];
const gpx = EX.pinsGpx(pins), kml = EX.pinsKml(pins);
ok('GPX 1.1 export has one wpt per pin with lat/lon and sheet info', /<gpx version="1.1"/.test(gpx) && (gpx.match(/<wpt /g) || []).length === 2 && /lat="9.287654" lon="79.312345"/.test(gpx) && /Scan pixel: 1234.5, 678.9/.test(gpx));
ok('KML export escapes labels and writes lon,lat', (kml.match(/<Placemark>/g) || []).length === 2 && /Pin &lt;2&gt; &amp; co/.test(kml) && /<coordinates>79.312345,9.287654,0<\/coordinates>/.test(kml));
const gj = JSON.parse(EX.pinsGeoJson(pins, 'pins', [{sheetId: dhan.id, sheetNo: dhan.no, year: 1921, bounds: [9.25, 79.25, 9.5, 79.5], corners: [[1, 2], [3, 2], [3, 4], [1, 4]], cornerLatLon: [[9.5, 79.25], [9.5, 79.5], [9.25, 79.5], [9.25, 79.25]], autoBounds: true}]));
ok('GeoJSON export: FeatureCollection with pin points and an alignment polygon', gj.type === 'FeatureCollection' && gj.features.filter(f => f.properties.kind === 'pin').length === 2 && gj.features.some(f => f.properties.kind === 'alignment' && f.geometry.type === 'Polygon' && f.geometry.coordinates[0].length === 5 && f.properties.autoAlignedBounds));
ok('GeoJSON pin keeps pixel coordinates and sheet id', gj.features[0].properties.pixelX === 1234.5 && gj.features[0].properties.sheetId === dhan.id && gj.features[0].geometry.coordinates[0] === 79.312345);

// 6. era switcher markup + compact bars
const html = fs.readFileSync('www/index.html', 'utf8'), css = fs.readFileSync('www/css/app.css', 'utf8'), app = fs.readFileSync('www/js/app.js', 'utf8');
ok('viewer has the era dropdown <select id="ovEra">', /<select id="ovEra" class="ov-era" aria-label="Switch map era"/.test(html));
ok('viewer has Auto-align and Export pins controls', /id="ovAuto"/.test(html) && /id="ovPinsEx"/.test(html));
ok('viewer bars are compact', /id="ovBar" class="ovbar compact/.test(html) && /id="toolBar" class="ovbar tools compact/.test(html) && /\.ovbar\.compact\{flex-wrap:nowrap/.test(css));
ok('era switch keeps centre and zoom (lat, lon, z in the route)', /&z=' \+ z/.test(app) && /setView\(jump, Math\.max\(4, Math\.min\(18, ez\)\)/.test(app));
const dhanAt = cat.sheets.filter(s => Array.isArray(s.b) && 9.29 >= s.b[0] && 9.29 <= s.b[2] && 79.31 >= s.b[1] && 79.31 <= s.b[3]);
ok('era candidates near Dhanushkodi include the 1921 and 1969 combined editions and the 2012 OSM', ['1921', '1969', '2012'].every(y => dhanAt.some(s => String(s.y) === y && /^58 O\/7/.test(s.no))), dhanAt.map(s => s.no + ' ' + s.y).join('; '));
ok('era candidate lookup is exposed and sorts oldest → newest', /eraCandidates/.test(app) && /\(a\.y \|\| 9999\) - \(b\.y \|\| 9999\)/.test(app));

// 7. first paint without touch/drag
ok('overlay layer exposes redraw()', /redraw\(\) \{ this\._update\(\); \}/.test(fs.readFileSync('www/js/overlay.js', 'utf8')));
ok('viewers wake the WebView compositor with a 1 px pan round-trip (wakeMap)', /panBy\(\[1, 0\]/.test(app) && /panBy\(\[-1, 0\]/.test(app));
ok('viewers re-measure and redraw after layout (wakeMap)', (app.match(/wakeMap\(vmap/g) || []).length >= 3 && /invalidateSize\(\{animate: false, pan: false\}\)/.test(app));

// 8. version
// 9. versionCode 16: isolated GPU layers for the base-map pane and the sheet pane, two-frame compositor kick
const bm = fs.readFileSync('www/js/basemap.js', 'utf8'), mt = fs.readFileSync('www/js/maptools.js', 'utf8');
ok('CSS isolates the tile pane and the sheet pane on their own GPU layers', /#vMap \.leaflet-tile-pane\{isolation:isolate;transform:translate3d\(0,0,0\)\}/.test(css) && /#vMap \.leaflet-sheet-pane\{isolation:isolate;transform:translate3d\(0,0,0\);will-change:transform,opacity\}/.test(css));
ok('CSS keeps the MapLibre GL layer inside the tile pane stacking context', /#vMap \.leaflet-gl-layer\{z-index:0\}/.test(css));
ok('overlay sheet pane gets z-index 350 and its own GPU layer', /pane\.style\.zIndex = '350'/.test(app) && /pane\.style\.transform = 'translate3d\(0, 0, 0\)'/.test(app) && /pane\.style\.willChange = 'transform, opacity'/.test(app));
ok('overlay lays out the tool and coordinate bars before fitting the sheet', app.indexOf("$('#toolBar').classList.remove('hidden'); $('#coordBox').classList.remove('hidden');\n    const jump0") > 0);
const kick = app.slice(app.indexOf('function kickSheetCompositor'), app.indexOf('const scaleShort'));
ok('compositor kick changes opacity by 0.002 and restores it on the next animation frame', /cur - 0\.002/.test(kick) && /requestAnimationFrame\(\(\) => \{/.test(kick) && /kickRestore\(\)/.test(kick));
ok('compositor kick moves the pane by 0.1 px in z and back on the next frame', /translate3d\(0, 0, 0\.1px\)/.test(kick) && /pane\.style\.transform = 'translate3d\(0, 0, 0\)'/.test(kick));
ok('compositor kick never shows a hidden sheet and stops when the viewer is closed', /hidden/.test(kick) && /!ovs\.on && !ovs\.cn/.test(kick) && /kickGuard\(\)/.test(kick));
ok('the broken same-tick opacity nudge is gone', !/sp\.style\.opacity = o === '' \? '0\.999' : o/.test(app));
ok('wakeMap runs the two-frame compositor kick', /kickSheetCompositor\(map, layer\);/.test(app));
ok('overlay passes onBaseReady to the map tools', /onBaseReady: \(\) => \{/.test(app) && /if \(mine\.dead \|\| !vmap\) return;\n\s+kickSheetCompositor\(vmap, layer\);/.test(app));
ok('street layer reports MapLibre render, load and idle', /g\.once\('render', ready\)/.test(bm) && /g\.once\('load', ready\)/.test(bm) && /g\.once\('idle', ready\)/.test(bm));
ok('map tools call onBaseReady after adding the street map, after 250 ms, and for satellite', /BM\.streetLayer\(ready\)/.test(mt) && /setTimeout\(ready, 250\)/.test(mt) && /satLayer\.addTo\(map\); ready\(\);/.test(mt));

// 8. version
ok('version is 2.0.0-beta.2 (versionCode 17)', JSON.parse(fs.readFileSync('package.json', 'utf8')).version === '2.0.0-beta.2' && /versionCode 17/.test(fs.readFileSync('android/app/build.gradle', 'utf8')));
// 10. versionCode 17: no dropped compositor kicks, earlier street-map readiness, wake-ups through 500–2000 ms
const wake = app.slice(app.indexOf('function wakeMap'), app.indexOf('let kickRestore'));
ok('a compositor kick during an in-flight kick is queued, not dropped', /if \(pending\) \{ kickQueued\.set\(pane, \{map, layer\}\); return; \}/.test(kick) && !/if \(pending\) return;/.test(kick));
ok('the queued compositor kick runs once on the next animation frame after the restore', /const again = kickQueued\.get\(pane\);/.test(kick) && /kickQueued\.delete\(pane\); requestAnimationFrame\(\(\) => kickSheetCompositor\(again\.map, again\.layer\)\)/.test(kick));
ok('wakeMap kicks when the sheet layer finishes loading, and unhooks it on stop', /layer\.on\('load', onLayerLoad\)/.test(wake) && /if \(alive\(\)\) \{ kick\(\); kickSheetCompositor\(map, layer\); \}/.test(wake) && /layer\.off\('load', onLayerLoad\)/.test(wake));
ok('wakeMap keeps nudging at 900 ms and 1500 ms and stops at 3200 ms', /\}, 900\)\);/.test(wake) && /\}, 1500\)\);/.test(wake) && /setTimeout\(stop, 3200\)/.test(wake) && /\}, 150\)\);/.test(wake) && /\}, 450\)\);/.test(wake));
ok('wakeMap still stops nudging on user touch, pointer, wheel or key', /const mark = \(\) => \{ touched = true; viewerTouched = true; \}/.test(wake) && /if \(touched \|\| map\._animatingZoom \|\| !map\._loaded\) return;/.test(wake));
ok('street layer reports the first loaded source data and style data', /g\.on\('sourcedata', onSource\)/.test(bm) && /if \(e && e\.isSourceLoaded\) \{ g\.off\('sourcedata', onSource\); ready\(\); \}/.test(bm) && /g\.once\('styledata', ready\)/.test(bm));
ok('street layer still reports MapLibre render, load and idle', /g\.once\('render', ready\)/.test(bm) && /g\.once\('load', ready\)/.test(bm) && /g\.once\('idle', ready\)/.test(bm));
ok('map tools add a 700 ms fallback that ignores a replaced base map', /setTimeout\(ready, 700\)/.test(mt) && /const ready = \(\) => \{ if \(my === baseSeq/.test(mt));
ok('onBaseReady pans 1 px and back only before the user interacts', /if \(viewerTouched \|\| map\._animatingZoom \|\| !map\._loaded\) return;/.test(app) && /map\.panBy\(\[1, 0\], \{animate: false\}\);/.test(app) && /if \(vmap === map && !viewerTouched && !map\._animatingZoom\) map\.panBy\(\[-1, 0\], \{animate: false\}\);/.test(app));
done();
