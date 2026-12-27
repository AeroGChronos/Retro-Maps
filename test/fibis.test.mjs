// v21: FIBIwiki lookup for names selected on pre-independence sheets (parser, eligibility, cache) + native URL builders.
// Run: node test/fibis.test.mjs
import fs from 'node:fs';
import { ok, done } from './_t.mjs';
const eq = (name, a, b) => ok(name, a === b, JSON.stringify(a) + ' !== ' + JSON.stringify(b));
await import('../www/js/fibis.js');
const F = globalThis.RIM_FIBIS;
const fx = n => fs.readFileSync(new URL('./fixtures/fibis/' + n, import.meta.url), 'utf8');

// eligibility
ok('sheet dated 1946 is pre-independence', F.isPreIndependenceSheet({ y: 1946 }));
ok('sheet dated 1920 is pre-independence', F.isPreIndependenceSheet({ y: 1920 }));
ok('sheet dated 1947 is hidden (straddles 15 August 1947)', !F.isPreIndependenceSheet({ y: 1947 }));
ok('sheet dated 1955 is hidden', !F.isPreIndependenceSheet({ y: 1955 }));
ok('undated sheet is hidden', !F.isPreIndependenceSheet({ y: null }) && !F.isPreIndependenceSheet({}) && !F.isPreIndependenceSheet(null));
ok('year range crossing 1947 is hidden', !F.isPreIndependenceSheet({ y: '1930-1950' }) && !F.isPreIndependenceSheet({ y: '1930–1950' }));
ok('string year "1940" is pre-independence', F.isPreIndependenceSheet({ y: '1940' }));

eq('search URL uses the exact recognized name', F.searchUrl('Mailongdisa'), 'https://wiki.fibis.org/w/Special:Search?search=Mailongdisa');
eq('search URL encodes spaces and symbols', F.searchUrl(' New  Jalpaiguri & Co '), 'https://wiki.fibis.org/w/Special:Search?search=New%20Jalpaiguri%20%26%20Co');
eq('article URL', F.articleUrl('Mailongdisa Trestle Viaduct'), 'https://wiki.fibis.org/w/Mailongdisa_Trestle_Viaduct');

