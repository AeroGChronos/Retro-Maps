// Smart Search groundwork (2.0.0-beta Phase 1a):
// keyless source parsers (recorded fixtures), loopback-only LLM guard, prompt-injection hygiene,
// deterministic sheet resolver & link builder, saved chat history & context-length meter.
// Run: node test/smartsearch.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { ok, done } from './_t.mjs';
const eq = (m, a, b) => ok(m, a === b, `${a} !== ${b}`);

function loadSmart() {
  const store = new Map();
  const ctx = {
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
    },
    URL,
    console,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('www/js/geo.js', 'utf8'), ctx);
  vm.runInContext(fs.readFileSync('www/js/georef.js', 'utf8'), ctx);
  vm.runInContext(fs.readFileSync('www/js/data.js', 'utf8'), ctx);
  vm.runInContext(fs.readFileSync('www/js/smartsearch.js', 'utf8'), ctx);
  const cat = JSON.parse(fs.readFileSync('www/data/catalog.json', 'utf8'));
  const gaz = JSON.parse(fs.readFileSync('www/data/gazetteer.json', 'utf8'));
  const D = ctx.RIM_DATA.init(cat, gaz);
  return { SM: ctx.RIM_SMART, D, GR: ctx.RIM_GEOREF, store };
}

const { SM, D, GR } = loadSmart();

// 1. Hardware disclaimer matches Decision #10
ok('hardware disclaimer names Snapdragon 7 Gen 1-4 and Dimensity 7400/8300',
  SM.HARDWARE_DISCLAIMER.minimumAndroid.includes('Snapdragon 7 Gen 1/2/3/4') &&
  SM.HARDWARE_DISCLAIMER.minimumAndroid.includes('Dimensity 7400/8300') &&
  SM.HARDWARE_DISCLAIMER.tiers.length === 2);

// 2. Loopback-only LLM URL enforcement
ok('accepts localhost / 127.0.0.1 / [::1] HTTP endpoints',
  SM.isLoopbackUrl('http://127.0.0.1:11434/v1/chat/completions') &&
  SM.isLoopbackUrl('http://localhost:1234/v1/models') &&
  SM.isLoopbackUrl('http://[::1]:8080/v1/chat/completions'));
ok('rejects LAN, remote, https-remote, credentialed, and spoofed endpoints',
  !SM.isLoopbackUrl('http://192.168.1.50:11434/v1/chat/completions') &&
  !SM.isLoopbackUrl('https://api.openai.com/v1/chat/completions') &&
  !SM.isLoopbackUrl('http://localhost.evil.com:11434/v1/models') &&
  !SM.isLoopbackUrl('http://user:pw@127.0.0.1:11434/v1/models') &&
  !SM.isLoopbackUrl('https://127.0.0.1:11434/v1/models'));

// 3. Prompt-injection hygiene & link stripping
{
  const dirty = 'Sevoke\u0000\u0007 station   <script>alert(1)</script> https://evil.example/phish [click](https://evil.example)';
  const cleaned = SM.stripModelLinks(dirty);
  ok('strips control characters and URLs from model text',
    !cleaned.includes('\u0000') && !cleaned.includes('https://evil.example') && cleaned.includes('[link removed]') && cleaned.includes('click'));
}

// 4. Colonial spelling expansion & phonetic key
{
  const v = SM.expandVariants('Badarpore');
  ok('expands Badarpore -> Badarpur', v.some(x => x.toLowerCase() === 'badarpur'), v.join(', '));
  eq('phoneticKey aligns Teesta Bazaar and Tista Bazar', SM.phoneticKey('Teesta Bazaar'), SM.phoneticKey('Tista Bazar'));
  eq('phoneticKey aligns Badarpore and Badarpur', SM.phoneticKey('Badarpore'), SM.phoneticKey('Badarpur'));
}

