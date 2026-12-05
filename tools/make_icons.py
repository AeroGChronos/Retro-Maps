"""Write Android mipmaps / splash from tools/icon-1024.png (called by make_icons.mjs)."""
import os
from PIL import Image
R = 'android/app/src/main/res'; src = Image.open('tools/icon-1024.png').convert('RGBA')
dens = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
for d, f in dens.items():
    n = int(48 * f); src.resize((n, n), Image.LANCZOS).save(f'{R}/mipmap-{d}/ic_launcher.png')
    m = Image.new('RGBA', (n, n)); c = src.resize((n, n), Image.LANCZOS); mask = Image.new('L', (n, n), 0)
    from PIL import ImageDraw; ImageDraw.Draw(mask).ellipse((0, 0, n - 1, n - 1), fill=255); m.paste(c, (0, 0), mask)
    m.save(f'{R}/mipmap-{d}/ic_launcher_round.png')
    fg = int(108 * f); canvas = Image.new('RGBA', (fg, fg), (0, 0, 0, 0)); s = int(fg * 0.66)
    canvas.paste(src.resize((s, s), Image.LANCZOS), ((fg - s) // 2, (fg - s) // 2)); canvas.save(f'{R}/mipmap-{d}/ic_launcher_foreground.png')
open(f'{R}/values/ic_launcher_background.xml', 'w').write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#5B3A1E</color>\n</resources>\n')
for root, _, files in os.walk(R):
    for fn in files:
        if fn == 'splash.png':
            p = os.path.join(root, fn); w, h = Image.open(p).size
            im = Image.new('RGB', (w, h), (0x5b, 0x3a, 0x1e)); s = int(min(w, h) * 0.38)
            im.paste(src.resize((s, s), Image.LANCZOS), ((w - s) // 2, (h - s) // 2), src.resize((s, s), Image.LANCZOS)); im.save(p)
print('icons written')
