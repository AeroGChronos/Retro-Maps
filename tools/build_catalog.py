#!/usr/bin/env python3
"""Build www/data/catalog.json from:
  * UT Austin PCL AMS India & Pakistan 1:250,000 (U502) — tools/ref/ams_catalog.json
  * Survey of India sheets on Zenodo (John Brown, CC BY 4.0) — tools/zcache/ (see fetch_zenodo.py)
Footprints come from the sheet numbers (no georeferencing data is downloaded).
Run: python3 tools/fetch_zenodo.py && python3 tools/build_catalog.py"""
import json, os, re, urllib.parse
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CACHE = os.path.join(HERE, 'zcache')
IAC = {int(k): v for k, v in json.load(open(os.path.join(HERE, 'ref', 'iac_degree_sheets.json'))).items()}  # n -> [south, west]

def deg(n):
    s, w = IAC[n]; return [s, w, s + 4, w + 4]
def letter(n, L):
    s, w, N, E = deg(n); i = ord(L) - 65; col, row = i // 4, i % 4   # A-D down the first column, then east
    return [N - row - 1, w + col, N - row, w + col + 1]
def inch(n, L, k):
    s, w, N, E = letter(n, L); k -= 1; col, row = k // 4, k % 4
    return [N - (row + 1) * .25, w + col * .25, N - row * .25, w + (col + 1) * .25]
def quad(n, L, q):
    s, w, N, E = letter(n, L)
    lat0 = N - .5 if q[0] == 'N' else s; lon0 = w if q[1] == 'W' else w + .5
    return [lat0, lon0, lat0 + .5, lon0 + .5]
def union(bs):
    return [min(b[0] for b in bs), min(b[1] for b in bs), max(b[2] for b in bs), max(b[3] for b in bs)]
def year(name):
    """Last '(dddd' in the file name, accepted only if it is a plausible survey year (some Zenodo names have typos such as '(9179)')."""
    m = re.findall(r'\((\d{4})', name)
    y = int(m[-1]) if m else None
    return y if y and 1800 <= y <= 2030 else None

def parse(series, name):
    """Return (sheet label, bbox) or None."""
    if series == '63k':
        m = re.match(r'^(\d+)\s*([A-Pa-p])\s*[\]\[]+\s*(\d{1,2})(?!\d)', name)
        if not m: return None
        n, L, k = int(m[1]), m[2].upper(), int(m[3])
        if n not in IAC or not 1 <= k <= 16: return None
        bs = [inch(n, L, k)]; lab = f'{n} {L}/{k}'
        for mm in re.finditer(r'(?:\band\b|\+)\s*(?:(\d+)\s*)?([A-P])?\s*[\]\[]?\s*(\d{1,2})(?!\d)', name[m.end():m.end() + 30]):
            n2 = int(mm[1]) if mm[1] else n; L2 = mm[2] or L; k2 = int(mm[3])
            if n2 in IAC and 1 <= k2 <= 16: bs.append(inch(n2, L2, k2)); lab += f' + {L2}/{k2}'
        return lab, union(bs)
    if series == '126k':
        m = re.match(r'^(\d+)\s*([A-P])\s+(NE|NW|SE|SW)\b', name)
        if not m or int(m[1]) not in IAC: return None
        return f'{m[1]} {m[2]}/{m[3]}', quad(int(m[1]), m[2], m[3])
    if series == '253k':
        m = re.match(r'^(\d+)\s*([A-P])\b', name)
        if not m or int(m[1]) not in IAC: return None
        n = int(m[1]); bs = [letter(n, m[2])]; lab = f'{n} {m[2]}'
        rest = name[m.end():]
        for mm in re.finditer(r'^\s*(?:and|&)\s+(\d+)?\s*([A-P])\b', rest):
            n2 = int(mm[1]) if mm[1] else n
            if n2 in IAC: bs.append(letter(n2, mm[2])); lab += f' + {n2} {mm[2]}'
        return lab, union(bs)
    if series == '1000k':
        m = re.match(r'^Sheet No\.? 0*(\d+)\b', name, re.I)
        if not m or int(m[1]) not in IAC: return None
        return f'{int(m[1])}', deg(int(m[1]))
SERIES = {
    '253k': ('14027144', 'soi-q', 'Survey of India quarter-inch (1:253,440) / 1:250,000 degree sheets', 'Quarter-inch', 1),
    '126k': ('14027327', 'soi-h', 'Survey of India half-inch (1:126,720) sheets', 'Half-inch', 0.5),
    '63k':  ('14962418', 'soi-1', 'Survey of India one-inch (1:63,360) / 1:50,000 sheets', 'One-inch', 0.25),
    '1000k': ('14027364', 'soi-m', 'Survey of India 1:1,000,000 "India and Adjacent Countries" sheets', '1:1M', 4),
}

_SZ = {}
def sizes(rec):
    if rec not in _SZ:
        fpath = os.path.join(CACHE, rec + '_files.json')
        _SZ[rec] = {e['key']: e['size'] for e in json.load(open(fpath)).get('entries', [])} if os.path.exists(fpath) else {}
    return _SZ[rec]