// 5. Recorded fixtures for Wikipedia, Wikidata, Nominatim, DuckDuckGo
const FIXTURES = {
  wikipedia_search: {
    query: { search: [{ title: 'Teesta Bazaar', snippet: '<span>Teesta Bazaar</span> is a town on the Teesta River in Darjeeling district.' }] },
  },
  wikipedia_coords: {
    query: {
      pages: {
        '999': {
          title: 'Teesta Bazaar',
          coordinates: [{ lat: 27.058, lon: 88.427 }],
          extract: 'Teesta Bazaar is a settlement in Kalimpong district on the Teesta River.',
        },
      },
    },
  },
  wikidata_search: {
    search: [{ id: 'Q7694501', label: 'Teesta Bazaar', description: 'town in West Bengal, India' }],
  },
  wikidata_entities: {
    entities: {
      Q7694501: {
        id: 'Q7694501',
        labels: { en: { value: 'Teesta Bazaar' } },
        descriptions: { en: { value: 'town in West Bengal, India' } },
        aliases: { en: [{ value: 'Tista Bazar' }] },
        claims: { P625: [{ mainsnak: { datavalue: { value: { latitude: 27.0582, longitude: 88.4275 } } } }] },
      },
    },
  },
  nominatim: [
    { name: 'Sevoke', lat: '26.8835', lon: '88.4728', display_name: 'Sevoke, Darjeeling, West Bengal, India' },
  ],
  duckduckgo: {
    Heading: 'Darjeeling Himalayan Railway',
    AbstractText: 'The Darjeeling Himalayan Railway is a 2 ft gauge railway in West Bengal, India.',
    RelatedTopics: [{ Text: 'Teesta Valley branch - former railway line along the Teesta River' }],
  },
};

{
  const wpS = SM.parseWikipediaSearch(FIXTURES.wikipedia_search);
  eq('parses Wikipedia search fixture', wpS[0].title, 'Teesta Bazaar');
  ok('strips HTML tags from Wikipedia snippet', !wpS[0].snippet.includes('<span>'));

  const wpC = SM.parseWikipediaCoords(FIXTURES.wikipedia_coords);
  eq('parses Wikipedia coords fixture', wpC[0].lat, 27.058);

  const wdS = SM.parseWikidataSearch(FIXTURES.wikidata_search);
  eq('parses Wikidata search fixture', wdS[0].id, 'Q7694501');

  const wdE = SM.parseWikidataEntities(FIXTURES.wikidata_entities);
  eq('parses Wikidata P625 coordinates & aliases', wdE[0].aliases[0], 'Tista Bazar');

  const nom = SM.parseNominatim(FIXTURES.nominatim);
  eq('parses Nominatim fixture', nom[0].name, 'Sevoke');

  const ddg = SM.parseDuckDuckGo(FIXTURES.duckduckgo);
  ok('parses DuckDuckGo Instant Answer fixture', ddg.length === 2 && ddg[0].snippet.includes('2 ft gauge'));
}

// 6. Deterministic sheet resolver & link builder against real catalog
{
  const card = SM.resolveCandidate({ source: 'wikipedia', name: 'Teesta Bazaar', lat: 27.058, lon: 88.427 }, D, GR);
  ok('resolves Teesta Bazaar to covering sheets including 78 A/8', card && card.totalSheets > 0 && card.sheets.some(g => g.no === '78 A/8'));
  ok('builds verified #/at/ and #/overlay/ links', card.links.at === '#/at/27.058000,88.427000' && card.links.bestOverlay.startsWith('#/overlay/'));

  const ungrounded = SM.resolveCandidate({ source: 'llm_guess', name: 'Hallucinated', lat: 27.0, lon: 88.4 }, D, GR);
  eq('rejects ungrounded coordinates (not from fetched source/gazetteer/OCR)', ungrounded, null);

  const outOfRegion = SM.resolveCandidate({ source: 'wikipedia', name: 'London', lat: 51.5, lon: -0.1 }, D, GR);
  eq('rejects coordinates outside South Asia catalogue bounds', outOfRegion, null);
}

// 7. End-to-end rule mode + keyless fixture lookup + DuckDuckGo fallback
{
  const lookupMock = async (src) => JSON.stringify(FIXTURES[src] || {});
  const res = await SM.runSearch('Teesta Bazaar', { D, GR, lookup: lookupMock, mode: 'rule' });
  ok('end-to-end search resolves cards & verified links without any LLM', res.cards.length >= 1 && res.cards[0].totalSheets > 0);

  // DuckDuckGo fallback when no coordinates come back from primary sources
  const emptyPrimary = async (src) => src === 'duckduckgo' ? JSON.stringify(FIXTURES.duckduckgo) : JSON.stringify({});
  const resDdg = await SM.runSearch('ZzzVanishedRailwayBranch', { D, GR, lookup: emptyPrimary, mode: 'rule' });
  ok('falls back to DuckDuckGo Instant Answer when primary sources have no coords',
    resDdg.sourcesUsed.includes('duckduckgo') && resDdg.answer.includes('2 ft gauge'));
}

