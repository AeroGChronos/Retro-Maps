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
      { id: '3b', label: 'Flagship / Desktop (Qwen3-4B Q4_K_M, ~2.5 GB)', licence: 'Apache-2.0', note: 'Stronger on Indian place names, colonial spellings & noisy OCR; warmer/slower on base mid-range phones.' },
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
    try {
      const raw = JSON.parse(ls.getItem(CFG_KEY) || '{}');
      if (raw && typeof raw === 'object') {
        if (typeof raw.accepted === 'boolean') def.accepted = raw.accepted;
        if (typeof raw.mode === 'string') def.mode = raw.mode;
        if (typeof raw.endpoint === 'string') def.endpoint = raw.endpoint;
        if (typeof raw.model === 'string') def.model = raw.model;
        if (typeof raw.contextLimit === 'number') def.contextLimit = raw.contextLimit;
        if (typeof raw.tier === 'string') def.tier = raw.tier;
      }
      return def;
    }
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


  const AREA_SCAN_WARN_THRESHOLD = 20;

  const MODEL_MANIFEST = Object.freeze([
    Object.freeze({
      id: 'llm-1.5b',
      kind: 'llm',
      tier: '1.5b',
      label: 'Qwen2.5-1.5B-Instruct (Q4_K_M, Mid-range Default)',
      licence: 'Apache-2.0',
      approxBytes: 1117000000,
      warning: 'Mid-range default (~1.1 GB). Fast on CPU, low heat; ideal for Snapdragon 7 Gen 1–4 / Dimensity 7400 / 8 GB RAM and laptops.',
    }),
    Object.freeze({
      id: 'llm-3b',
      kind: 'llm',
      tier: '3b',
      label: 'Qwen3-4B-Instruct-2507 (Q4_K_M, Flagship / Desktop)',
      licence: 'Apache-2.0',
      approxBytes: 2497281120,
      warning: 'Upper-mid / flagship & desktop option (~2.5 GB, Apache-2.0). Stronger on Indian place names, colonial spellings & noisy OCR; warmer and slower on base 8 GB mid-range phones.',
    }),
    Object.freeze({
      id: 'ocr-ppocrv5',
      kind: 'ocr',
      tier: null,
      label: 'PaddleOCR PP-OCRv5 Latin ONNX Pack',
      licence: 'Apache-2.0',
      approxBytes: 12693343,
      warning: 'Native ONNX Runtime pack (~12.7 MB: detector, English recogniser, dictionary) for crash-safe full-resolution tiled text reading on SoI & AMS sheets.',
    }),
  ]);

  // ---- Model download progress tracking (2.0.0-beta): shared by Android (Capacitor events) and Desktop (Tauri channel) ----
  // activeDownloads[id] = { id, kind: 'download'|'verify', bytes, total, phase, fileIndex, fileCount, fileName,
  //                         speedBps, etaSec, startedAt, lastBytes, lastAt, error }
  // It lives at module level, so leaving and returning to #/about keeps showing live progress, speed and Cancel.
  const activeDownloads = Object.create(null);
  const modelErrors = Object.create(null);     // id -> last readable error (shown inline until retry/dismiss)
  const modelNotices = Object.create(null);    // id -> last verify result text
  const progressSubscribers = new Set();
  let androidProgressBound = false;
  const clock = () => Date.now();

  function notifyProgressSubscribers(id) {
    for (const cb of Array.from(progressSubscribers)) { try { cb(id, activeDownloads[id] || null); } catch (_) { /* ignore UI errors */ } }
  }

  function beginActive(id, kind, phase) {
    const t = clock();
    activeDownloads[id] = {
      id, kind, bytes: 0, total: 0, phase, fileIndex: 1, fileCount: 1, fileName: '',
      speedBps: 0, etaSec: null, startedAt: t, lastBytes: 0, lastAt: t, error: null, cancelRequested: false,
    };
    notifyProgressSubscribers(id);
    return activeDownloads[id];
  }

  /** Merge one native progress event into the active-downloads map (multiplexed by ev.id). */
  function ingestModelProgress(ev) {
    if (!ev || !ev.id) return null;
    const id = String(ev.id);
    const phase = String(ev.phase || 'downloading');
    const t = clock();
    let a = activeDownloads[id];
    if (!a) {
      // Native download still running after a page reload, or verify started natively.
      a = beginActive(id, phase === 'verifying' ? 'verify' : 'download', phase);
    }
    const bytes = Math.max(0, Number(ev.bytes) || 0);
    const total = Math.max(0, Number(ev.total) || 0);
    if (phase === 'downloading') {
      const dt = (t - a.lastAt) / 1000;
      if (bytes < a.lastBytes) { a.speedBps = 0; a.lastBytes = bytes; a.lastAt = t; }   // restarted from byte 0
      else if (dt >= 0.15) {
        const inst = (bytes - a.lastBytes) / dt;
        a.speedBps = a.speedBps > 0 ? a.speedBps * 0.7 + inst * 0.3 : inst;
        a.lastBytes = bytes; a.lastAt = t;
      }
    } else if (a.phase !== phase) {
      a.lastBytes = bytes; a.lastAt = t;
    }
    a.bytes = bytes;
    if (total > 0) a.total = total;
    a.phase = phase;
    if (ev.fileIndex != null) a.fileIndex = Number(ev.fileIndex) || 1;
    if (ev.fileCount != null) a.fileCount = Number(ev.fileCount) || 1;
    if (ev.fileName != null) a.fileName = String(ev.fileName);
    a.etaSec = a.speedBps > 0 && a.total > a.bytes ? (a.total - a.bytes) / a.speedBps : null;
    if (phase === 'done' || phase === 'cancelled' || (phase === 'error' && a.kind === 'download') || phase === 'verified') {
      // Terminal phases are reflected by modelList(); drop the live entry.
      if (phase !== 'error') delete activeDownloads[id];
    }
    notifyProgressSubscribers(id);
    return activeDownloads[id] || null;
  }

  function endActive(id) {
    if (activeDownloads[id]) { delete activeDownloads[id]; notifyProgressSubscribers(id); }
  }

  /** Subscribe once to Android ModelManager "progress" events (idempotent). */
  function bindAndroidProgress(mm) {
    if (androidProgressBound || !mm || typeof mm.addListener !== 'function') return false;
    androidProgressBound = true;
    try {
      const h = mm.addListener('progress', ev => ingestModelProgress(ev));
      if (h && typeof h.catch === 'function') h.catch(() => { androidProgressBound = false; });
    } catch (_) { androidProgressBound = false; }
    return androidProgressBound;
  }

  function subscribeModelProgress(cb) {
    if (typeof cb !== 'function') return () => {};
    progressSubscribers.add(cb);
    return () => { progressSubscribers.delete(cb); };
  }

  function errText(e) {
    const m = e && e.message ? e.message : e;
    return String(m == null ? 'unknown error' : m);
  }

  /** Adds tracked download/verify/cancel wrappers to a platform API. */
  function withDownloadTracking(api, androidMM) {
    if (androidMM) bindAndroidProgress(androidMM);
    const rawDownload = api.modelDownload;
    const rawVerify = api.modelVerify;
    const rawCancel = api.modelCancel;
    const rawDelete = api.modelDelete;
    api.modelDownload = (id, sha, cb) => {
      id = String(id);
      if (androidMM) bindAndroidProgress(androidMM);
      if (activeDownloads[id]) return Promise.reject(new Error('Download already in progress'));
      delete modelErrors[id]; delete modelNotices[id];
      beginActive(id, 'download', 'connecting');
      const onP = p => { if (p) ingestModelProgress(Object.assign({}, p, { id: p.id || id })); if (typeof cb === 'function') { try { cb(p); } catch (_) {} } };
      let pr;
      try { pr = rawDownload(id, sha || '', onP); } catch (e) { pr = Promise.reject(e); }
      return Promise.resolve(pr).then(res => { endActive(id); notifyProgressSubscribers(id); return res; }, e => {
        endActive(id);
        const msg = errText(e);
        if (/cancel/i.test(msg)) delete modelErrors[id]; else modelErrors[id] = msg;
        notifyProgressSubscribers(id);
        throw e;
      });
    };
    api.modelVerify = id => {
      id = String(id);
      if (typeof rawVerify !== 'function') return Promise.reject(new Error('Verification is not available on this platform'));
      if (activeDownloads[id]) return Promise.reject(new Error('Pack is busy; wait for the current operation to finish'));
      delete modelNotices[id];
      beginActive(id, 'verify', 'verifying');
      const onP = p => { if (p) ingestModelProgress(Object.assign({}, p, { id: p.id || id, phase: p.phase || 'verifying' })); };
      let pr;
      try { pr = rawVerify(id, onP); } catch (e) { pr = Promise.reject(e); }
      return Promise.resolve(pr).then(res => {
        endActive(id);
        if (res && res.ok) { delete modelErrors[id]; modelNotices[id] = { ok: true, text: 'SHA-256 matches the pinned upstream hash.' }; }
        else modelNotices[id] = { ok: false, text: (res && res.error) || 'SHA-256 verification failed.' };
        notifyProgressSubscribers(id);
        return res;
      }, e => { endActive(id); modelNotices[id] = { ok: false, text: errText(e) }; notifyProgressSubscribers(id); throw e; });
    };
    api.modelCancel = id => {
      id = String(id);
      if (activeDownloads[id]) { activeDownloads[id].cancelRequested = true; activeDownloads[id].phase = 'cancelling'; notifyProgressSubscribers(id); }
      return Promise.resolve(rawCancel(id));
    };
    api.modelDelete = id => Promise.resolve(rawDelete(id)).then(r => { delete modelErrors[String(id)]; delete modelNotices[String(id)]; return r; });
    api.onModelProgress = subscribeModelProgress;
    api.activeDownloads = () => activeDownloads;
    api.modelErrors = () => modelErrors;
    api.modelNotices = () => modelNotices;
    api.clearModelError = id => { delete modelErrors[String(id)]; delete modelNotices[String(id)]; };
    return api;
  }

  // ---- Formatting helpers for the Model Manager UI ----
  function formatDlBytes(b) {
    b = Number(b) || 0;
    if (b >= 1e9) return (b / 1e9).toFixed(2) + ' GB';
    if (b >= 1e6) return (b / 1e6).toFixed(1) + ' MB';
    if (b >= 1e3) return (b / 1e3).toFixed(1) + ' KB';
    return Math.round(b) + ' B';
  }
  function formatEta(sec) {
    if (sec == null || !Number.isFinite(sec) || sec < 0) return '';
    sec = Math.round(sec);
    if (sec < 60) return '~' + sec + 's left';
    const m = Math.floor(sec / 60), s = sec % 60;
    if (m < 60) return '~' + m + 'm ' + String(s).padStart(2, '0') + 's left';
    const h = Math.floor(m / 60);
    return '~' + h + 'h ' + String(m % 60).padStart(2, '0') + 'm left';
  }
  function shortSha(s) {
    s = String(s || '');
    return s.length >= 12 ? s.slice(0, 8) + '…' : s;
  }
  function shortFileLabel(name) {
    name = String(name || '');
    if (/dict/.test(name)) return 'dict';
    if (/_det/.test(name)) return 'det';
    if (/_rec/.test(name)) return 'rec';
    return name;
  }
  /** One live status line for an active download/verify entry. */
  function formatProgressLine(a) {
    if (!a) return '';
    const pct = a.total > 0 ? Math.min(100, Math.floor((a.bytes / a.total) * 100)) : 0;
    switch (a.phase) {
      case 'connecting': return 'Connecting to download server…' + (a.bytes > 0 ? ' (resuming from ' + formatDlBytes(a.bytes) + ')' : '');
      case 'verifying': return a.kind === 'verify' ? 'Verifying SHA-256 checksum of installed file(s)…' : 'Download complete — verifying SHA-256 checksum…';
      case 'cancelling': return 'Cancelling… (downloaded bytes are kept for resume)';
      case 'cancelled': return 'Cancelled';
      case 'done': return 'Done';
      case 'error': return 'Failed';
      default: {
        const parts = [];
        if (a.fileCount > 1) parts.push('File ' + a.fileIndex + '/' + a.fileCount + (a.fileName ? ' (' + shortFileLabel(a.fileName) + ')' : ''));
        parts.push('Downloading ' + formatDlBytes(a.bytes) + (a.total > 0 ? ' / ' + formatDlBytes(a.total) + ' (' + pct + '%)' : ''));
        if (a.speedBps > 0) parts.push(formatDlBytes(a.speedBps) + '/s');
        const eta = formatEta(a.etaSec);
        if (eta) parts.push(eta);
        return parts.join(' • ');
      }
    }
  }
  function progressPercent(a) {
    if (!a || !(a.total > 0)) return 0;
    return Math.max(0, Math.min(100, (a.bytes / a.total) * 100));
  }
  function isIndeterminate(a) {
    return !a || a.phase === 'connecting' || a.phase === 'verifying' || !(a.total > 0);
  }

  // Unified native bridge for Desktop (Tauri RIM_DESKTOP) and Android ARM64 (Capacitor plugins).
  function nativeApi() {
    const D = G.RIM_DESKTOP;
    const cap = G.Capacitor && G.Capacitor.Plugins;
    if (D) {
      const desktopApi = {
        platform: 'desktop',
        modelList: () => D.modelList(),
        modelDownload: (id, sha, cb) => D.modelDownload(id, sha, cb),
        modelCancel: id => D.modelCancel(id),
        modelDelete: id => D.modelDelete(id),
        modelVerify: (id, cb) => typeof D.modelVerify === 'function' ? D.modelVerify(id, cb) : Promise.reject(new Error('modelVerify unavailable')),
        llmStatus: () => D.llmStatus(),
        llmStart: tier => D.llmStart(tier),
        llmStop: () => D.llmStop(),
        llmChat: body => D.llmChat(body),
        ocrStatus: () => D.ocrStatus(),
        ocrCancel: () => D.ocrCancel(),
        ocrScanSheet: (sheetId, dir, path, w, h) => D.ocrScanSheet(sheetId, dir, path, w, h),
        ocrScanArea: sheetIds => D.ocrScanArea(sheetIds),
        ocrSearch: (q, sheetId, limit) => D.ocrSearch(q, sheetId, limit),
        ocrExportBundle: (sheetIds, name) => D.ocrExportBundle(sheetIds, name),
        ocrImportBundle: (name, catIds) => D.ocrImportBundle(name, catIds),
      };
      return withDownloadTracking(desktopApi, null);
    }
    if (cap && (cap.ModelManager || cap.OcrWorker || cap.LlmWorker)) {
      const androidApi = {
        platform: 'android',
        modelList: () => cap.ModelManager ? cap.ModelManager.list() : Promise.resolve({ packs: [], totalBytes: 0 }),
        modelDownload: (id, sha) => cap.ModelManager ? cap.ModelManager.download({ id, expectedSha256: sha || '' }) : Promise.reject(new Error('ModelManager unavailable')),
        modelCancel: id => cap.ModelManager ? cap.ModelManager.cancel({ id }) : Promise.resolve(false),
        modelDelete: id => cap.ModelManager ? cap.ModelManager.delete({ id }) : Promise.resolve(false),
        modelVerify: id => cap.ModelManager && cap.ModelManager.verify ? cap.ModelManager.verify({ id }) : Promise.reject(new Error('Verification unavailable')),
        llmStatus: () => cap.LlmWorker ? cap.LlmWorker.getStatus() : Promise.resolve({ running: false, mode: 'no-llm' }),
        llmStart: tier => cap.LlmWorker ? cap.LlmWorker.loadModel({ tier }) : Promise.reject(new Error('LlmWorker unavailable')),
        llmStop: () => cap.LlmWorker ? cap.LlmWorker.unloadModel() : Promise.resolve(true),
        llmChat: body => cap.LlmWorker ? cap.LlmWorker.chat({ body }) : Promise.reject(new Error('LlmWorker unavailable')),
        ocrStatus: () => cap.OcrWorker ? cap.OcrWorker.getStatus() : Promise.resolve({ running: false }),
        ocrCancel: () => cap.OcrWorker ? cap.OcrWorker.cancel() : Promise.resolve(true),
        ocrScanSheet: (sheetId, dir, path, w, h) => cap.OcrWorker ? cap.OcrWorker.scanSheet({ sheetId, directory: dir, path, fullW: w, fullH: h }) : Promise.reject(new Error('OcrWorker unavailable')),
        ocrScanArea: sheetIds => cap.OcrWorker ? cap.OcrWorker.scanArea({ sheetIds }) : Promise.resolve({ sheetIds, count: sheetIds.length, warnOverLimit: sheetIds.length > AREA_SCAN_WARN_THRESHOLD, warnThreshold: AREA_SCAN_WARN_THRESHOLD, wifiOnlyDefault: true }),
        ocrSearch: (q, sheetId, limit) => cap.OcrWorker ? cap.OcrWorker.search({ query: q, sheetId: sheetId || '', limit: limit || 50 }).then(r => (r && r.hits) || []) : Promise.resolve([]),
        ocrExportBundle: (sheetIds, name) => cap.OcrWorker ? cap.OcrWorker.exportBundle({ sheetIds, filename: name }) : Promise.reject(new Error('OcrWorker unavailable')),
        ocrImportBundle: (name, catIds) => cap.OcrWorker ? cap.OcrWorker.importBundle({ filename: name, catalogIds: catIds }) : Promise.reject(new Error('OcrWorker unavailable')),
      };
      return withDownloadTracking(androidApi, cap.ModelManager || null);
    }
    return null;
  }

  // Deterministic OCR pixel-box -> WGS84 coordinate & verified overlay link pinpointing (Section 7.3).
  // Never trusts any model-invented or bundle-imported lat/lon; always recomputes via GR.Georef.
  // 2.0.0-beta.2: the sheet's saved calibration (rim.ov.<id>: neatline/marked corners, Auto-align bounds, pins), if any.
  function savedCalibration(sheetId) {
    try {
      const ST = G.RIM_STORE;
      const v = ST && typeof ST.get === 'function' ? ST.get('rim.ov.' + sheetId, null) : null;
      return v && typeof v === 'object' ? v : null;
    } catch (_) { return null; }
  }
  function goodQuad(c) {
    if (!Array.isArray(c) || c.length !== 4 || !c.every(p => Array.isArray(p) && p.length >= 2 && Number.isFinite(+p[0]) && Number.isFinite(+p[1]))) return false;
    const cr = c.map((a, i) => { const b = c[(i + 1) % 4], d = c[(i + 2) % 4]; return (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]); });
    return cr.every(v => v > 0) || cr.every(v => v < 0);
  }
  // opts.calibration: saved overlay state to use instead of reading the store (tests); opts.calibrated receives true/false.
  function pinpointOcrHit(hit, sheet, GR, fullW, fullH, opts) {
    if (!hit || !sheet || !GR || typeof GR.Georef !== 'function') return null;
    const box = hit.bbox_px || hit.bboxPx;
    if (!Array.isArray(box) || box.length !== 4) return null;
    const w = Number(fullW || sheet.w || 4000);
    const h = Number(fullH || sheet.h || 4000);
    const cx = (Number(box[0]) + Number(box[2])) / 2;
    const cy = (Number(box[1]) + Number(box[3])) / 2;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
    try {
      let bounds = (typeof GR.sheetBounds === 'function' && GR.sheetBounds(sheet)) || sheet.b;
      if (!Array.isArray(bounds) || bounds.length !== 4) return null;
      let corners = [[0, 0], [w, 0], [w, h], [0, h]], pins = [];
      // use the alignment the user (or Auto-align / the neatline finder) settled on for this sheet, as the overlay does
      const cal = opts && 'calibration' in opts ? opts.calibration : savedCalibration(sheet.id);
      let calibrated = false;
      if (cal && typeof cal === 'object') {
        if (Array.isArray(cal.ab) && cal.ab.length === 4 && cal.ab.every(v => Number.isFinite(+v)) && (!GR.saneBounds || GR.saneBounds(cal.ab.map(Number), bounds))) { bounds = cal.ab.map(Number); calibrated = true; }
        if (goodQuad(cal.c) && +cal.w > 0 && (cal.m || +cal.w === w || !(+cal.w > 0))) {
          const f = w / +cal.w;   // corners are stored in the pixels of the copy that was placed (width cal.w)
          corners = cal.c.map(p => [+p[0] * f, +p[1] * f]); calibrated = true;
        }
        if (Array.isArray(cal.pins)) {
          pins = cal.pins.filter(p => p && Array.isArray(p.p) && Array.isArray(p.ll)).map(p => ({px: [+p.p[0] * w, +p.p[1] * w], ll: [+p.ll[0], +p.ll[1]]}));
          if (pins.length) calibrated = true;
        }
      }
      if (opts) opts.calibrated = calibrated;
      const datum = typeof GR.sheetDatum === 'function' ? GR.sheetDatum(sheet) : undefined;
      const geo = GR.Georef(bounds, corners, pins, datum ? {datum} : undefined);
      const ll = geo.toLatLng(cx, cy);
      if (!Array.isArray(ll) || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return null;
      const lat = Number(ll[0].toFixed(5));
      const lon = Number(ll[1].toFixed(5));
      if (lat < CATALOG_BOUNDS.minLat || lat > CATALOG_BOUNDS.maxLat || lon < CATALOG_BOUNDS.minLon || lon > CATALOG_BOUNDS.maxLon) return null;
      return {
        text: sanitizeText(hit.text, 160),
        sheetId: sheet.id,
        sheetNo: sheet.no,
        sheetName: sheet.name,
        confidence: Number(hit.confidence) || 0,
        lat,
        lon,
        overlayHref: '#/overlay/' + encodeURIComponent(sheet.id) + '?lat=' + lat.toFixed(5) + '&lon=' + lon.toFixed(5),
        sheetHref: '#/sheet/' + encodeURIComponent(sheet.id),
      };
    } catch (_) {
      return null;
    }
  }


  // Proximity-aware place identity for the unified Places list (no rounding buckets, so 26.714 and 26.716 match).
  const PLACE_SUFFIX_RE = /^(?:railway )?(?:jn|jnc|junction|station|stn|halt)$/;
  function placeNamesMatch(a, b) {
    const fold = x => normalizeName(String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    const na = fold(a), nb = fold(b);
    if (!na || !nb) return null;
    if (na === nb) return 'same';
    const [sh, lo] = na.length <= nb.length ? [na, nb] : [nb, na];
    if (lo.startsWith(sh + ' ') && PLACE_SUFFIX_RE.test(lo.slice(sh.length + 1))) return 'suffix';
    return null;
  }
  function distanceKm(aLat, aLon, bLat, bLon) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (bLat - aLat) * rad, dLon = (bLon - aLon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  // Same name within ~5 km, or name + station/junction suffix within ~3 km => the same place.
  function samePlace(a, b) {
    const m = placeNamesMatch(a.name, b.name);
    if (!m) return false;
    const d = distanceKm(Number(a.lat), Number(a.lon), Number(b.lat), Number(b.lon));
    return m === 'same' ? d <= 5 : d <= 3;
  }

  // Search-Bar-First disambiguation suggestions (NO tile downloads and NO OCR scanning here!).
  // Combines instant local catalog/gazetteer + local OCR index + (when enabled) keyless web lookup.
  async function searchSuggestions(query, D, opts) {
    let q = '';
    try { q = sanitizeText(query, 160); } catch (_) { q = ''; }
    const o = opts || {};
    if (!q) return { query: '', suggestions: [], ocrHits: [], tilesSearched: false, sourcesUsed: [] };

    const suggestions = [];
    const sourcesUsed = ['local-gazetteer'];

    const addSuggestion = c => {
      if (!c) return;
      const lat = Number(c.lat), lon = Number(c.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      if (lat < CATALOG_BOUNDS.minLat || lat > CATALOG_BOUNDS.maxLat || lon < CATALOG_BOUNDS.minLon || lon > CATALOG_BOUNDS.maxLon) return;
      const name = sanitizeText(c.name, 120);
      if (!name) return;
      const desc = sanitizeText(c.snippet || c.description || '', 260);
      // Duplicate of an already-listed place: enrich that row instead of adding another.
      const dup = suggestions.find(x => samePlace(x, { name, lat, lon }));
      if (dup) {
        if (desc && (!dup.description || (dup.source === 'gazetteer' && desc.length > dup.description.length && c.source !== 'gazetteer'))) dup.description = desc;
        if (c.source && c.source !== dup.source && !dup.alsoFrom.includes(c.source)) dup.alsoFrom.push(c.source);
        return;
      }
      const sheets = D.sheetsAt(lat, lon).slice().sort((a, b) => (OV_RANK[a.src] ?? 9) - (OV_RANK[b.src] ?? 9));
      const primary = sheets[0] || null;
      suggestions.push({
        id: normalizeName(name) + '@' + lat.toFixed(4) + ',' + lon.toFixed(4),
        name,
        subtitle: sanitizeText(c.subtitle || c.state || (primary ? primary.no + ' · ' + primary.name : ''), 140),
        description: desc,
        lat,
        lon,
        source: c.source || 'gazetteer',
        alsoFrom: [],
        placeIndex: Number.isInteger(c.placeIndex) ? c.placeIndex : null,
        sheetCount: sheets.length,
        primarySheet: primary ? { id: primary.id, no: primary.no, name: primary.name, src: primary.src, y: primary.y } : null,
        needsConfirm: true,
      });
    };

    // 1. Instant local gazetteer & stations (D.search places carry name/kind/state)
    let local = { stations: [], places: [] };
    try { local = D.search(q) || local; } catch (_) {}
    if (!Array.isArray(local.stations)) local.stations = [];
    if (!Array.isArray(local.places)) local.places = [];
    for (const t of (Array.isArray(o.extraTerms) ? o.extraTerms : []).slice(0, 3)) {
      try {
        const lt = D.search(sanitizeText(t, 120)) || {};
        local.places = local.places.concat(lt.places || []);
        local.stations = local.stations.concat(lt.stations || []);
      } catch (_) {}
    }
    for (const p of [...local.places, ...local.stations].slice(0, 40)) {
      addSuggestion({
        name: p.name || p.n,
        subtitle: [p.kind === 'station' ? 'Railway station' : p.kind === 'historic' ? 'Historic site' : 'Place', p.state].filter(Boolean).join(' · '),
        description: p.note || p.d || '',
        lat: p.lat,
        lon: p.lon,
        source: 'gazetteer',
        placeIndex: p.i,
      });
    }

    // 2. Local OCR index hits (already-scanned sheets only — zero tile downloads!)
    let ocrHits = [];
    if (typeof o.ocrSearch === 'function') {
      try {
        const rawOcr = await o.ocrSearch(q);
        if (Array.isArray(rawOcr) && rawOcr.length) {
          sourcesUsed.push('local-ocr');
          ocrHits = rawOcr.slice(0, 10);
        }
      } catch (_) {}
    }

    // 3. Keyless web lookup for disambiguation when online (still zero tile downloads!).
    //    Nominatim + Wikipedia run in parallel; Wikidata + DuckDuckGo only when fewer than 3 grounded candidates.
    const webTerms = [q].concat(Array.isArray(o.extraTerms) ? o.extraTerms : [])
      .map(t => sanitizeText(t, 120)).filter(Boolean)
      .filter((t, i, a) => a.findIndex(x => x.toLowerCase() === t.toLowerCase()) === i).slice(0, 3);
    if (o.webEnabled && typeof o.lookup === 'function') {
      // Native lookups (Android/desktop) return the response body as a JSON string (or {ok, body}); parsers expect objects.
      const tryL = async (src, term) => {
        try {
          let t = await o.lookup(src, term);
          if (t && typeof t === 'object' && typeof t.body === 'string') { if (t.ok === false) return null; t = t.body; }
          return typeof t === 'string' ? JSON.parse(t) : t;
        } catch (_) { return null; }
      };
      const addNom = nom => { for (const c of parseNominatim(nom)) { sourcesUsed.push('nominatim'); addSuggestion({ name: c.name, subtitle: 'OpenStreetMap · ' + (c.snippet || ''), snippet: c.snippet, lat: c.lat, lon: c.lon, source: 'nominatim' }); } };
      const addWiki = coords => { for (const c of parseWikipediaCoords(coords)) { sourcesUsed.push('wikipedia'); addSuggestion({ name: c.name, subtitle: 'Wikipedia', snippet: c.snippet, lat: c.lat, lon: c.lon, source: 'wikipedia' }); } };
      for (const term of webTerms) {
        const [nom, wiki] = await Promise.all([tryL('nominatim', term), tryL('wikipedia_search', term)]);
        addNom(nom);
        const wTitles = parseWikipediaSearch(wiki);
        if (wTitles.length) addWiki(await tryL('wikipedia_coords', wTitles.slice(0, 4).map(t => t.title).join('|')));
        if (suggestions.length < 3) {
          const wdIds = parseWikidataSearch(await tryL('wikidata_search', term)).slice(0, 4).map(x => x.id);
          if (wdIds.length) {
            for (const c of parseWikidataEntities(await tryL('wikidata_entities', wdIds.join('|')))) {
              sourcesUsed.push('wikidata');
              addSuggestion({ name: c.name, subtitle: 'Wikidata' + (c.snippet ? ' · ' + c.snippet : ''), snippet: c.snippet, lat: c.lat, lon: c.lon, source: 'wikidata' });
            }
          }
        }
        if (suggestions.length < 3) {
          // DuckDuckGo Instant Answer has no coordinates: use its heading as another grounded lookup term.
          const ddg = parseDuckDuckGo(await tryL('duckduckgo', term));
          if (ddg.length) {
            sourcesUsed.push('duckduckgo');
            const heading = sanitizeText(ddg[0].name || '', 100);
            if (heading && heading.toLowerCase() !== term.toLowerCase() && heading !== 'Instant Answer') {
              const [n2, w2] = await Promise.all([tryL('nominatim', heading), tryL('wikipedia_coords', heading)]);
              addNom(n2);
              addWiki(w2);
            }
          }
        }
      }
    }

    return {
      query: q,
      suggestions: suggestions.slice(0, 30),
      ocrHits,
      tilesSearched: false,
      sourcesUsed: Array.from(new Set(sourcesUsed)),
    };
  }


  // ---- On-device LLM helpers for the Search-Bar-First workflow (strictly local: Android :llm process / desktop loopback sidecar) ----
  function extractJsonObject(text) {
    const s = String(text || '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try { const o = JSON.parse(s.slice(a, b + 1)); return o && typeof o === 'object' ? o : null; } catch (_) { return null; }
  }

  function llmTextFromReply(r) {
    if (r == null) return '';
    let v = r;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { return r; } }
    if (typeof v === 'string') return v;
    if (v && typeof v.text === 'string') return v.text;
    if (v && typeof v.reply === 'string' && v.reply) return v.reply;
    const c = v && v.choices && v.choices[0] && v.choices[0].message && v.choices[0].message.content;
    return typeof c === 'string' ? c : '';
  }

  /** Ask the on-device model (never a remote endpoint) for JSON. Returns text or throws. */
  async function askOnDeviceLlm(api, cfg, messages, maxTokens) {
    if (!api) throw new Error('No on-device LLM bridge');
    const body = JSON.stringify({
      messages: messages.map(m => ({ role: m.role, content: sanitizeText(m.content, 1500) })),
      max_tokens: maxTokens, temperature: 0.1, tier: (cfg && cfg.tier) || "1.5b",
    });
    if (api.platform === 'android') {
      const r = await api.llmChat(body);
      if (r && r.ok === false) throw new Error(r.error || 'Local LLM failed');
      return llmTextFromReply(r);
    }
    // Desktop: built-in sidecar on 127.0.0.1 (loopback only), else the configured loopback Ollama / LM Studio.
    let st = null;
    try { st = await api.llmStatus(); } catch (_) {}
    if (st && !st.running && st.sidecar_installed && (st.installed_tiers || []).length && typeof api.llmStart === 'function') {
      try { st = await api.llmStart(cfg.tier || (st.installed_tiers || [])[0] || '1.5b'); } catch (_) {}
    }
    if (st && st.running && typeof api.llmChat === 'function') return llmTextFromReply(await api.llmChat(body));
    if (isLoopbackUrl(cfg.endpoint)) {
      return callLocalLlm({ endpoint: cfg.endpoint, model: cfg.model, maxTokens, messages: messages.map(m => ({ role: m.role, text: m.content })) });
    }
    throw new Error('Local LLM is not available');
  }

  /** Which on-device model (if any) can be used right now: {available, tier, downloaded, reason}. */
  async function llmAvailability(api, cfg) {
    const out = { available: false, downloaded: false, tier: (cfg && cfg.tier) || '1.5b', runtime: true, reason: '' };
    if (!api) { out.reason = 'Local LLM runs in the Android and desktop apps.'; return out; }
    try {
      const ml = await api.modelList();
      const packs = (ml && (ml.packs || ml.models)) || (Array.isArray(ml) ? ml : []);
      const llm = packs.filter(p => /^llm-/.test(String(p.id || '')) && (p.installed || p.verified || p.state === 'installed'));
      out.downloaded = llm.length > 0;
      if (llm.length && !llm.some(p => p.id === 'llm-' + out.tier)) out.tier = String(llm[0].id).replace(/^llm-/, '');
    } catch (_) {}
    if (api.platform === 'android') {
      try {
        const st = await api.llmStatus();
        if (st && st.runtimeAvailable === false) { out.runtime = false; out.reason = 'Native LLM runtime unavailable.'; }
        if (st && st.activeTier) { out.tier = st.activeTier; out.downloaded = true; }
      } catch (_) {}
      out.available = out.downloaded && out.runtime;
    } else {
      try {
        const st = await api.llmStatus();
        out.downloaded = out.downloaded || !!((st && st.installed_tiers) || []).length;
        out.available = out.downloaded || !!(cfg && cfg.endpoint && isLoopbackUrl(cfg.endpoint) && cfg.mode === 'local-llm');
      } catch (_) { out.available = out.downloaded; }
    }
    if (!out.available && !out.reason) out.reason = 'No local LLM model downloaded yet.';
    return out;
  }

  /** Parse the LLM's JSON place extraction into clean search terms (names only; never coordinates or URLs). */
  function parseLlmPlaceTerms(text, original) {
    const o = extractJsonObject(stripModelLinks(text));
    if (!o) return [];
    const list = [];
    for (const k of ['places', 'names', 'variants', 'historical', 'alternates']) {
      const v = o[k];
      if (Array.isArray(v)) list.push(...v);
      else if (typeof v === 'string') list.push(v);
    }
    if (typeof o.place === 'string') list.unshift(o.place);
    const orig = normalizeName(original);
    const out = [];
    for (const x of list) {
      if (typeof x !== 'string') continue;
      const t = sanitizeText(x.replace(/https?:\/\/\S+/gi, ''), 80).replace(/[<>{}[\]"]/g, '').trim();
      if (t.length < 2 || /\d/.test(t) || /link removed/i.test(t)) continue;
      if (normalizeName(t) === orig) continue;
      if (out.some(y => y.toLowerCase() === t.toLowerCase())) continue;
      out.push(t);
      if (out.length >= 4) break;
    }
    return out;
  }

  const LLM_EXTRACT_SYSTEM = 'You extract place names from a map search query about India, Bangladesh, Pakistan, Nepal, Bhutan, Myanmar or Sri Lanka. '
    + 'Reply with JSON only, no prose: {"places":["..."]}. List the core modern place name first, then up to 3 historical, colonial or alternate spellings. '
    + 'Only place, station, river or region names. Never include coordinates, URLs or explanations.';

  async function llmExtractPlaces(api, cfg, query) {
    const txt = await askOnDeviceLlm(api, cfg, [
      { role: 'system', content: LLM_EXTRACT_SYSTEM },
      { role: 'user', content: 'Query: ' + sanitizeText(query, 200) },
    ], 80);
    return parseLlmPlaceTerms(txt, query);
  }

  /** Grounded 1-2 sentence confirmation summary from verified facts only. */
  async function llmSummarizePlace(api, cfg, facts) {
    const f = facts || {};
    const lines = [
      'Name: ' + sanitizeText(f.name, 120),
      'Coordinates: ' + Number(f.lat).toFixed(4) + ', ' + Number(f.lon).toFixed(4),
      f.description ? 'Description: ' + sanitizeText(f.description, 300) : '',
      'Covering sheets: ' + ((f.sheets || []).slice(0, 5).map(s => sanitizeText((s.no || '') + (s.y ? ' (' + s.y + ')' : ''), 60)).join(', ') || 'none'),
    ].filter(Boolean).join('\n');
    const txt = await askOnDeviceLlm(api, cfg, [
      { role: 'system', content: 'Summarize the verified place facts below in 1-2 short plain sentences for a map user. Use only these facts. Do not add coordinates, sheet numbers, dates, URLs or links that are not listed.' },
      { role: 'user', content: lines },
    ], 120);
    let out = stripModelLinks(txt).replace(/\s+/g, ' ').trim();
    // Never let the model introduce coordinates that differ from the grounded ones.
    const gl = Number(f.lat).toFixed(2).slice(0, 4), gn = Number(f.lon).toFixed(2).slice(0, 4);
    for (const m of out.match(/\d{1,3}\.\d+/g) || []) {
      if (!(m.startsWith(gl) || m.startsWith(gn))) { out = ''; break; }
    }
    return sanitizeText(out, 400);
  }

  // In-app hash routes only ('#/...', never empty) so a confirmation-card link can never render href="" (which lands on home).
  function safeRoute(h) {
    return typeof h === 'string' && /^#\/\S+$/.test(h) && h.length > 2 ? h : null;
  }
  // Guarantee every edition on the primary sheet carries usable overlay/sheet routes (overlay falls back to the sheet page).
  function normalizeSheetLinks(group) {
    const editions = (Array.isArray(group.editions) ? group.editions : []).map(e => {
      const links = Object.assign({}, e && e.links);
      const sheet = safeRoute(links.sheet) || (e && e.id != null && e.id !== '' ? '#/sheet/' + encodeURIComponent(e.id) : null);
      links.sheet = sheet;
      links.overlay = safeRoute(links.overlay) || sheet;
      return Object.assign({}, e, { links });
    }).filter(e => e.links.sheet);
    return Object.assign({}, group, { editions });
  }
  function normalizePinLinks(pin) {
    const sheet = safeRoute(pin.sheetHref) || (pin.sheetId ? '#/sheet/' + encodeURIComponent(pin.sheetId) : null);
    const ov = safeRoute(pin.overlayHref) || sheet;
    return ov ? Object.assign({}, pin, { overlayHref: ov, sheetHref: sheet || ov }) : null;
  }

  // Builds the brief confirmation summary card after the user selects a suggestion from #q.
  function buildConfirmationSummary(suggestion, D, GR, ocrHits) {
    if (!suggestion) return null;
    const card = resolveCandidate(suggestion, D, GR);
    if (!card) return null;
    const allSheets = D.sheetsAt(card.lat, card.lon).slice().sort((a, b) => (OV_RANK[a.src] ?? 9) - (OV_RANK[b.src] ?? 9));
    const pinnedOcr = [];
    if (Array.isArray(ocrHits) && GR) {
      for (const h of ocrHits) {
        const s = D.byId[h.sheet_id || h.sheetId];
        if (!s) continue;
        const pin = pinpointOcrHit(h, s, GR, h.full_w, h.full_h);
        const np = pin && normalizePinLinks(pin);
        if (np) pinnedOcr.push(np);
      }
    }
    const primary = card.sheets[0] || null;
    return {
      name: card.name,
      subtitle: sanitizeText(suggestion.subtitle || '', 160),
      description: card.snippet || suggestion.description || '',
      lat: card.lat,
      lon: card.lon,
      source: card.source,
      // resolveCandidate() exposes the location link as card.links.at (there is no card.atHref).
      atHref: safeRoute(card.links && card.links.at) || ('#/at/' + card.lat.toFixed(6) + ',' + card.lon.toFixed(6)),
      primarySheet: primary ? normalizeSheetLinks(primary) : null,
      sheets: card.sheets,
      allSheetIds: allSheets.map(s => s.id),
      totalSheets: allSheets.length,
      areaScanWarn: allSheets.length > AREA_SCAN_WARN_THRESHOLD,
      areaWarnThreshold: AREA_SCAN_WARN_THRESHOLD,
      wifiOnlyDefault: true,
      pinnedOcr,
    };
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
    MODEL_MANIFEST,
    AREA_SCAN_WARN_THRESHOLD,
    nativeApi,
    ingestModelProgress,
    subscribeModelProgress,
    formatDlBytes,
    formatEta,
    formatProgressLine,
    progressPercent,
    isIndeterminate,
    shortSha,
    pinpointOcrHit,
    searchSuggestions,
    samePlace,
    buildConfirmationSummary,
    llmAvailability,
    llmExtractPlaces,
    llmSummarizePlace,
    parseLlmPlaceTerms,
    askOnDeviceLlm,
  });
})(typeof window !== 'undefined' ? window : globalThis);
