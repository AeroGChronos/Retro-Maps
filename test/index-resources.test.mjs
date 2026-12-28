// Reference Index (abbreviations, old/current place names, map symbols) & External Resources (CC media + Google PSE).
// Run: node test/index-resources.test.mjs
import fs from 'node:fs';
import { ok, done } from './_t.mjs';
const eq = (name, a, b) => ok(name, a === b, `${a} !== ${b}`);
import '../www/js/refindex.js';
import '../www/js/resources.js';

const IDX = globalThis.RIM_INDEX;
const RES = globalThis.RIM_RESOURCES;

// ---- Reference Index ----
ok('index has substantial abbreviations, place names, and symbols',
  IDX.ABBREVIATIONS.length >= 45 && IDX.PLACE_NAMES.length >= 50 && IDX.SYMBOLS.length >= 18,
  `abbr=${IDX.ABBREVIATIONS.length} names=${IDX.PLACE_NAMES.length} sym=${IDX.SYMBOLS.length}`);

{
  const hits = IDX.search('R.S.', 'abbr');
  ok('search finds R.S. -> Railway Station', hits.length >= 1 && hits[0].item.code === 'R.S.' && /Railway Station/i.test(hits[0].item.meaning));
}
{
  const hits = IDX.search('Gauhati', 'names');
  ok('search finds Gauhati -> Guwahati', hits.length >= 1 && hits[0].item.oldName === 'Gauhati' && hits[0].item.currentName === 'Guwahati');
}
{
  const hits = IDX.search('contour', 'symbols');
  ok('search finds contour symbol with inline SVG', hits.length >= 1 && /<svg/.test(hits[0].item.svg));
}
{
  const exp = IDX.explainText('Gauhati R.S. D.B. 182');
  ok('explainText extracts abbreviations and historical place names',
    exp.abbrs.some(a => a.code === 'R.S.') &&
    exp.abbrs.some(a => a.code === 'D.B.') &&
    exp.names.some(n => n.oldName === 'Gauhati' && n.currentName === 'Guwahati'));
}
{
  // Synthetic 16x16 blue + green patch
  const w = 16, h = 16, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (i < 64) { data[i * 4] = 20; data[i * 4 + 1] = 100; data[i * 4 + 2] = 220; data[i * 4 + 3] = 255; }
    else { data[i * 4] = 40; data[i * 4 + 1] = 160; data[i * 4 + 2] = 60; data[i * 4 + 3] = 255; }
  }
  const cues = IDX.analyzeCropVisuals({ width: w, height: h, data });
  ok('analyzeCropVisuals detects blue hydrology and green vegetation cues',
    cues.some(c => c.symbolId === 'sym-river-perennial') && cues.some(c => c.symbolId === 'sym-forest'));
}

// ---- External Resources & Google Programmable Search Engine ----
eq('HISTORY_SEARCH_SITES has all 42 curated domains', RES.HISTORY_SEARCH_SITES.length, 42);
ok('HISTORY_SEARCH_SITES excludes Instagram and Facebook',
  !RES.HISTORY_SEARCH_SITES.some(s => /instagram|facebook/i.test(s)));

// Verify exact match with /workspace/retro-india-maps-test/history-search/history-search-sites-all.txt if present
if (fs.existsSync('/workspace/retro-india-maps-test/history-search/history-search-sites-all.txt')) {
  const fileSites = fs.readFileSync('/workspace/retro-india-maps-test/history-search/history-search-sites-all.txt', 'utf8')
    .split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  eq('HISTORY_SEARCH_SITES matches the 42-site curated list exactly',
    RES.HISTORY_SEARCH_SITES.join(','), fileSites.join(','));
}

ok('buildHistorySearchUrl returns null when cx is not configured (no multi-site OR fallback)',
  RES.buildHistorySearchUrl('Mailongdisa') === null);
{
  const u = RES.buildHistorySearchUrl('Mailongdisa', 'a1b2c3d4e5f6');
  ok('buildHistorySearchUrl builds exact-phrase cse.google.com URL when cx is set',
    u === 'https://cse.google.com/cse?cx=a1b2c3d4e5f6&q=%22Mailongdisa%22', u);
}
{
  const cc = RES.placeMediaLinks('Hatighisa');
  ok('placeMediaLinks returns direct Creative Commons links for the specific place',
    cc.length === 3 &&
    cc.every(m => m.url.includes('Hatighisa') && m.url.startsWith('https://')) &&
    cc.some(m => m.url.includes('commons.wikimedia.org')) &&
    cc.some(m => m.url.includes('openverse.org')) &&
    cc.some(m => m.url.includes('flickr.com')));
}
ok('ABOUT_GALLERIES holds general collections for About page only', RES.ABOUT_GALLERIES.length >= 8);

// ---- v24: India Rail Info + generic web search with district & state (IRFCA & Internet Archive removed) ----
ok('Google PSE UI stays disabled', RES.HISTORY_SEARCH_ENABLED === false);
{
  const l = RES.placeSiteSearchLinks('Mailongdisa', { district: 'Dima Hasao', state: 'Assam' });
  eq('placeSiteSearchLinks returns two buttons', l.length, 2);
  eq('button order: India Rail Info, Web search', l.map(x => x.label).join('|'), 'India Rail Info|Web search');
  eq('India Rail Info DuckDuckGo URL', l[0].url, 'https://duckduckgo.com/?q=Mailongdisa%20site%3Aindiarailinfo.com%2Fstation');
  eq('Generic web search combines place, district, state', l[1].query, 'Mailongdisa, Dima Hasao, Assam');
  eq('Generic web search DuckDuckGo URL', l[1].url, 'https://duckduckgo.com/?q=' + encodeURIComponent('Mailongdisa, Dima Hasao, Assam'));
  ok('IRFCA and Internet Archive removed from SITE_SEARCHES', !RES.SITE_SEARCHES.some(s => s.id === 'irfca' || s.id === 'archive'));
  const sp = RES.placeSiteSearchLinks('  New   Delhi & Co ', { district: 'New Delhi District', state: 'Delhi' });
  ok('place name is trimmed, whitespace collapsed and URL-encoded',
    sp[0].url === 'https://duckduckgo.com/?q=New%20Delhi%20%26%20Co%20site%3Aindiarailinfo.com%2Fstation', sp[0].url);
  const uni = RES.placeSiteSearchLinks('শিলিগুড়ি', { district: 'Darjeeling', state: 'West Bengal' });
  ok('non-ASCII place names are percent-encoded', uni[1].url === 'https://duckduckgo.com/?q=' + encodeURIComponent('শিলিগুড়ি, Darjeeling, West Bengal'), uni[1].url);
  ok('empty place name gives no buttons', RES.placeSiteSearchLinks('   ').length === 0 && RES.placeSiteSearchLinks(null).length === 0);
  ok('all site-search links are https duckduckgo.com', l.every(x => x.url.startsWith('https://duckduckgo.com/?q=')));
}

done();
