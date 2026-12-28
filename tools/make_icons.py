"""Write Android mipmaps (legacy + adaptive), splash screens, and www/img/icon.png from tools/icon-*.png."""
import os
from PIL import Image, ImageDraw

R = 'android/app/src/main/res'
src = Image.open('tools/icon-1024.png').convert('RGBA')
fg_src = Image.open('tools/icon-adaptive-foreground.png').convert('RGBA')
bg_src = Image.open('tools/icon-adaptive-background.png').convert('RGB')

# Sample median navy color from the adaptive background for values/ic_launcher_background.xml and splash screens
bg_small = bg_src.resize((32, 32), Image.LANCZOS)
px = list(bg_small.getdata())
bg_rgb = tuple(sorted(c[i] for c in px)[len(px) // 2] for i in range(3))
bg_hex = '#{:02X}{:02X}{:02X}'.format(*bg_rgb)

# Pre-compose the adaptive layers cropped to the 72/108 (2/3) safe circle area for ic_launcher_round.png
comp = bg_src.convert('RGBA')
comp.alpha_composite(fg_src)
cw, ch = comp.size
margin = int(round(cw * (18.0 / 108.0)))
round_src = comp.crop((margin, margin, cw - margin, ch - margin))

dens = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
for d, f in dens.items():
    n = int(round(48 * f))
    src.resize((n, n), Image.LANCZOS).save(f'{R}/mipmap-{d}/ic_launcher.png')

    m = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    c = round_src.resize((n, n), Image.LANCZOS)
    mask = Image.new('L', (n, n), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, n - 1, n - 1), fill=255)
    m.paste(c, (0, 0), mask)
    m.save(f'{R}/mipmap-{d}/ic_launcher_round.png')

    ad = int(round(108 * f))
    fg_src.resize((ad, ad), Image.LANCZOS).save(f'{R}/mipmap-{d}/ic_launcher_foreground.png')
    bg_src.resize((ad, ad), Image.LANCZOS).save(f'{R}/mipmap-{d}/ic_launcher_background.png')

adaptive_xml = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
"""
for fn in ('ic_launcher.xml', 'ic_launcher_round.xml'):
    with open(f'{R}/mipmap-anydpi-v26/{fn}', 'w') as out:
        out.write(adaptive_xml)

with open(f'{R}/values/ic_launcher_background.xml', 'w') as out:
    out.write(f'<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">{bg_hex}</color>\n</resources>\n')

for root, _, files in os.walk(R):
    for fn in files:
        if fn == 'splash.png':
            p = os.path.join(root, fn)
            w, h = Image.open(p).size
            im = Image.new('RGB', (w, h), bg_rgb)
            s = int(min(w, h) * 0.38)
            icon_s = src.resize((s, s), Image.LANCZOS)
            im.paste(icon_s, ((w - s) // 2, (h - s) // 2), icon_s)
            im.save(p)

# In-app logo & favicon (256x256 crisp PNG)
os.makedirs('www/img', exist_ok=True)
src.resize((256, 256), Image.LANCZOS).save('www/img/icon.png', optimize=True)
print(f'icons written (bg={bg_hex})')
