# Retro India Maps

An open-source Android app (and web app) that works as a **directory of old maps, places and railway stations of India**. Look up a town or station, see every colonial-era and mid-century survey sheet that covers it, read what Wikipedia says about it, and open the scans in a full-screen zoomable viewer or save them to the phone for offline use. It was built for railway history: finding defunct stations and abandoned branch lines such as the Darjeeling Himalayan Railway's Kishanganj branch and Teesta Valley line.

| Browse | Place page | Old sheets covering it | Historic DHR site |
|---|---|---|---|
| ![](docs/screens/02-browse-degree-sheet.jpg) | ![](docs/screens/03-place-siliguri.jpg) | ![](docs/screens/04-place-old-sheets.jpg) | ![](docs/screens/05-historic-dhr-site.jpg) |

| Sheet page | Zoomable viewer | Search | Historic stations |
|---|---|---|---|
| ![](docs/screens/06-sheet-page.jpg) | ![](docs/screens/07-viewer.jpg) | ![](docs/screens/08-search.jpg) | ![](docs/screens/09-historic-stations-list.jpg) |

## Changelog

### 1.1: a directory, not an overlay map
* **Removed** the georeferenced overlay, opacity slider, swipe/compare and Align mode, along with the neatline/corner measurements behind them. Sheets are no longer warped onto a map. Footprints are kept only to work out which sheets cover a place.
* **Browse** by collection → series and scale → degree sheet → sheet number (with edition years).
* **Places** (about 7,800 towns) grouped by state, then district, and **Stations** (about 8,600 GeoNames railway stations plus 23 historic DHR sites).
* **Search** across places, stations, sheet numbers, sheet names and coordinates.
* **Place/station page**: coordinates, a small plain OpenStreetMap locator map, a **Wikipedia** section (summary, picture, link; English, Bengali or Hindi) and every old sheet covering the place, grouped by source, scale and year.
* **Sheet page**: source, series, scale, year, licence, credit, original URL, places on the sheet, **View map** and **Save offline**.
* **Saved** list for sheets and places; a saved place keeps its Wikipedia summary and picture for offline use.
* Kept from 1.0.1: native download fixes and downsampling of huge scans (now to 4096 px on the long edge in the viewer).

### 1.0.1
Fix for `ENOENT` when opening a sheet on a real phone: `@capacitor/filesystem` 6.0.x `downloadFile` never creates parent folders, so the app now `mkdir`s first, sanitises file names, falls back to `CapacitorHttp` + `writeFile`, and shows the underlying error.

## Features
* About **18,900 catalogued sheets** from five series, each placed by its footprint:
  * Survey of India **one-inch (1:63,360) / 1:50,000**, e.g. `78 B/6`: 14,398 files
  * Survey of India **half-inch (1:126,720)**, e.g. `78 B/NW`: 2,141 files
  * Survey of India **quarter-inch (1:253,440) / 1:250,000**, e.g. `78 B`: 1,917 files
  * Survey of India **1:1,000,000** "India and Adjacent Countries", e.g. `78`: 207 files
  * U.S. Army Map Service **India and Pakistan 1:250,000, Series U502 (1955–)**, e.g. `NG 45-7`: 304 files
* Directory screens: Maps (browse), Places, Stations, Saved, About, plus Search and the place, sheet and viewer pages.
* Search by place or railway station, by sheet number (`78 B/6`, `72N16`, `NG 45-7`), by sheet name or by coordinates (`26.71, 88.43`). The **◎** button lists everything for your GPS position.
* Full-screen pinch-zoom viewer for the whole scan, margins included.
* Offline: save sheets to device storage (Capacitor Filesystem on Android, IndexedDB in a browser), reopen them with no network, delete them from Saved. Saved places keep their Wikipedia text.

## Wikipedia
* **Summary**: `https://<lang>.wikipedia.org/api/rest_v1/page/summary/<title>` (title, description, extract, thumbnail) and an "Open on Wikipedia" link. Both the REST and action APIs send CORS `*`, so the app calls them directly.
* **Which article?** (in order)
  1. Hand-written titles for the historic DHR sites (table below; every one is checked by `python3 tools/verify_wiki.py`).
  2. For towns: a Wikipedia **geosearch** around the coordinates (8 km); an article is accepted only when its title matches the place and its coordinates lie within 25 km. Wikipedia's geodata comes from Wikidata/Wikipedia, so this is a coordinate-based link, not a lookup through a GeoNames wikipedia id.
  3. Failing that, a search by name and state (towns) or `<name> railway station` (stations), under the same distance check (6 km for stations).
  4. Otherwise the page says there is no match and offers a Wikipedia search link. Disambiguation pages are never shown.