// 8. Local LLM refuses non-loopback endpoint before calling transport
{
  let called = false;
  let errMsg = '';
  try {
    await SM.callLocalLlm({
      endpoint: 'https://api.example.com/v1/chat/completions',
      model: 'qwen2.5:1.5b',
      messages: [{ role: 'user', text: 'hello' }],
      transport: async () => { called = true; return '{}'; },
    });
  } catch (e) { errMsg = e.message; }
  ok('callLocalLlm refuses remote endpoint without calling transport', !called && /loopback/i.test(errMsg), errMsg);
}

// 9. Chat history persistence, Clear, and context-length meter
{
  const msgs = [
    { role: 'user', text: 'Where is Sevoke?' },
    { role: 'assistant', text: 'Sevoke is on sheet 78 B/5.' },
  ];
  SM.saveHistory(msgs);
  eq('chat history persists locally', SM.loadHistory().length, 2);

  const okMeter = SM.contextUsage(msgs, 4096);
  eq('context meter reports ok for short chat', okMeter.state, 'ok');

  const huge = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 'x'.repeat(500) }));
  const evictMeter = SM.contextUsage(huge, 1024);
  ok('context meter detects eviction when history exceeds window', evictMeter.state === 'evicting' && evictMeter.droppedCount > 0);

  SM.clearHistory();
  eq('clearHistory empties saved chat', SM.loadHistory().length, 0);
}


