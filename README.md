# Retro India Maps

An open-source Android app (and offline-capable web app) for browsing **colonial-era and mid-century topographic maps of India and South Asia** on top of a modern map. It was built for railway history: finding defunct stations, old alignments and abandoned branch lines such as the Darjeeling Himalayan Railway's Kishanganj branch and Teesta Valley line.

Tap anywhere and it lists every old sheet that covers that spot, grouped by series, scale and year. Open one and the scan is warped onto the modern map by its sheet number, with an opacity slider and a swipe/compare bar. Sheets can be saved to the phone for use without a network.

| Home | Tap → sheets | Overlay (1931, 55 %) | Swipe compare |
|---|---|---|---|
| ![](docs/screens/01-home-india.jpg) | ![](docs/screens/03-tap-siliguri-hits.jpg) | ![](docs/screens/05-overlay-78B6-1931-opacity55.jpg) | ![](docs/screens/06-overlay-swipe-compare.jpg) |

| Full-screen viewer | Downloaded sheets | Offline overlay | AMS 1955 sheet corner |
|---|---|---|---|
| ![](docs/screens/08-fullscreen-viewer.jpg) | ![](docs/screens/09-downloaded-list.jpg) | ![](docs/screens/10-offline-overlay-78B-1943.jpg) | ![](docs/screens/13-ams-ng45-7-sw-corner-from-device.jpg) |

## Changelog

### 1.0.1
Fix for a crash when opening a sheet on a real phone: `@capacitor/filesystem` 6.0.x `downloadFile` never creates parent folders (it ignores `recursive: true`), so the first fetch into `cache/view/` failed with `ENOENT`. The app now `mkdir`s the parent (and ignores "already exists"), keeps `recursive: true` where the API documents it, sanitises file names so Zenodo titles with spaces and `]` cannot sneak a slash into the path, and falls back to `CapacitorHttp` + `writeFile` if `downloadFile` still fails. Toasts show the underlying error. Huge scans are downsampled to 3072 px on the long edge before display, to reduce WebView memory use. GPS now accepts a coarse-only grant and points you to system Settings if permission is denied.

## Features
* OpenStreetMap base map with an optional old-paper tint, plus GPS "my location".
* About **18,900 catalogued sheets** from five series, each placed by its footprint:
  * Survey of India **one-inch (1:63,360) / 1:50,000**, e.g. `78 B/6`: 14,398 files
  * Survey of India **half-inch (1:126,720)**, e.g. `78 B/NW`: 2,141 files
  * Survey of India **quarter-inch (1:253,440) / 1:250,000**, e.g. `78 B`: 1,917 files
  * Survey of India **1:1,000,000** "India and Adjacent Countries", e.g. `78`: 207 files
  * U.S. Army Map Service **India and Pakistan 1:250,000, Series U502 (1955–)**, e.g. `NG 45-7`: 304 files
* Tap the map to list every sheet at that point, grouped by source, then scale, then sheet number and year.
* Georeferenced overlay: a 4-corner projective warp (CSS `matrix3d`) cropped to the neatline. It has an opacity slider, a **swipe/compare** bar, and an **Align** mode where you drag the four corners and the result is saved per sheet.
* A full-screen zoomable image viewer for the whole scan, margins included.
* Search by place or railway station (16k GeoNames entries plus a hand-made list of historic DHR sites), by sheet number (`78 B/6`, `72N16`, `NG 45-7`) or by coordinates (`26.71, 88.43` or `26°42'N 88°26'E`).
* Offline: download a sheet to device storage, list and delete downloads, open them with no network, and download every sheet in the current view for one series.

## How sheets are placed
* **Survey of India ("India and Adjacent Countries" numbering).** A degree sheet such as `72` or `78` covers 4°×4°; the bounds are in `tools/ref/iac_degree_sheets.json`. Letters **A–P** are 1°×1° sheets counted *down* each column, then east (`A` is the NW sheet, `D` the SW one, `M` the NE one). Numbers **/1–/16** are 15′×15′ sheets in the same order. Half-inch sheets are the NE/NW/SE/SW 30′ quarters of a letter sheet. Checks: Kishanganj (26.10 N, 87.95 E) falls in `72 N` and `72 N/16`, and Siliguri (26.71 N, 88.43 E) in `78 B` and `78 B/6`.
* **AMS U502.** Each sheet is a 1°×1.5° cell of the International Map of the World grid, numbered 1–16 from the NW inside a 4°×6° cell. For example `NG 45-7` covers 26–27 N, 87–88.5 E.
* **Neatline.** Measured corners are bundled for the sheets used in the Kishanganj–Sevoke route study (`78 B/2–/6`, `72 N/16`, `72 N` 1943, `78 B` 1943) and for AMS `NG 45-7`. Every other sheet uses typical margins for its series, so expect errors of a few hundred metres until you use *Align*.