* **Bengali / Hindi**: the EN / বাং / हिं buttons follow the English article's interlanguage link; if there is no counterpart the English text is shown with a note.
* **Offline**: the last 80 summaries are cached on the device; saving a place pins its summary (and picture) so it stays. Without a cached copy the page says it is offline.
* Wikipedia text is © Wikipedia contributors, **CC BY-SA 4.0**.

### Hand-written links for the historic DHR sites
| Historic site | Wikipedia article(s) |
|---|---|
| Siliguri Road (DHR Teesta Valley junction, closed 1950) | [Darjeeling Himalayan Railway](https://en.wikipedia.org/wiki/Darjeeling_Himalayan_Railway), [Siliguri Town railway station](https://en.wikipedia.org/wiki/Siliguri_Town_railway_station), [Siliguri](https://en.wikipedia.org/wiki/Siliguri) |
| Kishanganj City (DHR, closed c.1950) | [Kishanganj railway station](https://en.wikipedia.org/wiki/Kishanganj_railway_station), [Darjeeling Himalayan Railway](https://en.wikipedia.org/wiki/Darjeeling_Himalayan_Railway), [Kishanganj](https://en.wikipedia.org/wiki/Kishanganj) |
| Venus More (Siliguri) | [Siliguri](https://en.wikipedia.org/wiki/Siliguri) |
| Sevoke / Sivok (Teesta Valley line) | [Sevoke](https://en.wikipedia.org/wiki/Sevoke), [Darjeeling Himalayan Railway](https://en.wikipedia.org/wiki/Darjeeling_Himalayan_Railway) |
| Panchanai R.S (1931 map) | *(no article exists, shows "no match")* |
| Matigara R.S (1931 map) | *(no article exists, shows "no match")* |
| Bagdogra R.S (1931 map) | [Bagdogra](https://en.wikipedia.org/wiki/Bagdogra) |
| Hatighisa R.S (1931 map) | *(no article exists, shows "no match")* |
| Naksalbari R.S (1932 map) | [Naxalbari railway station](https://en.wikipedia.org/wiki/Naxalbari_railway_station), [Naxalbari](https://en.wikipedia.org/wiki/Naxalbari) |
| Batasi R.S (1932 map) | [Batasi](https://en.wikipedia.org/wiki/Batasi) |
| Adhikari R.S (1932 map) | *(no article exists, shows "no match")* |
| Galgalia R.S (1932 map) | [Galgalia](https://en.wikipedia.org/wiki/Galgalia) |
| Piprithan R.S (1932 map) | *(no article exists, shows "no match")* |
| Thakurganj R.S (1932 map) | [Thakurganj railway station](https://en.wikipedia.org/wiki/Thakurganj_railway_station), [Thakurganj](https://en.wikipedia.org/wiki/Thakurganj) |
| Taiabpur R.S (1932 map) | *(no article exists, shows "no match")* |
| Pothia R.S (1932 map) | *(no article exists, shows "no match")* |
| Aluabari Road R.S (Islampur) (1932 map) | [Islampur, Uttar Dinajpur](https://en.wikipedia.org/wiki/Islampur,_Uttar_Dinajpur) |
| Gunjaria R.S (1931 map) | *(no article exists, shows "no match")* |
| Dhantola R.S (1931 map) | *(no article exists, shows "no match")* |
| Gaisal R.S (1931 map) | *(no article exists, shows "no match")* |
| Ikarchala R.S (1931 map) | *(no article exists, shows "no match")* |
| Panjipara R.S (1931 map) | *(no article exists, shows "no match")* |
| Kishanganj R.S (1938 map) | [Kishanganj railway station](https://en.wikipedia.org/wiki/Kishanganj_railway_station), [Darjeeling Himalayan Railway](https://en.wikipedia.org/wiki/Darjeeling_Himalayan_Railway) |

## How sheets are found
* **Survey of India ("India and Adjacent Countries" numbering).** A degree sheet such as `72` or `78` covers 4°×4°; the bounds are in `tools/ref/iac_degree_sheets.json`. Letters **A–P** are 1°×1° sheets counted *down* each column, then east (`A` is the NW sheet, `D` the SW one, `M` the NE one). Numbers **/1–/16** are 15′×15′ sheets in the same order. Half-inch sheets are the NE/NW/SE/SW 30′ quarters of a letter sheet. Checks: Kishanganj (26.10 N, 87.95 E) falls in `72 N` and `72 N/16`, and Siliguri (26.71 N, 88.43 E) in `78 B` and `78 B/6`.
* **AMS U502.** Each sheet is a 1°×1.5° cell of the International Map of the World grid, numbered 1–16 from the NW inside a 4°×6° cell. For example `NG 45-7` covers 26–27 N, 87–88.5 E.
* A place is "covered" when its coordinates fall inside the sheet footprint, so sheets can overlap a place near the edge by a few kilometres.

## Repository layout
```
www/                 the app (plain HTML/CSS/JS, no bundler)
  js/app.js          directory screens, router, viewer, search, saved, GPS
  js/data.js         in-memory directory: sheets, places, browse tree, search
  js/wiki.js         Wikipedia article matching, summaries, languages, cache logic
  js/geo.js          footprints, coordinate parsing, distance
  js/store.js        downloads (Filesystem on Android, IndexedDB in browsers), saved places, wiki cache
  js/image.js        downsampling for huge scans
  data/catalog.json  generated sheet catalogue (bundled)
  data/gazetteer.json generated places/stations with state and district (bundled)
  vendor/            Leaflet + Capacitor core (copied from node_modules by tools/copy_vendor.mjs)
android/             Capacitor 6 Android project (minSdk 26 = Android 8.0, target/compile 34)
tools/               catalogue, gazetteer, wiki-link check, icon and APK build scripts; tools/ref = small reference data
test/                unit, integrity and end-to-end tests; screens.mjs makes the README screenshots
```

## Build

### Web app
```bash
npm ci
npm run vendor          # copy Leaflet + Capacitor core into www/vendor
npm run serve           # http://127.0.0.1:8777/index.html
```
Any static file server works. In a normal browser the Survey of India scans load straight from Zenodo. UT Austin's AMS scans don't load in a browser (see *Known limitations*).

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

### Refresh the catalogue and gazetteer
```bash
npm run catalog:fetch     # python3 tools/fetch_zenodo.py: index records + every linked file record → tools/zcache/
npm run catalog           # python3 tools/build_catalog.py → www/data/catalog.json
npm run catalog:refresh   # re-download everything from the Zenodo REST API, then rebuild
npm run gazetteer         # python3 tools/build_gazetteer.py (GeoNames dumps incl. admin1/admin2 → www/data/gazetteer.json)
npm run wiki:verify       # python3 tools/verify_wiki.py: every hand-written Wikipedia title must return 200
```
The Zenodo index records used are 14027144 (quarter-inch), 14027327 (half-inch), 14962418 (one-inch / 1:50k) and 14027364 (1:1M). The fetcher pauses about 1 s between API calls to stay within the guest rate limit. The AMS list comes from `tools/ref/ams_catalog.json`, scraped from the PCL index page.

### Test
```bash
npx playwright install chromium   # or set CHROME=/path/to/chrome
npm test                          # unit + data + wiki (incl. one live Wikipedia call) + end-to-end
node test/screens.mjs docs/screens   # re-take the README screenshots (live Wikipedia and tiles; LOCAL_SCANS=dir to reuse scans)
```
`npm test` runs `test/native-fs.test.mjs` (Android download paths against a 6.0.x-behaviour mock), `test/data.test.mjs` (catalogue and gazetteer integrity, footprints, search), `test/wiki.test.mjs` (article matching with a mocked network, plus the real REST API) and `test/e2e.mjs` (headless Chromium at a phone viewport: browsing, places by state/district, stations, search, place and sheet pages, the viewer, saving, offline reload, language toggle, GPS, and one live Wikipedia check; `NO_LIVE=1` skips the live part).

## Known limitations
* **UT Austin (AMS) and browsers.** maps.lib.utexas.edu shows an Anubis proof-of-work page to anything with a browser User-Agent, including the Android WebView. The APK therefore never loads scans in the WebView. It downloads them natively with an honest app User-Agent (`RetroIndiaMaps/1.1 …`), which the site serves, then displays the local file. In a plain browser build, AMS sheets can't be opened. The app says so; it does not try to get around the bot check.
* **Zenodo and browser User-Agents.** Zenodo sometimes refuses browser User-Agents from data-centre networks, so the APK uses the same native-download path for its scans. Zenodo also sends no CORS headers, so the web build can show Zenodo scans but can't save them for offline use. Android has no such restriction.
* **Sheet footprints are approximate.** They come from sheet numbers, not from the printed neatlines, so a sheet may cover a few hundred metres more or less than listed.
* **Wikipedia matches are best-effort.** A town can get no article, or a neighbouring one; some DHR halts have no article at all.
* **Offline base map.** OpenStreetMap tiles aren't downloaded in bulk (tile policy), so the locator map is blank offline.
* **Large scans.** Big scans (5,000–8,000 px, 3–40 MB) are reduced to 4096 px for display; the saved file is untouched.
* **Gazetteer positions.** Historic-site positions such as Siliguri Road and Kishanganj City are approximate, and marked as such.

## Credits & licences
Code: **MIT** (see `LICENSE`). Map scans and data keep their own licences (see `NOTICE.md`): Survey of India scans by John Brown on Zenodo (CC BY 4.0), AMS sheets courtesy of the University of Texas Libraries, The University of Texas at Austin, the locator map © OpenStreetMap contributors (ODbL), places from GeoNames (CC BY 4.0), and article text and pictures from Wikipedia/Wikimedia Commons contributors (CC BY-SA 4.0 and each picture's own licence, linked from its Wikipedia page).
