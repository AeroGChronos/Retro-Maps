/* Retro India Maps — Smart Search groundwork (2.0.0-beta, MIT)
   Keyless lookups (Wikipedia, Wikidata, OSM Nominatim, DuckDuckGo Instant Answer fallback),
   strictly-local (loopback-only) LLM client (Ollama / LM Studio), rule-based no-LLM mode,
   deterministic sheet resolver & link builder, saved chat history with context-length meter.
   No Google or ArcGIS API keys. Never renders untrusted HTML. */
(function (G) {
  'use strict';

  const CHAT_KEY = 'rim.smart.chat.v1';
  const CFG_KEY = 'rim.smart.cfg.v1';
  const OV_RANK = { 'soi-1': 0, 'soi-h': 1, ams: 2, 'soi-q': 3, 'soi-m': 4 };
  const CATALOG_BOUNDS = { minLat: 4, maxLat: 40, minLon: 58, maxLon: 102 };

  const HARDWARE_DISCLAIMER = Object.freeze({
    title: 'Smart Search & Text Reading — Hardware Notice (Experimental)',
    summary: 'Smart search uses an internet connection for keyless public lookups (Wikipedia, Wikidata, OpenStreetMap Nominatim, DuckDuckGo Instant Answer) while any LLM and OCR run strictly on your own device.',
    minimumAndroid: 'Snapdragon 7 Gen 1/2/3/4 or Dimensity 7400/8300 with 8 GB+ RAM and 2–3 GB free storage.',
    minimumDesktop: 'Equivalent mid-range 64-bit x64 or ARM64 CPU, 8 GB+ RAM, and 1.5–3 GB free disk per model.',
    recommended: 'Flagship mobile chips (Snapdragon 8 / Dimensity 9000+ with 12 GB RAM) or desktop dedicated GPUs with AI capabilities.',
    tiers: Object.freeze([
      { id: '1.5b', label: 'Mid-range Default (1.5B–1.7B Q4_K_M, ~1.1 GB)', licence: 'Apache-2.0', note: 'Fast on CPU, low heat; ideal for Snapdragon 7 Gen 1/2, Dimensity 7400, 8 GB RAM.' },
      { id: '3b', label: 'Flagship / Desktop (3B Q4_K_M, ~2.0 GB)', licence: 'Apache-2.0', note: 'Better at colonial spellings & noisy OCR; warmer/slower on base mid-range phones.' },
    ]),
    caveats: 'Uses battery and can warm your device. Answers can be wrong and OCR can misread old lettering; sheet links and coordinates are always verified against the app catalogue.',
  });

  // Strip control chars (except tab/newline), collapse excessive spaces, cap length.
  function sanitizeText(s, maxLen = 600) {
    if (s == null) return '';
    let out = String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
    out = out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (out.length > maxLen) out = out.slice(0, maxLen - 1).trimEnd() + '…';
    return out;
  }

  // Strip URLs or markdown links from LLM free-text output; only app code builds links.
  function stripModelLinks(s) {
    return sanitizeText(
      String(s || '')
        .replace(/\[([^\]]+)\]\((?:https?:\/\/|#\/)[^)]+\)/gi, '$1')
        .replace(/https?:\/\/\S+/gi, '[link removed]'),
      1200
    );
  }

  // Strictly local (loopback-only) HTTP endpoint check for Mode B (Ollama / LM Studio).
  function isLoopbackUrl(u) {
    if (typeof u !== 'string' || !u.trim()) return false;
    try {
      const p = new URL(u.trim());
      if (p.protocol !== 'http:' || p.username || p.password) return false;
      const h = p.hostname.toLowerCase();
      return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
    } catch (_) {
      return false;
    }
  }

  // Colonial / Indian place-name spelling expansion + phonetic key (Section 7.2)
  function normalizeName(s) {
    return sanitizeText(s, 120)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function phoneticKey(s) {
    let n = normalizeName(s).replace(/\s+/g, '');
    if (!n) return '';
    n = n
      .replace(/pore$/g, 'pur')
      .replace(/poor$/g, 'pur')
      .replace(/bazaar/g, 'bazar')
      .replace(/cawn/g, 'kan')
      .replace(/oo/g, 'u')
      .replace(/ee/g, 'i')
      .replace(/ph/g, 'f')
      .replace(/sh/g, 's')
      .replace(/v/g, 'b')
      .replace(/([a-z])\1+/g, '$1');
    return n.slice(0, 32);
  }

  function expandVariants(q) {
    const raw = sanitizeText(q, 140);
    const out = new Set();
    if (!raw) return [];
    out.add(raw);
    const norm = normalizeName(raw);
    if (norm) out.add(norm);
    const rules = [
      [/pore\b/gi, 'pur'], [/poor\b/gi, 'pur'], [/pur\b/gi, 'pore'],
      [/\bbazaar\b/gi, 'bazar'], [/\bbazar\b/gi, 'bazaar'],
      [/\bteesta\b/gi, 'tista'], [/\btista\b/gi, 'teesta'],
      [/\bgeilekhola\b/gi, 'gielle khola'], [/\bgielle\s+khola\b/gi, 'geilekhola'],
      [/oo/gi, 'u'], [/ee/gi, 'i'],
    ];
    for (const [re, rep] of rules) {
      if (re.test(raw)) out.add(raw.replace(re, rep).trim());
    }
    if (norm.includes(' ')) out.add(norm.replace(/\s+/g, ''));
    return Array.from(out).slice(0, 8);
  }

  // ---- Pure keyless source parsers (unit-tested on recorded fixtures) ----
  function parseWikipediaSearch(json) {
    const list = json && json.query && Array.isArray(json.query.search) ? json.query.search : [];
    return list.slice(0, 6).map(item => ({
      source: 'wikipedia',
      title: sanitizeText(item.title, 140),
      snippet: sanitizeText(String(item.snippet || '').replace(/<[^>]+>/g, ''), 260),
    })).filter(x => x.title);
  }

  function parseWikipediaCoords(json) {
    const pages = json && json.query && json.query.pages ? Object.values(json.query.pages) : [];
    const out = [];
    for (const pg of pages) {
      if (!pg || pg.missing != null) continue;
      const c = Array.isArray(pg.coordinates) && pg.coordinates[0];
      const lat = c ? Number(c.lat) : NaN;
      const lon = c ? Number(c.lon) : NaN;
      out.push({
        source: 'wikipedia',
        name: sanitizeText(pg.title, 140),
        lat: Number.isFinite(lat) ? lat : null,
        lon: Number.isFinite(lon) ? lon : null,
        snippet: sanitizeText(pg.extract || '', 300),
      });
    }
    return out;
  }

  function parseWikidataSearch(json) {
    const list = json && Array.isArray(json.search) ? json.search : [];
    return list.slice(0, 6).map(x => ({
      id: sanitizeText(x.id, 20),
      label: sanitizeText(x.label, 140),
      description: sanitizeText(x.description || '', 220),
    })).filter(x => /^Q\d+$/.test(x.id));
  }

  function parseWikidataEntities(json) {
    const ents = json && json.entities ? Object.values(json.entities) : [];
    const out = [];
    for (const e of ents) {
      if (!e || !e.id) continue;
      const label = sanitizeText(e.labels && e.labels.en && e.labels.en.value || e.id, 140);
      const desc = sanitizeText(e.descriptions && e.descriptions.en && e.descriptions.en.value || '', 240);
      const aliases = (e.aliases && e.aliases.en ? e.aliases.en : []).map(a => sanitizeText(a.value, 80)).filter(Boolean).slice(0, 6);
      const p625 = e.claims && e.claims.P625 && e.claims.P625[0] && e.claims.P625[0].mainsnak && e.claims.P625[0].mainsnak.datavalue && e.claims.P625[0].mainsnak.datavalue.value;
      const lat = p625 ? Number(p625.latitude) : NaN;
      const lon = p625 ? Number(p625.longitude) : NaN;
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        out.push({ source: 'wikidata', id: e.id, name: label, aliases, lat, lon, snippet: desc });
      }
    }
    return out;
  }

  function parseNominatim(json) {
    if (!Array.isArray(json)) return [];
    return json.slice(0, 6).map(item => {
      const lat = Number(item.lat), lon = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return {
        source: 'nominatim',
        name: sanitizeText(item.name || (item.display_name || '').split(',')[0], 140),
        lat,
        lon,
        snippet: sanitizeText(item.display_name || '', 240),
      };
    }).filter(Boolean);
  }

  function parseDuckDuckGo(json) {
    if (!json || typeof json !== 'object') return [];
    const out = [];
    if (json.AbstractText) {
      out.push({
        source: 'duckduckgo',
        name: sanitizeText(json.Heading || 'Instant Answer', 140),
        snippet: sanitizeText(json.AbstractText, 320),
        lat: null,
        lon: null,
      });
    }
    const topics = Array.isArray(json.RelatedTopics) ? json.RelatedTopics : [];
    for (const t of topics.slice(0, 4)) {
      if (t && t.Text) {
        out.push({
          source: 'duckduckgo',
          name: sanitizeText(String(t.Text).split(' - ')[0], 120),
          snippet: sanitizeText(t.Text, 260),
          lat: null,
          lon: null,
        });
      }
    }
    return out;
  }

  // ---- Deterministic Sheet Resolver & Link Builder (Section 5.1 steps 5-7) ----
  function inCatalogRegion(lat, lon) {
    return Number.isFinite(lat) && Number.isFinite(lon) &&
      lat >= CATALOG_BOUNDS.minLat && lat <= CATALOG_BOUNDS.maxLat &&
      lon >= CATALOG_BOUNDS.minLon && lon <= CATALOG_BOUNDS.maxLon;
  }

  function safeSourceUrl(s) {
    if (!s) return null;
    if (s.rec && /^\d+$/.test(String(s.rec))) return 'https://zenodo.org/records/' + s.rec;
    if (typeof s.u === 'string' && /^https:\/\/(zenodo\.org|maps\.lib\.utexas\.edu)\//i.test(s.u)) return s.u;
    return null;
  }

  function resolveCandidate(cand, D, GR, opts) {
    if (!cand || !D) return null;
    const grounded = cand.grounded === true || ['gazetteer', 'wikipedia', 'wikidata', 'nominatim', 'ocr'].includes(cand.source);
    const lat = Number(cand.lat), lon = Number(cand.lon);
    if (!grounded || !inCatalogRegion(lat, lon)) return null;

    const covering = D.sheetsAt(lat, lon) || [];
    const canOv = s => !!(GR && typeof GR.sheetBounds === 'function' && GR.sheetBounds(s));
    const grouped = new Map();
    for (const s of covering) {
      const k = s.src + '|' + s.no;
      if (!grouped.has(k)) grouped.set(k, { src: s.src, no: s.no, name: s.name, rank: OV_RANK[s.src] ?? 9, editions: [] });
      grouped.get(k).editions.push({
        id: s.id,
        year: s.y || null,
        overlayable: canOv(s),
        links: {
          sheet: '#/sheet/' + encodeURIComponent(s.id),
          view: '#/view/' + encodeURIComponent(s.id),
          overlay: canOv(s) ? ('#/overlay/' + encodeURIComponent(s.id) + '?lat=' + lat.toFixed(6) + '&lon=' + lon.toFixed(6)) : null,
          source: safeSourceUrl(s),
        },
      });
    }
    const sheets = Array.from(grouped.values()).sort((a, b) => a.rank - b.rank || a.no.localeCompare(b.no));
    for (const g of sheets) g.editions.sort((a, b) => (a.year || 0) - (b.year || 0));

    const best = sheets.flatMap(g => g.editions.map(e => ({ g, e }))).find(x => x.e.overlayable) || null;
    return {
      name: sanitizeText(cand.name || 'Place', 140),
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      source: cand.source,
      snippet: sanitizeText(cand.snippet || '', 260),
      ocrSheetId: cand.ocrSheetId || null,
      links: {
        at: '#/at/' + lat.toFixed(6) + ',' + lon.toFixed(6),
        bestOverlay: best ? best.e.links.overlay : null,
        bestLabel: best ? (best.g.no + (best.e.year ? ' (' + best.e.year + ')' : '')) : null,
      },
      totalSheets: covering.length,
      sheets: sheets.slice(0, (opts && opts.maxSheets) || 8),
    };
  }

  // ---- Chat History & Context-Length Meter (Section 4.3, Decision #9) ----
  function loadHistory(storage) {
    const ls = storage || (typeof G.localStorage !== 'undefined' ? G.localStorage : null);
    if (!ls) return [];
    try {
      const arr = JSON.parse(ls.getItem(CHAT_KEY) || '[]');
      return Array.isArray(arr) ? arr.slice(-60) : [];
    } catch (_) { return []; }
  }

  function saveHistory(messages, storage) {
    const ls = storage || (typeof G.localStorage !== 'undefined' ? G.localStorage : null);
    if (!ls) return;
    try { ls.setItem(CHAT_KEY, JSON.stringify((messages || []).slice(-60))); } catch (_) {}
  }

  function clearHistory(storage) {
    const ls = storage || (typeof G.localStorage !== 'undefined' ? G.localStorage : null);
    if (!ls) return;
    try { ls.removeItem(CHAT_KEY); } catch (_) {}
  }

  function estimateTokens(messages) {
    let total = 0;
    for (const m of (messages || [])) {
      const text = typeof m === 'string' ? m : String(m && m.text || '');
      total += Math.ceil(text.length / 4) + 12;
    }
    return total;
  }

  function contextUsage(messages, limit = 4096) {
    const cap = Math.max(512, Number(limit) || 4096);
    const list = Array.isArray(messages) ? messages : [];
    const total = estimateTokens(list);
    // Calculate how many oldest turns would be dropped to stay within cap
    let kept = 0, used = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const t = estimateTokens([list[i]]);
      if (used + t > cap && kept > 0) break;
      used += t;
      kept++;
    }
    const droppedCount = Math.max(0, list.length - kept);
    const ratio = Math.min(1, total / cap);
    const state = droppedCount > 0 || ratio >= 0.9 ? 'evicting' : ratio >= 0.7 ? 'warn' : 'ok';
    return { used: total, activeUsed: used, limit: cap, ratio, state, droppedCount };
  }

  function loadConfig(storage) {
    const ls = storage || (typeof G.localStorage !== 'undefined' ? G.localStorage : null);
    const def = { accepted: false, mode: 'rule', endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'qwen2.5:1.5b', contextLimit: 4096 };
    if (!ls) return def;
    try { return Object.assign(def, JSON.parse(ls.getItem(CFG_KEY) || '{}')); }
    catch (_) { return def; }
  }

  function saveConfig(cfg, storage) {
    const ls = storage || (typeof G.localStorage !== 'undefined' ? G.localStorage : null);
    if (!ls) return;
    try { ls.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (_) {}
  }

  // ---- Local Mode B (Ollama / LM Studio) strictly loopback client ----
  async function callLocalLlm({ endpoint, model, messages, maxTokens = 256, transport }) {
    if (!isLoopbackUrl(endpoint)) {
      throw new Error('Refused: Local LLM endpoint must be loopback only (http://127.0.0.1, http://localhost, or http://[::1]).');
    }
    const payload = JSON.stringify({
      model: sanitizeText(model || 'qwen2.5:1.5b', 80),
      messages: messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user', content: sanitizeText(m.text || m.content || '', 1200) })),
      max_tokens: maxTokens,
      temperature: 0.2,
    });
    let raw;
    if (typeof transport === 'function') {
      raw = await transport(endpoint, payload);
    } else if (G.RIM_DESKTOP && typeof G.RIM_DESKTOP.llmLocal === 'function') {
      raw = await G.RIM_DESKTOP.llmLocal(endpoint, payload);
    } else {
      throw new Error('Local LLM bridge unavailable in this environment (use desktop app or No-LLM rule mode).');
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const text = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].message && parsed.choices[0].message.content;
    return stripModelLinks(text || '');
  }

  // ---- End-to-end Smart Search Pipeline (Rule Mode + Optional Local LLM) ----
  async function runSearch(query, ctx) {
    const q = sanitizeText(query, 200);
    if (!q) return { answer: 'Type a place, defunct station, river or region to search.', cards: [], sourcesUsed: [], variants: [] };
    const D = ctx && ctx.D;
    const GR = ctx && ctx.GR;
    const lookupFn = ctx && ctx.lookup;
    const ocrSearchFn = ctx && ctx.ocrSearch;
    const variants = expandVariants(q);
    const rawCandidates = [];
    const sourcesUsed = [];

    // Step 1: Local gazetteer + local OCR index (offline, free)
    if (D) {
      for (const v of variants.slice(0, 4)) {
        const local = D.search(v);
        if (local.coords) {
          rawCandidates.push({ source: 'gazetteer', name: v, lat: local.coords[0], lon: local.coords[1], snippet: 'Direct coordinates', grounded: true });
        }
        for (const p of (local.stations || []).concat(local.places || []).slice(0, 4)) {
          rawCandidates.push({
            source: 'gazetteer',
            name: p.name,
            lat: p.lat,
            lon: p.lon,
            snippet: [p.kind, p.district, p.state, p.note].filter(Boolean).join(' · '),
            grounded: true,
          });
        }
      }
      if (rawCandidates.length) sourcesUsed.push('gazetteer');
    }

    if (typeof ocrSearchFn === 'function') {
      try {
        const hits = await ocrSearchFn(variants);
        for (const h of (hits || []).slice(0, 6)) {
          rawCandidates.push({
            source: 'ocr',
            name: h.text,
            lat: h.lat,
            lon: h.lon,
            ocrSheetId: h.sheet_id,
            snippet: 'Printed on sheet ' + h.sheet_id + ' (confidence ' + Math.round((h.confidence || 0) * 100) + '%)',
            grounded: true,
          });
        }
        if (hits && hits.length) sourcesUsed.push('ocr');
      } catch (_) {}
    }

    // Step 3: Keyless web lookups when needed or requested
    const notes = [];
    if (typeof lookupFn === 'function' && rawCandidates.length < 3) {
      const tryLookup = async (src, term) => {
        try { const txt = await lookupFn(src, term); return typeof txt === 'string' ? JSON.parse(txt) : txt; }
        catch (_) { return null; }
      };
      const [wpS, wdS, nom] = await Promise.all([
        tryLookup('wikipedia_search', q),
        tryLookup('wikidata_search', q),
        tryLookup('nominatim', q),
      ]);
      const nomCands = parseNominatim(nom);
      if (nomCands.length) { sourcesUsed.push('nominatim'); rawCandidates.push(...nomCands); }

      const wpTitles = parseWikipediaSearch(wpS).slice(0, 3).map(x => x.title);
      if (wpTitles.length) {
        const wpC = await tryLookup('wikipedia_coords', wpTitles.join('|'));
        const wpCands = parseWikipediaCoords(wpC);
        if (wpCands.length) { sourcesUsed.push('wikipedia'); rawCandidates.push(...wpCands); }
      }

      const wdIds = parseWikidataSearch(wdS).slice(0, 3).map(x => x.id);
      if (wdIds.length) {
        const wdE = await tryLookup('wikidata_entities', wdIds.join('|'));
        const wdCands = parseWikidataEntities(wdE);
        if (wdCands.length) { sourcesUsed.push('wikidata'); rawCandidates.push(...wdCands); }
      }

      // DuckDuckGo Instant Answer API as extra fallback when primary sources return no coords
      if (!rawCandidates.some(c => Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon)))) {
        const ddg = await tryLookup('duckduckgo', q);
        const ddgHits = parseDuckDuckGo(ddg);
        if (ddgHits.length) {
          sourcesUsed.push('duckduckgo');
          notes.push(ddgHits[0].snippet);
        }
      }
    }

    // Deduplicate candidates by rounded coordinate + name
    const seen = new Set();
    const cards = [];
    for (const c of rawCandidates) {
      const card = resolveCandidate(c, D, GR);
      if (!card) continue;
      const key = card.name.toLowerCase() + '@' + card.lat.toFixed(2) + ',' + card.lon.toFixed(2);
      if (seen.has(key)) continue;
      seen.add(key);
      cards.push(card);
      if (cards.length >= 6) break;
    }

    let answer;
    if (cards.length) {
      const top = cards[0];
      answer = `Found ${cards.length} matching place${cards.length === 1 ? '' : 's'} for “${q}”. Top match: ${top.name} (${top.lat.toFixed(4)}, ${top.lon.toFixed(4)}) via ${top.source}, covered by ${top.totalSheets} catalogued sheet${top.totalSheets === 1 ? '' : 's'}.`;
    } else if (notes.length) {
      answer = `No exact coordinates resolved inside the map catalogue for “${q}”. Background note: ${notes[0]}`;
    } else {
      answer = `No verified place coordinates found for “${q}”. Try an alternate colonial spelling, a nearby town, or scan sheets in that area once OCR is enabled.`;
    }

    // Optional Mode B local LLM summary (loopback-only; never supplies links or coordinates)
    if (ctx && ctx.mode === 'local-llm' && ctx.endpoint) {
      try {
        const ctxLines = cards.map(c => `- ${c.name} (${c.lat}, ${c.lon}, source: ${c.source}, sheets: ${c.totalSheets}): ${c.snippet}`).join('\n');
        const llmAns = await callLocalLlm({
          endpoint: ctx.endpoint,
          model: ctx.model,
          transport: ctx.llmTransport,
          messages: [
            { role: 'system', text: 'You help users locate historical places in India on Survey of India and AMS maps. Summarize only the verified facts below in 2-3 plain sentences. Do not invent coordinates, URLs, or sheet numbers.' },
            { role: 'user', text: `Question: ${q}\nVerified candidates:\n${ctxLines || '(none)'}` },
          ],
        });
        if (llmAns) answer = llmAns;
      } catch (e) {
        answer += ` (Local LLM note: ${sanitizeText(e && e.message || e, 160)})`;
      }
    }

    return { answer: stripModelLinks(answer), cards, sourcesUsed: Array.from(new Set(sourcesUsed)), variants };
  }

  G.RIM_SMART = Object.freeze({
    HARDWARE_DISCLAIMER,
    sanitizeText,
    stripModelLinks,
    isLoopbackUrl,
    normalizeName,
    phoneticKey,
    expandVariants,
    parseWikipediaSearch,
    parseWikipediaCoords,
    parseWikidataSearch,
    parseWikidataEntities,
    parseNominatim,
    parseDuckDuckGo,
    resolveCandidate,
    loadHistory,
    saveHistory,
    clearHistory,
    estimateTokens,
    contextUsage,
    loadConfig,
    saveConfig,
    callLocalLlm,
    runSearch,
  });
})(typeof window !== 'undefined' ? window : globalThis);
