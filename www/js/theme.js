/* Retro India Maps — Theme manager (2.0.0-beta, MIT)
   Pure CSS custom properties + optional Android 12+ Material You Monet token bridge. */
(function (G) {
  'use strict';
  const STORAGE_KEY = 'rim.theme';
  const THEMES = Object.freeze([
    {id: 'default', label: 'Default (Brightened)', group: 'Classic', desc: 'Brighter parchment & sepia palette, keeping the classic map look.'},
    {id: 'aero-bright', label: 'Frutiger Aero · Bright', group: 'Frutiger Aero', desc: 'Sleek translucent sky-glass panels with crisp map legibility.'},
    {id: 'aero-dark', label: 'Frutiger Aero · Dark', group: 'Frutiger Aero', desc: 'Deep oceanic glass panels with luminous cyan highlights.'},
    {id: 'hc-bright', label: 'High Contrast · Bright', group: 'Accessibility', desc: 'Pure white surfaces, black ink, bold borders and focus rings.'},
    {id: 'hc-dark', label: 'High Contrast · Dark', group: 'Accessibility', desc: 'Pure black surfaces, white ink, high-visibility accents.'},
    {id: 'material-you', label: 'Material You', group: 'System', desc: 'Blends with your phone wallpaper colors on Android 12+ (clean system fallback on desktop).'},
  ]);
  const VALID = new Set(THEMES.map(t => t.id));
  const META_COLORS = {
    'default': '#6b4626',
    'aero-bright': '#0b6fb8',
    'aero-dark': '#0a2238',
    'hc-bright': '#000000',
    'hc-dark': '#000000',
    'material-you': '#5b4b3a',
  };
  const MONET_VARS = [
    '--paper', '--paper2', '--paper3', '--ink', '--sepia', '--red', '--brass',
    '--green', '--line', '--mute', '--top-bg', '--top-ink', '--tab-bg',
    '--tab-ink', '--tab-on-bg', '--tab-on-ink', '--card-bg', '--chip-bg',
    '--chip-ink', '--input-bg', '--input-border', '--focus-ring',
  ];

  function isValid(id) { return typeof id === 'string' && VALID.has(id); }

  function getSaved() {
    try {
      const v = G.localStorage && G.localStorage.getItem(STORAGE_KEY);
      return isValid(v) ? v : 'default';
    } catch (_) { return 'default'; }
  }

  function save(id) {
    try { if (G.localStorage) G.localStorage.setItem(STORAGE_KEY, id); } catch (_) {}
  }

  function clearMonetVars(root) {
    if (!root || !root.style) return;
    for (const v of MONET_VARS) root.style.removeProperty(v);
  }

  function applyMonetTokens(root, res) {
    if (!root || !root.style || !res || !res.supported || !res.tokens) return false;
    const t = res.tokens;
    const dark = !!res.isDark;
    const map = dark ? {
      '--paper': t.neutral1_900 || '#141318',
      '--paper2': t.neutral1_800 || '#24222a',
      '--paper3': t.neutral2_800 || t.neutral1_800 || '#1d1b22',
      '--ink': t.neutral1_50 || '#f3eff7',
      '--sepia': t.accent1_700 || '#3d4c7a',
      '--red': t.accent3_300 || t.accent1_300 || '#ef9a9a',
      '--brass': t.accent1_300 || '#9ecaff',
      '--green': t.accent2_300 || '#81c784',
      '--line': t.neutral2_700 || '#46444f',
      '--mute': t.neutral2_300 || '#c4c0cc',
      '--top-bg': t.neutral1_800 || '#201e26',
      '--top-ink': t.neutral1_50 || '#f3eff7',
      '--tab-bg': t.neutral1_800 || '#201e26',
      '--tab-ink': t.neutral2_300 || '#c4c0cc',
      '--tab-on-bg': t.accent1_700 || '#3b4b75',
      '--tab-on-ink': t.accent1_100 || '#ffffff',
      '--card-bg': t.neutral2_800 || t.neutral1_800 || '#1d1b22',
      '--chip-bg': t.neutral2_700 || '#2e2c36',
      '--chip-ink': t.neutral1_50 || '#f3eff7',
      '--input-bg': t.neutral1_900 || '#141318',
      '--input-border': t.accent1_300 || '#9ecaff',
      '--focus-ring': t.accent1_300 || '#9ecaff',
    } : {
      '--paper': t.neutral1_10 || '#fcf8f5',
      '--paper2': t.neutral2_100 || '#ebe4dd',
      '--paper3': '#ffffff',
      '--ink': t.neutral1_900 || '#1d1b1a',
      '--sepia': t.accent1_600 || '#4f5b93',
      '--red': t.accent3_600 || t.accent1_600 || '#8c3b2b',
      '--brass': t.accent1_500 || '#6876b5',
      '--green': t.accent2_600 || '#3d6b47',
      '--line': t.neutral2_200 || '#d6cec6',
      '--mute': t.neutral2_600 || '#5f5953',
      '--top-bg': t.accent1_600 || '#4f5b93',
      '--top-ink': '#ffffff',
      '--tab-bg': t.neutral2_100 || '#ebe4dd',
      '--tab-ink': t.neutral2_700 || '#48433e',
      '--tab-on-bg': t.accent1_100 || '#dce1ff',
      '--tab-on-ink': t.accent1_900 || '#141b3d',
      '--card-bg': '#ffffff',
      '--chip-bg': t.neutral2_100 || '#ebe4dd',
      '--chip-ink': t.neutral1_900 || '#1d1b1a',
      '--input-bg': '#ffffff',
      '--input-border': t.accent1_500 || '#6876b5',
      '--focus-ring': t.accent1_600 || '#4f5b93',
    };
    for (const [k, v] of Object.entries(map)) {
      if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) root.style.setProperty(k, v);
    }
    return true;
  }

  function setMetaThemeColor(color) {
    if (!G.document) return;
    const m = G.document.querySelector('meta[name="theme-color"]');
    if (m && color) m.setAttribute('content', color);
  }

  function getMaterialYouPlugin() {
    const Cap = G.Capacitor;
    if (!Cap || !Cap.isNativePlatform || !Cap.isNativePlatform()) return null;
    try { return (Cap.Plugins && Cap.Plugins.MaterialYou) || Cap.registerPlugin('MaterialYou'); }
    catch (_) { return null; }
  }

  let current = 'default';
  let monetStatus = {supported: false, applied: false, isDark: false};

  async function apply(id, opts) {
    const next = isValid(id) ? id : 'default';
    current = next;
    if (!opts || opts.persist !== false) save(next);
    const root = G.document && G.document.documentElement;
    if (root) {
      root.dataset.theme = next;
      clearMonetVars(root);
      const prefersDark = !!(G.matchMedia && G.matchMedia('(prefers-color-scheme: dark)').matches);
      root.dataset.colorScheme = (next === 'aero-dark' || next === 'hc-dark' || (next === 'material-you' && prefersDark)) ? 'dark' : 'light';
    }
    monetStatus = {supported: false, applied: false, isDark: false};
    let metaColor = META_COLORS[next] || META_COLORS['default'];
    if (next === 'material-you') {
      const plugin = (opts && opts.plugin) || getMaterialYouPlugin();
      if (plugin && typeof plugin.getColors === 'function') {
        try {
          const res = await plugin.getColors();
          if (current === 'material-you' && res && res.supported) {
            const ok = applyMonetTokens(root, res);
            monetStatus = {supported: true, applied: ok, isDark: !!res.isDark};
            if (root) root.dataset.colorScheme = res.isDark ? 'dark' : 'light';
            if (res.tokens) metaColor = res.isDark ? (res.tokens.neutral1_800 || metaColor) : (res.tokens.accent1_600 || metaColor);
          }
        } catch (_) { /* fall back to CSS material-you fallback tokens */ }
      }
    }
    setMetaThemeColor(metaColor);
    return {theme: current, monet: monetStatus};
  }

  function init() {
    const saved = getSaved();
    apply(saved, {persist: false});
    if (G.matchMedia) {
      try {
        const mq = G.matchMedia('(prefers-color-scheme: dark)');
        const onChange = () => { if (current === 'material-you') apply('material-you', {persist: false}); };
        if (mq.addEventListener) mq.addEventListener('change', onChange);
      } catch (_) {}
    }
    return saved;
  }

  G.RIM_THEME = Object.freeze({
    THEMES,
    STORAGE_KEY,
    isValid,
    get: () => current || getSaved(),
    getSaved,
    apply,
    init,
    monetStatus: () => Object.assign({}, monetStatus),
  });
})(typeof window !== 'undefined' ? window : globalThis);