def main():
    sheets, sources, skipped = [], [], {}
    # ---- AMS (UT Austin PCL)
    ams = json.load(open(os.path.join(HERE, 'ref', 'ams_catalog.json')))
    n_ams = 0
    for x in ams['items']:
        if x.get('kind') != 'sheet': continue
        sid = 'ams:' + x['id']
        sheets.append({'id': sid, 'src': 'ams', 'no': x['sheet'] + (' (verso)' if x.get('verso') else ''),
                       'name': x['name'], 'y': 1955, 'sc': '1:250,000', 'b': [x['south'], x['west'], x['north'], x['east']],
                       'u': x['url'], 'mb': x.get('listed_mb')})
        n_ams += 1
    sources.append({'id': 'ams', 'title': 'U.S. Army Map Service, India and Pakistan 1:250,000 (Series U502, 1955–)',
        'holder': 'Perry-Castañeda Library Map Collection, University of Texas at Austin', 'url': ams['source'],
        'licence': 'Public domain (U.S. Government work)', 'credit': 'Courtesy of the University of Texas Libraries, The University of Texas at Austin.', 'group': 'ams',
        'count': n_ams, 'fetch': 'native', 'scale': '1:250,000', 'blurb': '1° × 1.5° sheets of the IMW grid (NG 45-7)'})
    # ---- Zenodo SoI series
    for series, (rid, sk, title, short, size) in SERIES.items():
        idx = json.load(open(os.path.join(CACHE, rid + '.json')))
        links = re.findall(r'href="https://zenodo.org/records/(\d+)/files/([^"?]+)', idx['metadata']['description'])
        seen, cnt = set(), 0
        for rec, enc in links:
            name = urllib.parse.unquote(enc)
            if (rec, name) in seen: continue
            seen.add((rec, name))
            p = parse(series, name)
            if not p: skipped.setdefault(series, []).append(name); continue
            lab, b = p
            size_b = sizes(rec).get(name)
            sid = f'{sk}:{rec}:{name}'
            base = re.sub(r'\.(jpe?g|png|tif+|pdf)$', '', name, flags=re.I)
            title_rest = re.sub(r'^\s*\d+\s*[A-Pa-p]?\s*(?:[\]\[]+\s*\d{1,2}|\s(?:NE|NW|SE|SW)\b)?(?:\s*(?:and|\+|&)\s*(?:parts?\s+)?(?:\d+\s*)?[A-Pa-p]?\s*[\]\[]*\s*\d{0,2})*', '', base)
            title_rest = re.sub(r'^\s*(?:NE|NW|SE|SW)\b\s*', '', title_rest)
            title_rest = re.sub(r'^Sheet No\.?\s*\d+\s*', '', title_rest, flags=re.I)
            title_rest = re.sub(r'\s*\(\d{4}[^)]*\)\s*', ' ', title_rest).strip(' -')
            y = year(name)
            sc = {'253k': '1:253,440' if (y or 0) < 1960 else '1:250,000', '126k': '1:126,720',
                  '63k': '1:63,360' if (y or 0) < 1960 else '1:50,000', '1000k': '1:1,000,000'}[series]
            sheets.append({'id': sid, 'src': sk, 'no': lab, 'name': title_rest or base, 'y': y, 'sc': sc, 'b': b,
                           'u': f'https://zenodo.org/records/{rec}/files/{urllib.parse.quote(name)}?download=1',
                           'mb': round(size_b / 1048576, 1) if size_b else None, 'rec': rec,
                           **({'pub': 'Survey of Pakistan'} if ' SoP' in name else {})})
            cnt += 1
        sources.append({'id': sk, 'title': title, 'short': short, 'holder': 'John Brown (curator), Zenodo community "classicsouthasiamaps"',
            'url': f'https://zenodo.org/records/{rid}', 'licence': 'CC BY 4.0', 'credit': 'Survey of India map, scan by John Brown, Zenodo (CC BY 4.0)', 'group': 'soi', 'scale': {'253k': '1:253,440 / 1:250,000', '126k': '1:126,720', '63k': '1:63,360 / 1:50,000', '1000k': '1:1,000,000'}[series], 'blurb': {'253k': 'Quarter-inch degree sheets (letters A–P)', '126k': 'Half-inch sheets (NE/NW/SE/SW of a degree sheet)', '63k': 'One-inch sheets (/1–/16)', '1000k': 'Million-scale sheets (4° × 4°)'}[series], 'count': cnt, 'fetch': 'native'})
    out = {'built': __import__('datetime').date.today().isoformat(), 'sources': sources, 'sheets': sheets}
    os.makedirs(os.path.join(ROOT, 'www', 'data'), exist_ok=True)
    json.dump(out, open(os.path.join(ROOT, 'www', 'data', 'catalog.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    json.dump(skipped, open(os.path.join(HERE, 'skipped_names.json'), 'w'), indent=1, ensure_ascii=False)
    for s in sources: print(s['id'], s['count'])
    print('skipped (no parsable sheet number):', {k: len(v) for k, v in skipped.items()})
    print('total', len(sheets))
if __name__ == '__main__': main()
