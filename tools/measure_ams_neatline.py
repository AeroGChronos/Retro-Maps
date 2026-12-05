#!/usr/bin/env python3
"""Measure the inner neatline corners on an AMS 1:250,000 scan (used for NG 45-7 ground truth).
usage: measure_ams_neatline.py <image.jpg> <catalogue id> [debug.png]"""
import sys, json, os
import numpy as np
from PIL import Image, ImageDraw
Image.MAX_IMAGE_PIXELS = None
EST = {'tl': (0.041, 0.055), 'tr': (0.863, 0.051), 'bl': (0.043, 0.855), 'br': (0.865, 0.851)}
def clusters(s, th=0.5):
    out, cur = [], []
    for i, v in enumerate(s):
        if v > th:
            if cur and i == cur[-1] + 1: cur.append(i)
            else:
                if cur: out.append(cur)
                cur = [i]
    if cur: out.append(cur)
    return out
def measure(path, dbg=None):
    I = Image.open(path); im = np.asarray(I.convert('L')).astype(float); H, W = im.shape
    res, R = {}, 190; panel = Image.new('RGB', (8 * R, 2 * R))
    for j, (k, (fx, fy)) in enumerate(EST.items()):
        x0, y0 = int(fx * W), int(fy * H)
        c = im[y0 - R:y0 + R, x0 - R:x0 + R] < 140
        ys = slice(R + 60, 2 * R) if k[0] == 't' else slice(0, R - 60)
        xs = slice(R + 60, 2 * R) if k[1] == 'l' else slice(0, R - 60)
        cc, rc = clusters(c[ys, :].mean(0)), clusters(c[:, xs].mean(1))
        def inner(cl, inward):  # thick outer border = widest cluster; the inner neatline lies ~68 px (at 5000 px width) inside it
            thick = max(cl, key=len); t = np.mean(thick); off = 68 * W / 5000
            want = t + inward * off
            near = [x for x in cl if len(x) < len(thick) and abs(np.mean(x) - want) < 12]
            return int(round(np.mean(near[0]) if near else want))
        vx = inner(cc, 1 if k[1] == 'l' else -1); hy = inner(rc, 1 if k[0] == 't' else -1)
        res[k] = [round((x0 - R + vx) / W, 5), round((y0 - R + hy) / H, 5)]
        print(k, res[k], [(x[0], x[-1]) for x in cc[:3]], [(x[0], x[-1]) for x in rc[:3]])
        if dbg:
            cr = I.crop((x0 - R, y0 - R, x0 + R, y0 + R)).convert('RGB'); d = ImageDraw.Draw(cr)
            d.line([(vx, 0), (vx, 2 * R)], fill='red', width=2); d.line([(0, hy), (2 * R, hy)], fill='red', width=2); panel.paste(cr, (j * 2 * R, 0))
    if dbg: panel.save(dbg)
    return res
if __name__ == '__main__':
    res = measure(sys.argv[1], sys.argv[3] if len(sys.argv) > 3 else None)
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ref', 'neatline_corners.json')
    cn = json.load(open(p)); cn[sys.argv[2]] = res; json.dump(cn, open(p, 'w'), indent=1, ensure_ascii=False)
