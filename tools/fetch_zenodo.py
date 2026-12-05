#!/usr/bin/env python3
"""Fetch Zenodo index records (John Brown's 'classicsouthasiamaps' community) and every
file record they link to. Results are cached in tools/zcache/ so the catalogue can be
rebuilt offline. Use --refresh to re-download."""
import json, os, re, sys, time, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, 'zcache')
INDEX = {'253k': '14027144', '126k': '14027327', '63k': '14962418', '1000k': '14027364'}
UA = 'RetroIndiaMaps-catalogue-builder/1.0 (+https://github.com/)'
REFRESH = '--refresh' in sys.argv

def get(rid, files=False):
    os.makedirs(CACHE, exist_ok=True)
    p = os.path.join(CACHE, f'{rid}{"_files" if files else ""}.json')
    if os.path.exists(p) and not REFRESH:
        return json.load(open(p))
    url = f'https://zenodo.org/api/records/{rid}' + ('/files' if files else '')
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
            d = json.load(urllib.request.urlopen(req, timeout=60))
            json.dump(d, open(p, 'w'))
            time.sleep(1.1)  # stay under the guest rate limit
            return d
        except Exception as e:
            print('retry', url, e, file=sys.stderr); time.sleep(5 * (attempt + 1))
    raise SystemExit('failed ' + url)

if __name__ == '__main__':
    for series, rid in INDEX.items():
        d = get(rid)
        ids = sorted(set(re.findall(r'zenodo.org/records/(\d+)/files/', d['metadata']['description'])))
        print(series, rid, len(ids), 'file records')
        for i in ids:
            get(i, files=True)
    print('done')
