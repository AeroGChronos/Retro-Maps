// Copy Leaflet from node_modules into www/vendor (the app has no bundler and must work offline).
import fs from 'node:fs';
const d = 'www/vendor/leaflet'; fs.mkdirSync(d + '/images', { recursive: true });
for (const f of ['leaflet.js', 'leaflet.css']) fs.copyFileSync('node_modules/leaflet/dist/' + f, d + '/' + f);
for (const f of fs.readdirSync('node_modules/leaflet/dist/images')) fs.copyFileSync('node_modules/leaflet/dist/images/' + f, d + '/images/' + f);
fs.copyFileSync('node_modules/leaflet/LICENSE', d + '/LICENSE');
fs.mkdirSync('www/vendor/capacitor', { recursive: true });
fs.copyFileSync('node_modules/@capacitor/core/dist/capacitor.js', 'www/vendor/capacitor/capacitor.js');
fs.copyFileSync('node_modules/@capacitor/core/LICENSE', 'www/vendor/capacitor/LICENSE');
console.log('leaflet + capacitor core copied');