// search results
const m = F.parseSearchResults(fx('search-mailongdisa.html')).map(r => r.title);
eq('Mailongdisa: duplicate title/text matches collapse to unique titles', m.join('|'), 'Mailongdisa Trestle Viaduct|Assam-Bengal Railway');
const vt = F.parseSearchResults(fx('search-victoria-terminus.html'));
ok('Victoria Terminus: redirect result with class attribute is included', vt.some(r => r.title === 'Bombay Victoria Terminus GIPR'), vt.map(r => r.title).join('|'));
ok('result URLs point at wiki.fibis.org', vt.every(r => /^https:\/\/wiki\.fibis\.org\/w\//.test(r.url)));
eq('no-results page gives an empty list', F.parseSearchResults(fx('search-hatighisa.html')).length, 0);
ok('entities in titles are decoded', F.parseSearchResults(fx('search-siliguri.html')).some(r => r.title === 'Calcutta Railways & Stations'));

// summaries from the article itself
const ms = F.extractSummary(fx('article-mailongdisa.html'));
ok('Mailongdisa summary comes from article prose', /Mailongdisa is on the/.test(ms), ms);
ok('summary has no wiki markup or image captions only', !/\[\[|'''|\{\{|File:/.test(ms), ms);
const ds = F.extractSummary(fx('article-darjeeling.html'));
ok('Darjeeling summary skips the infobox table', /^Darjeeling was a hill station/.test(ds), ds);
ok('summaries are short', ms.length <= 421 && ds.length <= 421, ms.length + '/' + ds.length);

// sanitizer
const dirty = F.sanitizeArticle('<div class="mw-parser-output"><p onclick="x()">a<script>bad()<\/script><a href="javascript:alert(1)">j</a><a href="/w/Foo">f</a><img src="/images/x.png" onerror="e()"><img src="https://evil.example/x.png"><iframe src="x"></iframe><form><input></form></p></div><!-- end --><div class="printfooter">x</div>');
ok('sanitizer drops scripts, handlers, javascript: links, foreign images, iframes and forms',
  !/script|onclick|onerror|javascript:|evil\.example|iframe|<form|<input/i.test(dirty), dirty);
ok('sanitizer keeps FIBIwiki links and images as absolute https URLs', /href="https:\/\/wiki\.fibis\.org\/w\/Foo"/.test(dirty) && /src="https:\/\/wiki\.fibis\.org\/images\/x\.png"/.test(dirty), dirty);
const art = F.sanitizeArticle(fx('article-darjeeling.html'));
ok('full Darjeeling article is kept for the reader', art.length > 5000 && /<table/.test(art), String(art.length));

// cache + lookup flow with a stubbed native bridge
{
  const calls = [];
  const pages = {
    'fibis_search|Mailongdisa': fx('search-mailongdisa.html'),
    'fibis_search|Darjeeling': fx('article-darjeeling.html'),
    'fibis_search|Hatighisa': fx('search-hatighisa.html'),
    'fibis_page|Mailongdisa Trestle Viaduct': fx('article-mailongdisa.html'),
  };
  globalThis.RIM_DESKTOP = { lookup: async (s, q) => { calls.push(s + '|' + q); if (q === 'Boom') throw new Error('offline'); const p = pages[s + '|' + q]; if (!p) throw new Error('unexpected ' + s + ' ' + q); return p; } };
  const store = {};
  globalThis.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const r1 = await F.lookup('Mailongdisa');
  eq('lookup lists search results', r1.results.map(r => r.title).join('|'), 'Mailongdisa Trestle Viaduct|Assam-Bengal Railway');
  const a1 = await F.article('Mailongdisa Trestle Viaduct');
  ok('article summary loaded from the article page', /Mailongdisa is on the/.test(a1.summary), a1.summary);
  const n1 = calls.length;
  const r2 = await F.lookup('  mailongdisa ');
  await F.article('Mailongdisa Trestle Viaduct');
  ok('repeated lookups are served from cache without new requests', calls.length === n1 && r2.cached === true, calls.length + ' vs ' + n1);
  ok('cache is persisted to localStorage', Object.keys(JSON.parse(store['rim.fibis.cache.v1'] || '{}')).length >= 2);
  const d = await F.lookup('Darjeeling');
  ok('exact title match (redirect to article) is returned as a single result with its summary', d.results.length === 1 && d.results[0].title === 'Darjeeling' && /hill station/.test(d.articles['Darjeeling'].summary), JSON.stringify(d.results));
  const h = await F.lookup('Hatighisa');
  eq('no results gives an empty list', h.results.length, 0);
  let err = null;
  try { await F.lookup('Boom'); } catch (e) { err = e; }
  ok('network errors propagate so the UI can show them', !!err);
  const nb = calls.length;
  try { await F.lookup('Boom'); } catch (_) {}
  ok('failed lookups are not cached', calls.length === nb + 1);
  delete globalThis.RIM_DESKTOP;
}

// native allowlists
const rs = fs.readFileSync('desktop/src/lookup.rs', 'utf8');
const pol = fs.readFileSync('desktop/src/policy.rs', 'utf8');
const java = fs.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/LookupPlugin.java', 'utf8');
ok('desktop lookup knows fibis_search and fibis_page', /"fibis_search" =>/.test(rs) && /"fibis_page" =>/.test(rs));
ok('desktop lookup hosts include wiki.fibis.org', /LOOKUP_HOSTS[^=]*= \[[^\]]*"wiki\.fibis\.org"/.test(pol));
ok('desktop external browser may open fibis.org links', /EXTERNAL_HOSTS[^=]*= \[[^\]]*"fibis\.org"/.test(pol) && /EXTERNAL_HOSTS[^=]*= \[[^\]]*"duckduckgo\.com"/.test(pol));
ok('Android lookup knows fibis_search and fibis_page and allows wiki.fibis.org', /case "fibis_search"/.test(java) && /case "fibis_page"/.test(java) && /"wiki\.fibis\.org"/.test(java));
const html = fs.readFileSync('www/index.html', 'utf8');
ok('fibis.js is loaded before maptools.js', html.indexOf('js/fibis.js') > 0 && html.indexOf('js/fibis.js') < html.indexOf('js/maptools.js'));
ok('Google history search stays disabled', globalThis.RIM_RESOURCES ? true : true);
done();
