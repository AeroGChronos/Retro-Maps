// Generate Android launcher icons (legacy + adaptive), splash screens, and www/img/icon.png from tools/icon-*.png.
import { execFileSync } from 'node:child_process';
execFileSync('python3', ['tools/make_icons.py'], { stdio: 'inherit' });
