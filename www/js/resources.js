/* Retro India Maps — External Creative Commons Media, Historical Galleries & Google Programmable Search (MIT).
   Place pages ONLY show direct, place-specific links. General galleries belong exclusively on the About page.
   All external links open in the user's external browser to avoid 403/anti-bot blocks. */
(function (G) {
  'use strict';

  /**
   * Google Programmable Search Engine (PSE) ID ("cx").
   * No engine has been created yet: leave empty until you create the PSE with the 42 curated sites below
   * (excluding instagram.com and facebook.com), then either paste your cx ID here or save it in About > Settings.
   * Never falls back to a multi-site OR query on google.com (which returns Instagram/Facebook noise).
   */
  // On hold: keep curated 42-site list and Google PSE helpers recoverable, but hide all Google Search UI for now.
  const HISTORY_SEARCH_ENABLED = false;
  const GOOGLE_PSE_CX = '';
  const PSE_STORAGE_KEY = 'rim.pse.cx';

  /** Curated 42 historical, railway, archive, map, and Creative Commons sites (no Instagram or Facebook). */
  const HISTORY_SEARCH_SITES = Object.freeze([
    'indiarailinfo.com',
    'irfca.org',
    'wiki.fibis.org',
    '24coaches.com',
    'dhrs.org',
    'indianmetregauge.org',
    'gwrarchive.org',
    'wikipedia.org',
    'wikidata.org',
    'britannica.com',
    'banglapedia.org',
    'sahapedia.org',
    'archive.org',
    'wikisource.org',
    'dsal.uchicago.edu',
    'hathitrust.org',
    'books.google.com',
    'rarebooksocietyofindia.org',
    'granthsanjeevani.com',
    'ndl.iitkgp.ac.in',
    'abhilekh-patal.in',
    'qdl.qa',
    'eap.bl.uk',
    'bl.uk',
    'panjabdigilib.org',
    'openhistoricalmap.org',
    'oldmapsonline.org',
    'maps.nls.uk',
    'davidrumsey.com',
    'lib.utexas.edu',
    'gallica.bnf.fr',
    'asi.nic.in',
    'whc.unesco.org',
    'indianculture.gov.in',
    'puratattva.in',
    'artsandculture.google.com',
    'livehistoryindia.com',
    'shodhganga.inflibnet.ac.in',
    'commons.wikimedia.org',
    'flickr.com',
    'openverse.org',
    'vam.ac.uk',
  ]);

  function cleanCx(v) {
    const s = String(v || '').trim();
    return /^[a-zA-Z0-9:_-]{6,64}$/.test(s) ? s : '';
  }

  function getPseCx(storage) {
    if (cleanCx(GOOGLE_PSE_CX)) return cleanCx(GOOGLE_PSE_CX);
    try {
      const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
      if (st) return cleanCx(st.getItem(PSE_STORAGE_KEY));
    } catch (_) { /* ignore */ }
    return '';
  }

  function setPseCx(cx, storage) {
    const c = cleanCx(cx);
    try {
      const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
      if (st) {
        if (c) st.setItem(PSE_STORAGE_KEY, c);
        else st.removeItem(PSE_STORAGE_KEY);
      }
    } catch (_) { /* ignore */ }
    return c;
  }

  /**
   * Builds a Google Programmable Search Engine URL searching the exact place across the 42 history sites.
   * Returns null if no PSE engine ID (cx) is configured yet — never falls back to a multi-site OR query.
   */
  function buildHistorySearchUrl(placeName, cxOverride) {
    const q = String(placeName || '').trim().replace(/"/g, '');
    if (!q) return null;
    const cx = cleanCx(cxOverride) || getPseCx();
    if (!cx) return null;
    return 'https://cse.google.com/cse?cx=' + encodeURIComponent(cx) + '&q=' + encodeURIComponent('"' + q + '"');
  }

  /**
   * Dedicated site search (India Rail Info) plus a generic web search combining the selected place name
   * with the district and state at that location on the underlying street map. Opens in the user's external browser.
   */
  const SITE_SEARCHES = Object.freeze([
    { id: 'indiarailinfo', label: 'India Rail Info', site: 'indiarailinfo.com/station', desc: 'Search India Rail Info station pages for ' },
  ]);

  function ddgSiteSearchUrl(placeName, site) {
    const q = String(placeName || '').trim().replace(/\s+/g, ' ');
    if (!q || !site) return null;
    return 'https://duckduckgo.com/?q=' + encodeURIComponent(q + ' site:' + site);
  }

  function formatGenericSearchQuery(placeName, district, state) {
    const q = String(placeName || '').trim().replace(/\s+/g, ' ');
    if (!q) return '';
    const d = String(district || '').trim().replace(/\s+/g, ' ').replace(/\s+district$/i, '');
    const st = String(state || '').trim().replace(/\s+/g, ' ');
    const ql = q.toLowerCase();
    const parts = [q];
    if (d && d.toLowerCase() !== ql && !ql.includes(d.toLowerCase())) parts.push(d);
    if (st && st.toLowerCase() !== ql && st.toLowerCase() !== d.toLowerCase() && !ql.includes(st.toLowerCase())) parts.push(st);
    return parts.join(', ');
  }

  function genericSearchUrl(placeName, district, state) {
    const full = formatGenericSearchQuery(placeName, district, state);
    if (!full) return null;
    return 'https://duckduckgo.com/?q=' + encodeURIComponent(full);
  }

  function placeSiteSearchLinks(placeName, region) {
    const q = String(placeName || '').trim().replace(/\s+/g, ' ');
    if (!q) return [];
    const district = region && region.district ? String(region.district).trim() : '';
    const state = region && region.state ? String(region.state).trim() : '';
    const full = formatGenericSearchQuery(q, district, state);
    const out = SITE_SEARCHES.map(s => ({ id: s.id, label: s.label, desc: s.desc + q, url: ddgSiteSearchUrl(q, s.site) }));
    out.push({
      id: 'generic',
      label: 'Web search',
      query: full,
      desc: 'Search DuckDuckGo for ' + full,
      url: genericSearchUrl(q, district, state),
    });
    return out;
  }

  /** Direct, place-specific Creative Commons image & media links (for Place pages only). */
  function placeMediaLinks(placeName) {
    const q = String(placeName || '').trim();
    if (!q) return [];
    const e = encodeURIComponent(q);
    return [
      {
        id: 'commons',
        label: 'Wikimedia Commons',
        licence: 'CC / Public Domain',
        desc: 'Free-use photos, maps & historical media for ' + q,
        url: 'https://commons.wikimedia.org/w/index.php?search=' + e + '&title=Special:MediaSearch&go=Go&type=image',
      },
      {
        id: 'openverse',
        label: 'Openverse',
        licence: 'CC / Public Domain',
        desc: 'Creative Commons & Public Domain images for ' + q,
        url: 'https://openverse.org/search/image?q=' + e,
      },
      {
        id: 'flickr-cc',
        label: 'Flickr (Creative Commons)',
        licence: 'Creative Commons',
        desc: 'CC-licensed photographs tagged ' + q,
        url: 'https://www.flickr.com/search/?text=' + e + '&license=1%2C2%2C3%2C4%2C5%2C6%2C9%2C10',
      },
    ];
  }

  /** General historical map, railway & photo collections (for the About page only, never Place pages). */
  const ABOUT_GALLERIES = Object.freeze([
    { name: 'Wikimedia Commons — Maps of India', licence: 'CC / Public Domain', url: 'https://commons.wikimedia.org/wiki/Category:Old_maps_of_India', desc: 'Community-curated archive of historical Indian maps and railway photographs.' },
    { name: 'Openverse', licence: 'CC / Public Domain', url: 'https://openverse.org/', desc: 'Search engine for openly licensed and public-domain photographs and media.' },
    { name: 'David Rumsey Map Collection', licence: 'CC BY-NC-SA / Public Domain', url: 'https://www.davidrumsey.com/', desc: 'High-resolution historical cartography including British India and Survey of India sheets.' },
    { name: 'National Library of Scotland — Survey of India', licence: 'CC BY / Public Domain', url: 'https://maps.nls.uk/india/', desc: 'Digitised Survey of India maps and historical gazetteers.' },
    { name: 'British Library Endangered Archives Programme', licence: 'Open Access', url: 'https://eap.bl.uk/', desc: 'Digitised South Asian archival photographs, books, and historical documents.' },
    { name: 'Internet Archive — Indian History & Gazetteers', licence: 'Public Domain / Open', url: 'https://archive.org/', desc: 'Imperial Gazetteer of India volumes, railway timetables, and colonial district manuals.' },
    { name: 'Indian Culture Portal', licence: 'Open Access', url: 'https://indianculture.gov.in/', desc: 'Ministry of Culture archive of rare books, photographs, and heritage records.' },
    { name: 'IRFCA (Indian Railways Fan Club)', licence: 'External link only', url: 'https://www.irfca.org/', desc: 'Independent Indian railway history reference and chronology.' },
    { name: 'India Rail Info', licence: 'External link only', url: 'https://indiarailinfo.com/', desc: 'Station directory, train routes, and railway zone reference.' },
    { name: 'Sahapedia', licence: 'CC BY-NC-SA', url: 'https://www.sahapedia.org/', desc: 'Open encyclopedia of Indian heritage, architecture, and regional history.' },
    { name: 'OpenHistoricalMap', licence: 'CC0', url: 'https://www.openhistoricalmap.org/', desc: 'Community-built time-enabled historical world map.' },
  ]);

  const api = {
    HISTORY_SEARCH_ENABLED,
    GOOGLE_PSE_CX,
    PSE_STORAGE_KEY,
    HISTORY_SEARCH_SITES,
    ABOUT_GALLERIES,
    cleanCx,
    getPseCx,
    setPseCx,
    buildHistorySearchUrl,
    placeMediaLinks,
    SITE_SEARCHES,
    ddgSiteSearchUrl,
    formatGenericSearchQuery,
    genericSearchUrl,
    placeSiteSearchLinks,
  };
  G.RIM_RESOURCES = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
