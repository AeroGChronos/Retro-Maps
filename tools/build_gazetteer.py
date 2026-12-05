#!/usr/bin/env python3
"""Build www/data/gazetteer.json from GeoNames (CC BY 4.0) dumps + tools/ref/historic_places.json.
Downloads (cached in tools/gazcache/): cities5000.zip, IN.zip, BD.zip, NP.zip, BT.zip, admin1CodesASCII.txt
Row format: [name, lat, lon, kind, region, alt names (|-separated, lowercase), note]"""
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
adm = {}
for line in open(get('admin1CodesASCII.txt'), encoding='utf-8'):
    k, n = line.split('\t')[:2]; adm[k] = n
CN = {'IN': 'India', 'PK': 'Pakistan', 'BD': 'Bangladesh', 'NP': 'Nepal', 'BT': 'Bhutan', 'LK': 'Sri Lanka', 'MM': 'Myanmar', 'AF': 'Afghanistan'}
out, seen = [], set()
for p in json.load(open(os.path.join(HERE, 'ref', 'historic_places.json'))):
    out.append(p); seen.add((p[0].lower(), round(p[1], 2), round(p[2], 2)))
def add(r, kind):
    name, lat, lon, cc = r[1], float(r[4]), float(r[5]), r[8]
    key = (name.lower(), round(lat, 2), round(lon, 2))
    if key in seen: return
    seen.add(key)
    region = adm.get(cc + '.' + r[10], '') or CN.get(cc, cc)
    if cc != 'IN': region = (region + ', ' if region != CN.get(cc) else '') + CN.get(cc, cc)
    alts = '|'.join(sorted({a.lower() for a in r[3].split(',') if a and a.isascii() and a.lower() != name.lower()})[:6]) if kind == 'town' else ''
    out.append([name, round(lat, 4), round(lon, 4), kind, region, alts, ''])
for r in rows('cities5000.zip', 'cities5000.txt'):
    if r[8] in COUNTRIES: add(r, 'town')
for cc in ['IN', 'BD', 'NP', 'BT']:
    for r in rows(cc + '.zip', cc + '.txt'):
        if r[7] in ('RSTN', 'RSTP', 'RJCT'): add(r, 'station')
json.dump({'source': 'GeoNames (CC BY 4.0) + hand-made historic railway list', 'places': out},
          open(os.path.join(ROOT, 'www', 'data', 'gazetteer.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
from collections import Counter
print(len(out), Counter(p[3] for p in out))
