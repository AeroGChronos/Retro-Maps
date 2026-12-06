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
* Locator-map tiles © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL, served by the OSM Foundation under its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) (no bulk prefetching; the app never pre-downloads tiles).
* `www/data/gazetteer.json`: [GeoNames](https://www.geonames.org/) (CC BY 4.0), towns ≥ 5,000 people for India, Pakistan, Bangladesh, Nepal, Bhutan, Sri Lanka, Myanmar and Afghanistan, plus railway stations (`RSTN`/`RSTP`/`RJCT`) for India, Bangladesh and Nepal, plus `tools/ref/historic_places.json` (hand-made, approximate).
* `tools/ref/iac_degree_sheets.json`: 4°×4° "India and Adjacent Countries" sheet bounds, derived from the KMZ published at <https://www.deeppradhan.heliohost.org/gis/map-numbering/iac.htm> and checked against known sheets.

## Wikipedia
Summaries, descriptions and thumbnails come live from the Wikipedia REST API (`en`, `bn`, `hi`) and are cached on the device. Text © Wikipedia contributors, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); each picture carries its own Wikimedia Commons licence, reachable from the linked article. The app shows the attribution and an "Open on Wikipedia" link with every summary, and credits each picture to Wikimedia Commons (with a link to the article, where the file's author and licence are listed). English Wikipedia also hosts some non-free images; the app does not check each picture's licence.

## Software shipped inside the APK
| Component | Licence | Notes |
|---|---|---|
| [Leaflet](https://leafletjs.com) 1.9.4 | BSD-2-Clause | `www/vendor/leaflet/LICENSE` |
| [Capacitor](https://capacitorjs.com) 6 core, Android runtime and the App, Filesystem and Geolocation plugins | MIT | `www/vendor/capacitor/LICENSE` |
| AndroidX libraries (appcompat, core, activity, fragment, lifecycle, webkit, splashscreen and others) | Apache-2.0 | <https://developer.android.com/jetpack/androidx> |
| Kotlin standard library and kotlinx.coroutines | Apache-2.0 | <https://kotlinlang.org> |
| Apache Cordova Android classes (bundled with Capacitor for plugin compatibility) | Apache-2.0 | <https://cordova.apache.org> |
| Google Play services Location (pulled in by `@capacitor/geolocation` 6) | Google proprietary terms (Android SDK / Play services terms) | Not open source. It makes the app non-free for F-Droid. It is used only for the "near me" button. |

Apache-2.0 licence text: <https://www.apache.org/licenses/LICENSE-2.0>. A full third-party list can be produced with `./gradlew :app:dependencies` and `npm ls --all` from a checkout.

## Software shipped inside the desktop apps (Linux and Windows)
| Component | Licence | Notes |
|---|---|---|
| [Electron](https://www.electronjs.org) 45 | MIT | `LICENSE.electron.txt` next to the program (`/opt/Retro India Maps/` for the .deb; inside the unpacked folder for the Windows .exe) |
| [Chromium](https://www.chromium.org) (inside Electron) and its third-party components (FFmpeg, ICU, libjpeg-turbo, FreeType, SwiftShader and others) | BSD-3-Clause and the licences listed in `LICENSES.chromium.html` | `LICENSES.chromium.html` next to the program |
| [Node.js](https://nodejs.org) (inside Electron, main process only) | MIT | Included in `LICENSES.chromium.html` |
| [Leaflet](https://leafletjs.com) 1.9.4 | BSD-2-Clause | `www/vendor/leaflet/LICENSE` inside `resources/app.asar` |

The desktop app contains no Google Play services and no Capacitor native code (only the unused Capacitor web core script that `www/index.html` loads). It was packaged with [electron-builder](https://www.electron.build) (MIT), which is not shipped. The Windows portable .exe is a self-extracting [NSIS](https://nsis.sourceforge.io) launcher (zlib/libpng licence) that unpacks the app to the temp folder and starts it.