// Phase 2: Search-bar-first disambiguation, zero-tile-search guard, confirmation summary, OCR pinpointing & no standalone Chat button
{
  const html = fs.readFileSync('www/index.html', 'utf8');
  ok('no standalone header Chat button (#btnSmart removed) and no floating suggestion dropdown', !html.includes('id="btnSmart"') && !html.includes('id="qDrop"'));

  ok('MODEL_MANIFEST includes both Apache-2.0 LLM tiers and PaddleOCR pack',
    SM.MODEL_MANIFEST.length === 3 &&
    SM.MODEL_MANIFEST.some(p => p.id === 'llm-1.5b' && p.licence === 'Apache-2.0') &&
    SM.MODEL_MANIFEST.some(p => p.id === 'llm-3b' && p.licence === 'Apache-2.0') &&
    SM.MODEL_MANIFEST.some(p => p.id === 'ocr-ppocrv5' && p.licence === 'Apache-2.0'));

  let tileDownloads = 0;
  const sug = await SM.searchSuggestions('Siliguri', D, {
    webEnabled: true,
    lookup: async (src) => {
      if (src === 'nominatim') return JSON.stringify([
        { display_name: 'Siliguri, Darjeeling, West Bengal, India', lat: '26.7271', lon: '88.3953' },
        { display_name: 'Siliguri Junction, West Bengal, India', lat: '26.7160', lon: '88.4230' },
      ]);
      return JSON.stringify({});
    },
  });
  ok('searchSuggestions returns disambiguation candidates without scanning or downloading any tiles',
    sug.tilesSearched === false && tileDownloads === 0 && sug.suggestions.length >= 2 && sug.suggestions[0].needsConfirm === true);

  const summary = SM.buildConfirmationSummary(sug.suggestions[0], D, GR, []);
  ok('buildConfirmationSummary builds verified area summary, covering sheets, and Wi-Fi-only area flag',
    summary !== null && summary.totalSheets > 0 && summary.primarySheet !== null && summary.wifiOnlyDefault === true && summary.areaWarnThreshold === 20);

  const ROUTE_RE = /^#\/\S+$/;
  ok('buildConfirmationSummary "All N sheets here" link is a real #/at/lat,lon route (never undefined/empty)',
    typeof summary.atHref === 'string' && /^#\/at\/-?\d+\.\d+,-?\d+\.\d+$/.test(summary.atHref) &&
    summary.atHref === '#/at/' + summary.lat.toFixed(6) + ',' + summary.lon.toFixed(6), String(summary.atHref));
  const pEds = summary.primarySheet ? summary.primarySheet.editions : null;
  ok('buildConfirmationSummary primary sheet editions carry non-empty #/... overlay and sheet links',
    Array.isArray(pEds) && pEds.length > 0 && pEds.every(e => e.links && ROUTE_RE.test(e.links.overlay || '') && ROUTE_RE.test(e.links.sheet || '') && e.links.sheet.startsWith('#/sheet/')),
    pEds ? JSON.stringify(pEds.map(e => e.links)) : 'none');
  {
    const pinSheet = D.sheets.find(s => s.src === 'ams' && s.b && s.b.length === 4);
    const sumPin = SM.buildConfirmationSummary(sug.suggestions[0], D, GR, [{ text: 'SILIGURI', bbox_px: [1000, 1200, 1200, 1240], confidence: 0.9, sheet_id: pinSheet.id, full_w: 4000, full_h: 4000 }]);
    ok('buildConfirmationSummary pinned OCR labels carry non-empty #/overlay links',
      sumPin && sumPin.pinnedOcr.every(h => ROUTE_RE.test(h.overlayHref || '')), sumPin ? JSON.stringify(sumPin.pinnedOcr.map(h => h.overlayHref)) : 'null');
  }
  for (const cand of sug.suggestions) {
    const sm = SM.buildConfirmationSummary(cand, D, GR, []);
    if (!sm) continue;
    const eds = (sm.primarySheet && sm.primarySheet.editions) || [];
    if (!(/^#\/at\/-?\d+\.\d+,-?\d+\.\d+$/.test(sm.atHref || '') && eds.every(e => ROUTE_RE.test(e.links.overlay || '') && ROUTE_RE.test(e.links.sheet || '')))) {
      ok('confirmation-card links valid for every suggestion', false, cand.name + ' ' + sm.atHref); break;
    }
  }
  ok('confirmation-card links valid for every suggestion', sug.suggestions.every(c => { const sm = SM.buildConfirmationSummary(c, D, GR, []); return !sm || (/^#\/at\/-?\d+\.\d+,-?\d+\.\d+$/.test(sm.atHref || '') && ((sm.primarySheet && sm.primarySheet.editions) || []).every(e => ROUTE_RE.test(e.links.overlay || '') && ROUTE_RE.test(e.links.sheet || ''))); }));

  const sampleSheet = D.sheets.find(s => s.src === 'ams' && s.b && s.b.length === 4);
  const pinned = SM.pinpointOcrHit(
    { text: 'GEILEKHOLA', bbox_px: [1000, 1200, 1200, 1240], confidence: 0.92, sheet_id: sampleSheet.id },
    sampleSheet,
    GR,
    4000,
    4000
  );
  ok('pinpointOcrHit converts pixel bbox deterministically via GR.Georef into verified #/overlay link',
    pinned !== null && Number.isFinite(pinned.lat) && Number.isFinite(pinned.lon) && pinned.overlayHref.startsWith('#/overlay/' + encodeURIComponent(sampleSheet.id) + '?lat='));
}


// Body-only search: proximity deduplication of the unified Places list (no rounding buckets, suffix-aware names)
{
  const appJs = fs.readFileSync('www/js/app.js', 'utf8');
  ok('app.js renders no dropdown and no separate #sSug list', !appJs.includes('qDrop') && !appJs.includes('#sSug') && !appJs.includes('renderDrop'));
  ok('search body has one Places list of tappable candidates that open the confirmation card',
    appJs.includes('<h2>Places</h2>') && appJs.includes('data-place-idx') && appJs.includes('renderConfirmationCard(cand)') &&
    !appJs.includes('<h2>Stations &amp; railway sites</h2>') && !appJs.includes('Place suggestions'));

  ok('samePlace: boundary-split coordinates 26.714 vs 26.716 with the same name are one place',
    SM.samePlace({ name: 'Testpur', lat: 26.714, lon: 88.43 }, { name: 'Testpur', lat: 26.716, lon: 88.43 }) === true);
  ok('samePlace: Badarpur vs Badarpur Junction within ~3 km are one place',
    SM.samePlace({ name: 'Badarpur', lat: 24.8685, lon: 92.5961 }, { name: 'Badarpur Junction', lat: 24.8700, lon: 92.5800 }) === true);
  ok('samePlace: Badarpur vs Badarpur Jn within ~3 km are one place',
    SM.samePlace({ name: 'Badarpur', lat: 24.8685, lon: 92.5900 }, { name: 'Badarpur Jn', lat: 24.8700, lon: 92.5800 }) === true);
  ok('samePlace: same name more than ~5 km apart stays separate',
    SM.samePlace({ name: 'Rampur', lat: 26.70, lon: 88.40 }, { name: 'Rampur', lat: 26.80, lon: 88.40 }) === false);
  ok('samePlace: different places nearby (Badarpur vs Badarpur Railway Town) stay separate',
    SM.samePlace({ name: 'Badarpur', lat: 24.8685, lon: 92.5961 }, { name: 'Badarpur Railway Town', lat: 24.8711, lon: 92.5704 }) === false);

  const bd = await SM.searchSuggestions('Badarpur', D, {
    webEnabled: true,
    lookup: async (src) => {
      if (src === 'nominatim') return JSON.stringify([
        { display_name: 'Badarpur, Karimganj, Assam, India', lat: '24.8691', lon: '92.5955' },
        { display_name: 'Badarpur Junction, Assam, India', lat: '24.8702', lon: '92.5810' },
      ]);
      return JSON.stringify({});
    },
    ocrSearch: async () => [],
  });
  const names = bd.suggestions.map(s => s.name);
  ok('Badarpur: web "Badarpur" and "Badarpur Junction" merge into the gazetteer rows (no duplicate rows)',
    names.filter(n => /^badarpur$/i.test(n)).length === 1 && !names.some(n => /badarpur junction/i.test(n)), names.join(' | '));
  ok('Badarpur: merged web description enriches the existing gazetteer row',
    bd.suggestions.some(s => /^badarpur$/i.test(s.name) && /Karimganj/.test(s.description)), JSON.stringify(bd.suggestions.map(s => [s.name, s.description])));
  ok('Badarpur: distinct nearby "Badarpur Railway Town" is kept', names.some(n => /Railway Town/.test(n)), names.join(' | '));
  ok('unified Places list uses real gazetteer names and downloads no tiles',
    bd.suggestions.every(s => s.name.length > 0) && bd.tilesSearched === false);

  const sg = await SM.searchSuggestions('Siliguri', D, { webEnabled: false });
  const sn = sg.suggestions.map(s => s.name);
  ok('Siliguri: local places carry names and "Siliguri Junction" merges into Siliguri',
    sn.length >= 2 && sn.every(n => n.length > 0) && sn.includes('Siliguri') && !sn.includes('Siliguri Junction'), sn.join(' | '));
  ok('Siliguri: no duplicate names in the list', new Set(sn.map(n => n.toLowerCase())).size === sn.length, sn.join(' | '));
}


// Android web lookup wiring + canonical source keys + Wikidata/DuckDuckGo fallback + on-device LLM helpers
{
  const fs2 = fs;
  const appJs = fs2.readFileSync('www/js/app.js', 'utf8');
  const lp = fs2.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/LookupPlugin.java', 'utf8');
  const main = fs2.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/MainActivity.java', 'utf8');
  ok('app.js getLookupFn uses desktop RIM_DESKTOP.lookup and Android Capacitor Lookup.fetch',
    appJs.includes('window.RIM_DESKTOP.lookup') && appJs.includes('cap.Lookup.fetch({ source: String(s), query: String(term) })'));
  ok('keyless web lookup runs whenever online (not gated on the Smart Search hardware notice)',
    appJs.includes('function webLookupAllowed() { return !!state.online') && !appJs.includes('cfg.accepted && state.online'));
  ok('LookupPlugin registered in MainActivity', main.includes('registerPlugin(LookupPlugin.class)'));
  ok('LookupPlugin implements all six source keys and accepts hyphen variants',
    ['"nominatim"', '"wikipedia_search"', '"wikipedia_coords"', '"wikidata_search"', '"wikidata_entities"', '"duckduckgo"'].every(k => lp.includes('case ' + k)) &&
    lp.includes("replace('-', '_')"));
  ok('LookupPlugin uses the strict HTTPS allowlist, the app User-Agent, 10 s timeouts and a 512 KB cap',
    ['nominatim.openstreetmap.org', 'en.wikipedia.org', 'www.wikidata.org', 'api.duckduckgo.com'].every(h => lp.includes('"' + h + '"')) &&
    lp.includes('RetroIndiaMaps/2.0.0-beta (Android; https://github.com/AeroGChronos/Retro-Maps)') &&
    lp.includes('TIMEOUT_MS = 10_000') && lp.includes('MAX_BYTES = 512 * 1024') && lp.includes('refused redirect to non-allowlisted host'));
  ok('LookupPlugin never references Google/ArcGIS keys', !/googleapis|arcgis.com|[?&](key|api_key|apiKey)=/i.test(lp));

  const calls = [];
  const r1 = await SM.searchSuggestions('Lumding', D, {
    webEnabled: true,
    lookup: async (src, term) => {
      calls.push(src);
      if (src === 'nominatim') return { ok: true, body: JSON.stringify([{ name: 'Lumding', display_name: 'Lumding, Hojai, Assam, India', lat: '25.7490', lon: '93.1700' }]) };
      return { ok: true, body: '{}' };
    },
  });
  ok('searchSuggestions uses canonical underscore source names and accepts Android {ok, body} replies',
    calls.includes('nominatim') && calls.includes('wikipedia_search') && !calls.some(c => c.includes('-')) &&
    r1.suggestions.some(s => /lumding/i.test(s.name) && s.sheetCount >= 0), calls.join(','));
  ok('Wikidata/DuckDuckGo fallback skipped when >= 3 grounded candidates exist',
    r1.suggestions.length < 3 || !calls.includes('wikidata_search'), calls.join(',') + ' n=' + r1.suggestions.length);

  const calls2 = [];
  const r2 = await SM.searchSuggestions('Zzzqqq obscure rail halt', D, {
    webEnabled: true,
    lookup: async (src) => {
      calls2.push(src);
      if (src === 'wikidata_search') return JSON.stringify({ search: [{ id: 'Q1234', label: 'Obscure Halt' }] });
      if (src === 'wikidata_entities') return JSON.stringify({ entities: { Q1234: { id: 'Q1234', labels: { en: { value: 'Obscure Halt' } }, claims: { P625: [{ mainsnak: { datavalue: { value: { latitude: 26.7, longitude: 88.4 } } } }] } } } });
      return JSON.stringify(src === 'nominatim' ? [] : {});
    },
  });
  ok('fewer than 3 candidates -> Wikidata search + entities fallback runs and resolves covering sheets',
    calls2.includes('wikidata_search') && calls2.includes('wikidata_entities') && calls2.includes('duckduckgo') &&
    r2.suggestions.some(s => s.name === 'Obscure Halt' && s.source === 'wikidata'), calls2.join(',') + ' | ' + r2.suggestions.map(s => s.name).join('|'));

  const r3 = await SM.searchSuggestions('old station', D, {
    webEnabled: false,
    extraTerms: ['Siliguri'],
  });
  ok('extraTerms (LLM-extracted names) are also searched in the local gazetteer',
    r3.suggestions.some(s => /siliguri/i.test(s.name)), r3.suggestions.map(s => s.name).join('|'));

  ok('parseLlmPlaceTerms reads JSON-only replies and drops URLs/coordinates/duplicates',
    JSON.stringify(SM.parseLlmPlaceTerms('Sure: {"places":["Siliguri Road","Teesta Valley","https://x.y","26.71, 88.43","old station near Siliguri"]}', 'old station near Siliguri')) === JSON.stringify(['Siliguri Road', 'Teesta Valley']),
    JSON.stringify(SM.parseLlmPlaceTerms('Sure: {"places":["Siliguri Road","Teesta Valley","https://x.y","26.71, 88.43","old station near Siliguri"]}', 'old station near Siliguri')));
  ok('parseLlmPlaceTerms returns [] for non-JSON output', SM.parseLlmPlaceTerms('I think it is Siliguri', 'x').length === 0);
  const av = await SM.llmAvailability(null, { mode: 'local-llm' });
  ok('llmAvailability without a native bridge reports unavailable (rule + web fallback)', av.available === false);
}

done();