## Repository layout
```
www/                 the app (plain HTML/CSS/JS, no bundler)
  js/app.js          map, lists, overlay/warp, swipe, align, viewer, search, pages
  js/geo.js          homography, default neatlines, coordinate parsing
  js/store.js        downloads (Capacitor Filesystem on Android, IndexedDB in browsers), settings
  data/catalog.json  generated sheet catalogue (bundled)
  data/gazetteer.json generated places/stations (bundled)
  vendor/            Leaflet + Capacitor core (copied from node_modules by tools/copy_vendor.mjs)
android/             Capacitor 6 Android project (minSdk 26 = Android 8.0, target/compile 34)
tools/               catalogue, gazetteer, icon and APK build scripts; tools/ref = small reference data
test/e2e.mjs         headless Chromium test at a phone viewport (Playwright)
```

## Build

### Web app
```bash
npm ci
npm run vendor          # copy Leaflet + Capacitor core into www/vendor
npm run serve           # http://127.0.0.1:8777/index.html
```
Any static file server works. In a normal browser, the Survey of India scans load straight from Zenodo. UT Austin's AMS scans don't load in a browser (see *Known limitations*).

### Android APK
Requirements: Node 18+, JDK 17, Android SDK platform 34 and build-tools 34.
```bash
tools/setup_toolchain.sh      # optional: installs JDK 17 + SDK into ./toolchain (git-ignored)
npm ci
tools/build_apk.sh apk-out    # vendor copy → cap sync → gradle assembleDebug (+ assembleRelease if signing is set up)
```
For a signed release build, create `android/keystore.properties` (git-ignored, never commit it):
```
storeFile=/absolute/path/to/release.jks
storePassword=…
keyAlias=retroindiamaps
keyPassword=…
```
You can make a key with `keytool -genkeypair -keystore release.jks -alias retroindiamaps -keyalg RSA -keysize 2048 -validity 10000`.

### Refresh the catalogue
```bash
npm run catalog:fetch     # python3 tools/fetch_zenodo.py: index records + every linked file record → tools/zcache/
npm run catalog           # python3 tools/build_catalog.py → www/data/catalog.json
npm run catalog:refresh   # re-download everything from the Zenodo REST API, then rebuild
npm run gazetteer         # python3 tools/build_gazetteer.py (GeoNames dumps → www/data/gazetteer.json)
```
The Zenodo index records used are 14027144 (quarter-inch), 14027327 (half-inch), 14962418 (one-inch / 1:50k) and 14027364 (1:1M). Their descriptions link to the file records that hold the scans, and the fetcher pauses about 1 s between API calls to stay within the guest rate limit. The AMS list comes from `tools/ref/ams_catalog.json`, which was scraped from the PCL index page. To add measured neatline corners, edit `tools/ref/neatline_corners.json` (fractions of image width and height), or use `tools/measure_ams_neatline.py` for AMS scans.

### Test
```bash
npx playwright install chromium   # or set CHROME=/path/to/chrome
npm test                          # screenshots + results.json in test/screens/
```
The test checks catalogue loading, search, tap lists at Siliguri and Kishanganj, overlay corner placement, swipe, align, the viewer, download, offline reopening, and AMS behaviour. Set `LOCAL_SCANS=dir` to serve known scans from disk instead of Zenodo.

## Known limitations
* **UT Austin (AMS) and browsers.** maps.lib.utexas.edu shows an Anubis proof-of-work page to anything with a browser User-Agent, including the Android WebView. The APK therefore never loads scans in the WebView. It downloads them natively with an honest app User-Agent (`RetroIndiaMaps/1.0 …`), which the site serves, then displays the local file. In a plain browser build, AMS sheets can't be opened. The app says so; it does not try to get around the bot check.
* **Zenodo and browser User-Agents.** Zenodo sometimes refuses browser User-Agents from data-centre networks ("unusual traffic"), so the APK uses the same native-download path for its scans. Zenodo also sends no CORS headers, so the web build can show Zenodo scans but can't save them for offline use. Android has no such restriction.
* **Placement accuracy.** Sheets without measured corners use typical margins and can be off by a few hundred metres. Polyconic (Survey of India) and Transverse Mercator (AMS) sheets are drawn with a single projective warp, which adds small errors inside large sheets.
* **Offline base map.** OpenStreetMap tiles aren't downloaded in bulk because the tile policy forbids it. Offline, you see your downloaded sheets on a plain parchment background, plus any tiles the WebView has already cached.
* **Large scans.** Big scans (5,000–8,000 px, 3–40 MB) are drawn at full resolution, which can be slow on low-memory phones.
* **Gazetteer positions.** Historic-site positions such as Siliguri Road and Kishanganj City are approximate, and marked as such.

## Credits & licences
Code: **MIT** (see `LICENSE`). Map scans and data keep their own licences (see `NOTICE.md`): Survey of India scans by John Brown on Zenodo (CC BY 4.0), AMS sheets courtesy of the University of Texas Libraries, The University of Texas at Austin, the base map © OpenStreetMap contributors (ODbL), and places from GeoNames (CC BY 4.0).
