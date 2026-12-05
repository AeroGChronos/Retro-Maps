#!/usr/bin/env python3
"""Build www/data/gazetteer.json from GeoNames (CC BY 4.0) dumps + tools/ref/historic_places.json.
Downloads (cached in tools/gazcache/): cities5000.zip, IN/BD/NP/BT.zip, admin1CodesASCII.txt, admin2Codes.txt
Row format (fixed positions, see www/js/data.js):
  [0 name, 1 lat, 2 lon, 3 kind (town|station|historic), 4 state/admin1, 5 alt names (lowercase, |-separated),
   6 note, 7 population, 8 district/admin2, 9 hand-written Wikipedia titles (list), 10 country code]"""
import io, json, os, sys, urllib.request, zipfile
HERE = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(HERE, 'gazcache'); ROOT = os.path.dirname(HERE)
BASE = 'https://download.geonames.org/export/dump/'
COUNTRIES = {'IN', 'PK', 'BD', 'NP', 'BT', 'LK', 'MM', 'AF'}
def get(name):
    p = os.path.join(C, name)
    if not os.path.exists(p) or '--refresh' in sys.argv:
        os.makedirs(C, exist_ok=True); urllib.request.urlretrieve(BASE + name, p)
    return p
def rows(zipname, member):
    with zipfile.ZipFile(get(zipname)) as z:
        for line in io.TextIOWrapper(z.open(member), encoding='utf-8'):
            yield line.rstrip('\n').split('\t')
def table(fn):
    t = {}
    for line in open(get(fn), encoding='utf-8'):
        f = line.rstrip('\n').split('\t'); t[f[0]] = f[1]   # name (non-ascii form) -> prefer ASCII col 2 when present
        if len(f) > 2 and f[2]: t[f[0]] = f[2]
    return t
adm1, adm2 = table('admin1CodesASCII.txt'), table('admin2Codes.txt')
out, seen = [], set()
for p in json.load(open(os.path.join(HERE, 'ref', 'historic_places.json'))):
    # [name, lat, lon, kind, region, alts, note, wiki]
    out.append([p[0], p[1], p[2], p[3], p[4], p[5], p[6], 0, '', p[7] if len(p) > 7 else [], 'IN'])
    seen.add((p[0].lower(), round(p[1], 2), round(p[2], 2)))
def add(r, kind):
    name, lat, lon, cc = r[1], float(r[4]), float(r[5]), r[8]
    key = (name.lower(), round(lat, 2), round(lon, 2))
    if key in seen: return
    seen.add(key)
    state = adm1.get(cc + '.' + r[10], '')
    dist = adm2.get(cc + '.' + r[10] + '.' + r[11], '') if r[11] else ''
    alts = '|'.join(sorted({a.lower() for a in r[3].split(',') if a and a.isascii() and a.lower() != name.lower()})[:6]) if kind == 'town' else ''
    pop = int(r[14] or 0) if len(r) > 14 else 0
    out.append([name, round(lat, 4), round(lon, 4), kind, state, alts, '', pop, dist, [], cc])
for r in rows('cities5000.zip', 'cities5000.txt'):
    if r[8] in COUNTRIES: add(r, 'town')
for cc in ['IN', 'BD', 'NP', 'BT']:
    for r in rows(cc + '.zip', cc + '.txt'):
        if r[7] in ('RSTN', 'RSTP', 'RJCT'): add(r, 'station')
json.dump({'source': 'GeoNames (CC BY 4.0) + hand-made historic railway list', 'places': out},
          open(os.path.join(ROOT, 'www', 'data', 'gazetteer.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
from collections import Counter
print(len(out), Counter(p[3] for p in out))
print('with district:', sum(1 for p in out if p[8]), 'with state:', sum(1 for p in out if p[4]))
