# Third-party data and software

The MIT licence in `LICENSE` covers this project's own code. Everything below keeps its own terms.

## Copyright caveat for Survey of India sheets (read this first)
The "CC BY 4.0" label on the Survey of India scans is the **scan uploader's** (John Brown's) label. The underlying map is a Survey of India / Government of India work, and sheets published **in 1966 or later** (about 8,300 of the roughly 19,000 catalogued sheets) may still be under Government of India / Survey of India copyright, whatever the label says. This app only links to the files and fetches them to the user's own device on request; it does not host or re-distribute them. They are offered for **personal and research use**. Reusing, republishing or redistributing any map is **your own responsibility**; check the rights before you do. Earlier sheets are generally old enough to be out of copyright, but that is not legal advice. The app shows this note on the sheet page of every sheet dated 1966 or later, and on its About page.

## Map scans (not bundled — fetched from the holders on demand)
| Source | Holder | Licence / terms |
|---|---|---|
| Survey of India quarter-inch, half-inch, one-inch and 1:1M sheets | Scans published on Zenodo by **John Brown**, community [`classicsouthasiamaps`](https://zenodo.org/communities/classicsouthasiamaps/) | **CC BY 4.0 as labelled by the uploader** (see the copyright caveat above for sheets from 1966 on). Credit: "Survey of India map, scan by John Brown, Zenodo (CC BY 4.0)" plus the record DOI |
| U.S. Army Map Service *India and Pakistan 1:250,000*, Series U502 (1955–) | [Perry-Castañeda Library Map Collection](https://maps.lib.utexas.edu/maps/ams/india/), University of Texas at Austin | U.S. Government work (public domain). PCL asks for the credit "Courtesy of the University of Texas Libraries, The University of Texas at Austin." |

`www/data/catalog.json` contains only metadata (file names, sizes, links, computed footprints) taken from those collections' public listings and the Zenodo REST API.

## Base map and places
* Satellite imagery (overlay view): **EOxCloudless 2016** https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Shown from EOX's public WMTS; not bundled.
* Street map (1.3.2, the default modern base map under the old sheet, and the small locator map): map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL, drawn from vector tiles by [OpenFreeMap](https://openfreemap.org) (free, no key; © [OpenMapTiles](https://openmaptiles.org)). International and disputed boundaries are removed from the style. Only the tiles in view are fetched; the app never pre-downloads an area. The app no longer uses `tile.openstreetmap.org`.
* `www/data/gazetteer.json`: [GeoNames](https://www.geonames.org/) (CC BY 4.0), towns ≥ 5,000 people for India, Pakistan, Bangladesh, Nepal, Bhutan, Sri Lanka, Myanmar and Afghanistan, plus railway stations (`RSTN`/`RSTP`/`RJCT`) for India, Bangladesh and Nepal, plus `tools/ref/historic_places.json` (hand-made, approximate).
* `tools/ref/iac_degree_sheets.json`: 4°×4° "India and Adjacent Countries" sheet bounds, derived from the KMZ published at <https://www.deeppradhan.heliohost.org/gis/map-numbering/iac.htm> and checked against known sheets.

## Wikipedia
Summaries, descriptions and thumbnails come live from the Wikipedia REST API (`en`, `bn`, `hi`) and are cached on the device. Text © Wikipedia contributors, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); each picture carries its own Wikimedia Commons licence, reachable from the linked article. The app shows the attribution and an "Open on Wikipedia" link with every summary, and credits each picture to Wikimedia Commons (with a link to the article, where the file's author and licence are listed). English Wikipedia also hosts some non-free images; the app does not check each picture's licence.

## Software shipped inside the APK
| Component | Licence | Notes |
|---|---|---|
| [Leaflet](https://leafletjs.com) 1.9.4 | BSD-2-Clause | `www/vendor/leaflet/LICENSE` |
| [MapLibre GL JS](https://maplibre.org) 5.24.1 (CSP build) and [@maplibre/maplibre-gl-leaflet](https://github.com/maplibre/maplibre-gl-leaflet) 0.1.4 | BSD-3-Clause / ISC | `www/vendor/maplibre/LICENSE`, `www/vendor/maplibre/LICENSE-leaflet-maplibre-gl` |
| [ONNX Runtime Web](https://onnxruntime.ai) (WASM, SIMD) and [eSearch-OCR](https://github.com/xushengfeng/eSearch-OCR) 8.5.2 with PaddleOCR PP-OCRv3 detection and recognition models | MIT / Apache-2.0 | On-device text search of map labels; `www/vendor/ocr/LICENSE-*` and `www/vendor/ocr/README.md`. ONNX Runtime Web 1.31.1 (MIT); models Apache-2.0. The models run only on the device. |
| [Capacitor](https://capacitorjs.com) 6 core, Android runtime and the App, Filesystem and Geolocation plugins | MIT | `www/vendor/capacitor/LICENSE` |
| AndroidX libraries (appcompat, core, activity, fragment, lifecycle, webkit, splashscreen and others) | Apache-2.0 | <https://developer.android.com/jetpack/androidx> |
| Kotlin standard library and kotlinx.coroutines | Apache-2.0 | <https://kotlinlang.org> |
| Apache Cordova Android classes (bundled with Capacitor for plugin compatibility) | Apache-2.0 | <https://cordova.apache.org> |
| Google Play services Location (pulled in by `@capacitor/geolocation` 6) | Google proprietary terms (Android SDK / Play services terms) | Not open source. It makes the app non-free for F-Droid. It is used only for the "near me" button. |

Apache-2.0 licence text: <https://www.apache.org/licenses/LICENSE-2.0>. A full third-party list can be produced with `./gradlew :app:dependencies` and `npm ls --all` from a checkout.

## Software shipped inside the desktop apps (Linux and Windows)
| Component | Licence | Notes |
|---|---|---|
| [Tauri](https://tauri.app) 2 (`tauri`, `wry`, `tao` and the other crates compiled into `retro-india-maps`) | MIT or Apache-2.0 | <https://github.com/tauri-apps/tauri> |
| Other Rust crates compiled into the program (reqwest, hyper, rustls, ring, tokio, serde, url, open, zune-jpeg and jpeg-encoder for the viewer tiles, the gtk-rs and windows-rs bindings and their dependencies) | MIT, Apache-2.0, BSD-3-Clause, ISC, Zlib, Unicode-3.0, IJG (jpeg-encoder: *this software is based in part on the work of the Independent JPEG Group*), MPL-2.0 (Servo's `cssparser`/`selectors`, unmodified; source on crates.io) | `cargo deny --manifest-path desktop/Cargo.toml list` prints every crate and its licence; `desktop/deny.toml` allows only these licences |
| [WebKitGTK](https://webkitgtk.org) and GTK 3 (Linux) | LGPL-2.1-or-later and BSD-2-Clause (WebKit) | Used from the system by the .deb. The AppImage carries the Ubuntu 24.04 builds of these and their dependencies, unmodified; their sources are in the Ubuntu archive (`apt source webkit2gtk gtk+3.0`). |
| [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) (Windows) | Microsoft software licence terms | Part of Windows; not shipped in the .exe. The small WebView2 loader is linked in through the `webview2-com` crate (MIT). |
| [Leaflet](https://leafletjs.com) 1.9.4 | BSD-2-Clause | `www/vendor/leaflet/LICENSE`, embedded in the program |
| [MapLibre GL JS](https://maplibre.org) 5.24.1 (CSP build) and [@maplibre/maplibre-gl-leaflet](https://github.com/maplibre/maplibre-gl-leaflet) 0.1.4 | BSD-3-Clause / ISC | `www/vendor/maplibre/LICENSE`, `www/vendor/maplibre/LICENSE-leaflet-maplibre-gl` |
| [ONNX Runtime Web](https://onnxruntime.ai) (WASM, SIMD) and [eSearch-OCR](https://github.com/xushengfeng/eSearch-OCR) 8.5.2 with PaddleOCR PP-OCRv3 detection and recognition models | MIT / Apache-2.0 | On-device text search of map labels; `www/vendor/ocr/LICENSE-*` and `www/vendor/ocr/README.md`. ONNX Runtime Web 1.31.1 (MIT); models Apache-2.0. The models run only on the device. |

The desktop app contains no Google Play services, no Electron, Chromium or Node.js, and no Capacitor native code (only the unused Capacitor web core script that `www/index.html` loads). It is built with the [Tauri CLI](https://github.com/tauri-apps/tauri) (MIT/Apache-2.0), which is not shipped. The Windows portable .exe is the program itself (no self-extracting launcher).
