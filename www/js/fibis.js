/* FIBIwiki lookup for names selected on pre-independence map sheets (2.0.0-beta.2 v21).
   Uses FIBIwiki's normal search and article pages (its api.php returns 410 Gone).
   Requests are made only when the user selects a name on a sheet dated before 1947.
   FIBIwiki text is CC BY-NC-SA 3.0: every summary credits FIBIwiki and links to the original article. */
(function (G) {
  'use strict';

  const BASE = 'https://wiki.fibis.org';
  const LICENSE = 'CC BY-NC-SA 3.0';
  const LICENSE_URL = 'https://creativecommons.org/licenses/by-nc-sa/3.0/';
  const MAX_RESULTS = 12;
  const CACHE_KEY = 'rim.fibis.cache.v1';
  const CACHE_MAX = 60;

  /** Sheets dated before 1947 only. 1947 itself is hidden (it straddles 15 August 1947); undated sheets are hidden. */
  function isPreIndependenceSheet(sheet) {
    if (!sheet) return false;
    const y = sheet.y;
    if (typeof y === 'string' && /\d{4}\s*[-–—/]\s*\d{2,4}/.test(y)) return false; // a range
    const n = typeof y === 'number' ? y : (typeof y === 'string' && /^\d{4}$/.test(y.trim()) ? +y : NaN);
    return Number.isFinite(n) && n > 1500 && n < 1947;
  }

  function searchUrl(name) {
    return BASE + '/w/Special:Search?search=' + encodeURIComponent(String(name || '').trim().replace(/\s+/g, ' '));
  }
  function articleUrl(title) {
    return BASE + '/w/' + encodeURIComponent(String(title || '').trim().replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':');
  }

  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
  function decodeEntities(s) {
    return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        try { return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m; } catch (_) { return m; }
      }
      return Object.prototype.hasOwnProperty.call(ENT, e.toLowerCase()) ? ENT[e.toLowerCase()] : m;
    });
  }
  const stripTags = h => decodeEntities(String(h || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

  function canonicalOf(html) {
    const m = /<link rel="canonical" href="([^"]+)"/.exec(html);
    return m ? decodeEntities(m[1]) : '';
  }
  function titleOf(html) {
    const m = /<title>([\s\S]*?)<\/title>/.exec(html);
    return m ? decodeEntities(m[1]).replace(/\s+-\s+FIBI[wW]iki\s*$/, '').trim() : '';
  }

  /** Search-result pages: unique article titles in result order (title matches first). */
  function parseSearchResults(html) {
    const out = [], seen = new Set();
    const re = /<div class="mw-search-result-heading">\s*<a\s+href="([^"]+)"([^>]*)>/g;
    let m;
    while ((m = re.exec(html)) && out.length < MAX_RESULTS) {
      const href = decodeEntities(m[1]);
      const tm = /\stitle="([^"]*)"/.exec(m[2]);
      let title = tm ? decodeEntities(tm[1]) : '';
      if (!title && /^\/w\//.test(href)) { try { title = decodeURIComponent(href.slice(3)).replace(/_/g, ' '); } catch (_) { title = href.slice(3); } }
      if (!title || !/^\/w\//.test(href) || /^\/w\/Special:/i.test(href)) continue;
      const key = title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ title, url: BASE + href });
    }
    return out;
  }

  function contentOf(html) {
    const i = html.indexOf('mw-parser-output');
    if (i < 0) return '';
    let body = html.slice(html.indexOf('>', i) + 1);
    const end = body.search(/<div class="printfooter"|<div id="catlinks"|<!--\s*NewPP/);
    if (end >= 0) body = body.slice(0, end);
    return body;
  }

  /** Remove elements (with their content) that are not prose. */
  function dropElements(html, tags) {
    let s = html;
    for (const t of tags) {
      const re = new RegExp('<' + t + '\\b[^>]*>[\\s\\S]*?<\\/' + t + '\\s*>', 'gi');
      let prev;
      do { prev = s; s = s.replace(re, ' '); } while (s !== prev);
      s = s.replace(new RegExp('<' + t + '\\b[^>]*\\/?>', 'gi'), ' ');
    }
    return s;
  }

  /** Short plain-text summary from the article itself (not from search snippets, which contain wiki markup). */
  function extractSummary(html, maxLen) {
    maxLen = maxLen || 420;
    let body = contentOf(html);
    body = body.replace(/<!--[\s\S]*?-->/g, ' ');
    body = dropElements(body, ['table', 'figure', 'style', 'script', 'noscript', 'sup', 'map']);
    body = body.replace(/<div class="mw-references-wrap[\s\S]*$/, ' ');
    const paras = [];
    const re = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
    let m;
    while ((m = re.exec(body))) {
      const t = stripTags(m[1]);
      if (t.length >= 3) paras.push(t);
    }
    if (!paras.length) {
      const t = stripTags(body.replace(/<h[1-6][\s\S]*?<\/h[1-6]>/gi, ' '));
      if (t) paras.push(t);
    }
    let text = '';
    for (const p of paras) {
      text = text ? text + ' ' + p : p;
      if (text.length >= 160) break;
    }
    if (text.length > maxLen) {
      let cut = text.slice(0, maxLen);
      const sp = cut.lastIndexOf(' ');
      if (sp > maxLen * 0.6) cut = cut.slice(0, sp);
      text = cut.replace(/[\s,;:]+$/, '') + '…';
    }
    return text;
  }

  const SAFE_TAGS = new Set(['p', 'br', 'b', 'i', 'em', 'strong', 'u', 's', 'small', 'big', 'sub', 'sup', 'a', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'blockquote', 'div', 'span', 'hr',
    'figure', 'figcaption', 'img', 'pre', 'code', 'center', 'abbr', 'cite', 'q']);
  const DROP_WITH_CONTENT = ['script', 'style', 'noscript', 'iframe', 'object', 'embed', 'form', 'svg', 'math', 'video', 'audio', 'template', 'select', 'textarea', 'button'];

  function absUrl(u) {
    u = decodeEntities(u || '').trim();
    if (/^https?:\/\//i.test(u)) return u.replace(/^http:/i, 'https:');
    if (/^\/\//.test(u)) return 'https:' + u;
    if (/^\//.test(u)) return BASE + u;
    return '';
  }

  /** Allowlist sanitizer for the in-app article reader. Keeps structure, links and FIBIwiki images; drops scripts and handlers. */
  function sanitizeArticle(html) {
    let s = contentOf(html).replace(/<!--[\s\S]*?-->/g, ' ');
    s = dropElements(s, DROP_WITH_CONTENT);
    s = s.replace(/<input\b[^>]*>/gi, ' ');
    return s.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (m, close, tag, attrs) => {
      tag = tag.toLowerCase();
      if (!SAFE_TAGS.has(tag)) return '';
      if (close) return '</' + tag + '>';
      const at = n => { const r = new RegExp('\\s' + n + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(' ' + attrs); return r ? (r[2] != null ? r[2] : r[3] != null ? r[3] : r[4]) : null; };
      const escA = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      let keep = '';
      if (tag === 'a') {
        const href = absUrl(at('href'));
        if (href) keep += ' href="' + escA(href) + '"';
        const t = at('title'); if (t) keep += ' title="' + escA(decodeEntities(t)) + '"';
      }
      if (tag === 'img') {
        const src = absUrl(at('src'));
        if (!src || !/^https:\/\/wiki\.fibis\.org\//.test(src)) return '';
        keep += ' src="' + escA(src) + '" loading="lazy"';
        const alt = at('alt'); if (alt) keep += ' alt="' + escA(decodeEntities(alt)) + '"';
      }
      if (tag === 'td' || tag === 'th') {
        for (const n of ['colspan', 'rowspan']) { const v = at(n); if (v && /^\d{1,2}$/.test(v)) keep += ' ' + n + '="' + v + '"'; }
      }
      if (/^(p|div|span|table|td|th|tr|caption|figure|figcaption|center|h[1-6]|ul|ol|li)$/.test(tag)) {
        const st = at('style');
        if (st && !/url\s*\(|expression|javascript/i.test(st)) keep += ' style="' + escA(decodeEntities(st).replace(/float\s*:\s*(left|right)/gi, 'float:none')) + '"';
      }
      const selfClose = /\/$/.test(attrs.trim()) || tag === 'br' || tag === 'hr' || tag === 'img';
      return '<' + tag + keep + (selfClose ? '>' : '>');
    });
  }

  /* ---------------- fetching ---------------- */
  function nativeLookup() {
    const D = G.RIM_DESKTOP;
    if (D && typeof D.lookup === 'function') return (src, q) => Promise.resolve(D.lookup(src, q)).then(r => (r && typeof r === 'object') ? r.body : r);
    const cap = G.Capacitor && G.Capacitor.Plugins;
    if (cap && cap.Lookup && typeof cap.Lookup.fetch === 'function') {
      return (src, q) => cap.Lookup.fetch({ source: src, query: q }).then(r => {
        if (r && r.ok === false) throw new Error(r.error || 'lookup failed');
        return r && typeof r === 'object' ? r.body : r;
      });
    }
    return null;
  }

  /** Returns HTML. Native apps fetch through their allowlisted lookup bridge; the web build tries a direct fetch. */
  async function fetchHtml(kind, q) {
    const nat = nativeLookup();
    if (nat) return String(await nat(kind === 'page' ? 'fibis_page' : 'fibis_search', q) || '');
    if (typeof fetch !== 'function') throw new Error('offline');
    const url = kind === 'page' ? articleUrl(q) : searchUrl(q);
    const r = await fetch(url, { credentials: 'omit', redirect: 'follow' });
    if (!r.ok) throw new Error('FIBIwiki HTTP ' + r.status);
    return await r.text();
  }

  /* ---------------- cache ---------------- */
  const mem = new Map();
  const normKey = n => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();
  function loadStore() {
    try { const o = JSON.parse(G.localStorage.getItem(CACHE_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; }
  }
  function cacheGet(key) {
    if (mem.has(key)) return mem.get(key);
    const o = loadStore();
    if (o[key] && o[key].v) { mem.set(key, o[key].v); return o[key].v; }
    return null;
  }
  function cachePut(key, v) {
    mem.set(key, v);
    try {
      const o = loadStore();
      o[key] = { v, t: Date.now() };
      const keys = Object.keys(o).sort((a, b) => (o[a].t || 0) - (o[b].t || 0));
      while (keys.length > CACHE_MAX) delete o[keys.shift()];
      G.localStorage.setItem(CACHE_KEY, JSON.stringify(o));
    } catch (_) { /* storage full or unavailable: memory cache still works */ }
  }

  function articleFromHtml(html, fallbackTitle) {
    const canon = canonicalOf(html);
    let title = titleOf(html) || fallbackTitle || '';
    let url = canon && /^https:\/\/wiki\.fibis\.org\/w\//.test(canon) ? canon : articleUrl(title);
    return { title, url, summary: extractSummary(html), html: sanitizeArticle(html) };
  }

  /**
   * Look up a name exactly as recognized from the map. Resolves to
   * { query, results: [{title,url}], articles: {title: {title,url,summary,html}}, cached } or throws on network errors.
   */
  async function lookup(name) {
    const q = String(name || '').trim().replace(/\s+/g, ' ');
    if (!q) return { query: '', results: [], articles: {} };
    const key = 'q:' + normKey(q);
    const hit = cacheGet(key);
    if (hit) return Object.assign({}, hit, { cached: true });
    const html = await fetchHtml('search', q);
    let res;
    if (/class="searchresults"/.test(html) || /Special:Search/.test(canonicalOf(html))) {
      res = { query: q, results: parseSearchResults(html), articles: {} };
    } else {
      // Exact title match: FIBIwiki redirected straight to the article.
      const a = articleFromHtml(html, q);
      res = { query: q, results: [{ title: a.title, url: a.url }], articles: { [a.title]: a } };
    }
    cachePut(key, res);
    return Object.assign({}, res, { cached: false });
  }

  /** Fetch (or reuse) one article of a result list. */
  async function article(title) {
    const key = 'a:' + normKey(title);
    const hit = cacheGet(key);
    if (hit) return hit;
    // Maybe already stored inside a direct-redirect search result.
    for (const v of mem.values()) if (v && v.articles && v.articles[title]) return v.articles[title];
    const html = await fetchHtml('page', title);
    const a = articleFromHtml(html, title);
    cachePut(key, a);
    return a;
  }

  const api = { BASE, LICENSE, LICENSE_URL, isPreIndependenceSheet, searchUrl, articleUrl, parseSearchResults, extractSummary, sanitizeArticle, decodeEntities, lookup, article, _mem: mem };
  G.RIM_FIBIS = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
