#!/usr/bin/env python3
"""Check that every hand-written Wikipedia title in tools/ref/historic_places.json exists
(REST summary endpoint returns 200 and is not a disambiguation page). Exit code 1 on any failure."""
import json, os, sys, urllib.parse, urllib.request
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rows = json.load(open(os.path.join(root, 'tools/ref/historic_places.json')))
rows = rows['places'] if isinstance(rows, dict) else rows
bad = 0
for r in rows:
    for t in (r[7] if len(r) > 7 else []):
        url = 'https://en.wikipedia.org/api/rest_v1/page/summary/' + urllib.parse.quote(t.replace(' ', '_'), safe='')
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'RetroIndiaMaps-tools/1.1 (open-source; link check)'})
            with urllib.request.urlopen(req, timeout=30) as resp:
                d = json.load(resp); ok = resp.status == 200 and d.get('type') != 'disambiguation'
                print(('OK   ' if ok else 'BAD  ') + f"{resp.status} {r[0]!r} -> {t!r} ({d.get('type')})")
        except Exception as e:
            ok = False; print(f'FAIL {r[0]!r} -> {t!r}: {e}')
        bad += not ok
print('all curated Wikipedia links OK' if not bad else f'{bad} bad link(s)')
sys.exit(1 if bad else 0)
