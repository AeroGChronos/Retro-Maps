/* Retro India Maps — Wikipedia summaries for places (MIT)
 * REST summary: https://<lang>.wikipedia.org/api/rest_v1/page/summary/<title>   (CORS: *)
 * Action API (geosearch, opensearch, langlinks) with origin=*.
 * Article choice for a place: hand-written titles first, then Wikipedia geosearch around the coordinates,
 * then an opensearch by name; every candidate is checked against the place's coordinates. */
(function (G) {
  'use strict';
  const LANGS = {en: 'English', bn: 'বাংলা', hi: 'हिन्दी'};
  const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const km = (G.RIM_GEO && G.RIM_GEO.km) || ((a, b, c, d) => Math.hypot(a - c, b - d) * 111);
  // 'Siliguri Jn. (old)' -> 'Siliguri Junction'
  const cleanName = n => String(n).replace(/\(.*?\)/g, '').replace(/\bJn\.?\b/gi, 'Junction').replace(/\bR\.?\s?S\.?\b/g, '').replace(/\s+/g, ' ').trim();
  const NOISE = /(railway|station|constituency|district|block|assembly|school|college|university|airport|temple|church|\bcd\b)/i;

  function create(opts) {
    const f = (opts && opts.fetch) || G.fetch.bind(G);
    const store = (opts && opts.cache) || {get: () => null, set: () => {}};
    const online = () => (opts && opts.online ? opts.online() : true);
    const timeoutMs = (opts && opts.timeoutMs) || 12000;
    const host = lang => `https://${Object.prototype.hasOwnProperty.call(LANGS, lang) ? lang : 'en'}.wikipedia.org`;   // only en/bn/hi, whatever is in storage
    // Every request has a timeout, so a stalled connection ends in an error message instead of "Loading…" forever.
    const j = async url => {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      let timer, timedOut = false;
      const limit = new Promise((_, rej) => { timer = setTimeout(() => { timedOut = true; if (ctl) ctl.abort(); rej(new Error('Wikipedia did not answer in time')); }, timeoutMs); });
      try {
        const r = await Promise.race([f(url, {headers: {'Accept': 'application/json'}, signal: ctl ? ctl.signal : undefined}), limit]);
        if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
        return await Promise.race([r.json(), limit]);
      } catch (e) { if (timedOut) throw new Error('Wikipedia did not answer in time'); throw e; }
      finally { clearTimeout(timer); limit.catch(() => {}); }
    };
    const api = (lang, q) => j(host(lang) + '/w/api.php?format=json&origin=*&' + q);

    function norm(d, lang) {
      return {lang, title: d.title, description: d.description || '', extract: d.extract || '', type: d.type || 'standard',
        thumb: d.thumbnail ? d.thumbnail.source : '', coords: d.coordinates || null,
        url: (d.content_urls && d.content_urls.desktop && d.content_urls.desktop.page) || `${host(lang)}/wiki/${encodeURIComponent(String(d.title).replace(/ /g, '_'))}`};
    }
    async function summary(lang, title) {
      const d = await j(`${host(lang)}/api/rest_v1/page/summary/${encodeURIComponent(String(title).replace(/ /g, '_'))}`);
      return norm(d, lang);
    }
    async function langTitle(title, lang) {   // title in `lang` for an English article, or null
      if (lang === 'en') return title;
      const d = await api('en', `action=query&prop=langlinks&lllang=${lang}&llprop=url&redirects=1&titles=${encodeURIComponent(title)}`);
      const pg = d.query && Object.values(d.query.pages)[0];
      const ll = pg && pg.langlinks && pg.langlinks[0];
      return ll ? (ll['*'] || ll.title) : null;
    }
    const okSummary = s => s && s.type !== 'disambiguation' && s.extract;

    // Find the best English article for a place. Returns {summary, via} or null.
    async function find(place) {
      const tried = new Set(), name = cleanName(place.name), fn = fold(name);
      const check = async (title, via, rule) => {
        if (!title || tried.has(title)) return null; tried.add(title);
        let s; try { s = await summary('en', title); } catch (e) { if (e.status === 404) return null; throw e; }
        if (!okSummary(s)) return null;
        if (rule === 'hand') return {summary: s, via};
        const maxKm = place.kind === 'station' ? 6 : 25;
        if (s.coords) { if (km(place.lat, place.lon, s.coords.lat, s.coords.lon) <= maxKm) return {summary: s, via}; return null; }
        // no coordinates on the article: accept only a clear title match
        const ft = fold(s.title);
        if (place.kind === 'station' ? (ft.includes(fn) && /station/.test(ft)) : (ft === fn || ft.startsWith(fn + ','))) return {summary: s, via};
        return null;
      };
      for (const t of place.wiki || []) { const r = await check(t, 'curated', 'hand'); if (r) return r; }
      if (place.kind === 'historic' || !place.lat) return null;
      if (place.kind === 'station') {
        for (const q of [name + ' railway station', name.replace(/ Junction$/i, '') + ' Junction railway station']) {
          const d = await api('en', `action=opensearch&limit=3&search=${encodeURIComponent(q)}`); for (const t of d[1] || []) { const r = await check(t, 'search', 'geo'); if (r) return r; }
        }
        return null;
      }
      try {   // articles whose coordinates lie near the place
        const g = await api('en', `action=query&list=geosearch&gscoord=${place.lat}|${place.lon}&gsradius=8000&gslimit=25`);
        const hits = ((g.query && g.query.geosearch) || []).filter(h => !NOISE.test(h.title) && (fold(h.title) === fn || fold(h.title).startsWith(fn + ',') || fold(h.title).startsWith(fn + ' ')));
        for (const h of hits.sort((a, b) => a.dist - b.dist)) { const r = await check(h.title, 'near', 'geo'); if (r) return r; }
      } catch (e) { if (e.status) throw e; }
      for (const q of [name + ', ' + place.state, name]) {
        const d = await api('en', `action=query&list=search&srlimit=3&srsearch=${encodeURIComponent(q)}`);
        for (const h of (d.query && d.query.search) || []) { const r = await check(h.title, 'search', 'geo'); if (r) return r; }
      }
      return null;
    }

    // Public: load(place, lang) -> {status: 'ok'|'none'|'lang-missing'|'offline'|'error', summary, english, related, fromCache}
    async function load(place, lang, title) {
      lang = lang || 'en';
      const key = 'w|' + lang + '|' + (title || (place.name + '|' + place.lat + '|' + place.lon));
      const cached = store.get(key);
      const related = (place.wiki || []).slice(1);
      const wrap = (status, o) => Object.assign({status, related, lang}, o);
      if (!online() && cached) return wrap(cached.status, Object.assign({}, cached, {fromCache: true}));
      if (!online()) return wrap('offline', {});
      try {
        let en;
        if (title) { en = {summary: await summary('en', title), via: 'curated'}; } else { en = await find(place); }
        if (!en) { const r = wrap('none', {}); store.set(key, {status: 'none'}); return r; }
        let out;
        if (lang === 'en') out = wrap('ok', {summary: en.summary, via: en.via});
        else {
          const t = await langTitle(en.summary.title, lang);
          if (!t) out = wrap('lang-missing', {english: en.summary, via: en.via});
          else { let s = null; try { s = await summary(lang, t); } catch (e) { if (e.status !== 404) throw e; } out = s && okSummary(s) ? wrap('ok', {summary: s, english: en.summary, via: en.via}) : wrap('lang-missing', {english: en.summary, via: en.via}); }
        }
        store.set(key, {status: out.status, summary: out.summary, english: out.english, via: out.via});
        return out;
      } catch (e) {
        if (cached) return wrap(cached.status, Object.assign({}, cached, {fromCache: true}));
        return wrap('error', {error: e.message || String(e)});
      }
    }
    return {load, find, summary, langTitle, cleanName, LANGS, key: (place, lang) => 'w|' + (lang || 'en') + '|' + place.name + '|' + place.lat + '|' + place.lon};
  }
  G.RIM_WIKI = {create, LANGS, cleanName};
})(typeof window !== 'undefined' ? window : globalThis);
