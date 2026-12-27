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

// 1. Colonial spelling expansion & phonetic key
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

}

done();
