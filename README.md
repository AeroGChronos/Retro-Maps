# Retro India Maps

An open-source Android, Linux and Windows app (and web app) that works as a **directory of old maps, places and railway stations of India**. Look up a town or station, see every colonial-era and mid-century survey sheet that covers it, read what Wikipedia says about it, and open the scans in a full-screen zoomable viewer or save them to your phone or computer for offline use. It was built for railway history: finding defunct stations and abandoned branch lines such as the Darjeeling Himalayan Railway's Kishanganj branch and Teesta Valley line.

| Browse | Place page | Old sheets covering it | Historic DHR site |
|---|---|---|---|
| ![](docs/screens/02-browse-degree-sheet.jpg) | ![](docs/screens/03-place-siliguri.jpg) | ![](docs/screens/04-place-old-sheets.jpg) | ![](docs/screens/05-historic-dhr-site.jpg) |

| Sheet page | Zoomable viewer | Search | Historic stations |
|---|---|---|---|
| ![](docs/screens/06-sheet-page.jpg) | ![](docs/screens/07-viewer.jpg) | ![](docs/screens/08-search.jpg) | ![](docs/screens/09-historic-stations-list.jpg) |

## Verify the APK
Download only from the [Releases](https://github.com/AeroGChronos/Retro-Maps/releases) page. Every release is signed with the same key:

```
SHA-256 of the signing certificate:
01fb70f11c85f51395e79b32eb22579443562fb3abd6f7e518b8d98008e529af
```
Check it with `apksigner verify --print-certs RetroIndiaMaps-<version>.apk` (Android SDK build-tools) and compare the file with its `.sha256` from the release. If the certificate differs, don't install the file.

> **32-bit Android:** 1.3.3 is the last feature release for 32-bit Android devices. From now on, 32-bit Android will receive maintenance and bug-fix updates only. Future feature releases will target Desktop and Android ARM64 only.

## Linux desktop
The same app runs on Linux as a desktop program. Since 1.2.0 it is a small Rust program ([Tauri 2](https://tauri.app)) that shows the app in the system web view (WebKitGTK) instead of shipping its own copy of Chromium. Each [release](https://github.com/AeroGChronos/Retro-Maps/releases) has an **AppImage** (runs on most distributions with nothing to install) and a **.deb** (Debian, Ubuntu, Mint, Pop!_OS…), for x64 (`x86_64` / `amd64`) and 64-bit ARM (`arm64`).

| Home | Place page with Wikipedia | Saved sheet in the viewer |
|---|---|---|
| ![](docs/screens-linux/01-home.png) | ![](docs/screens-linux/02-place.png) | ![](docs/screens-linux/03-viewer.png) |

**.deb** (about 3 MB; uses the system's WebKitGTK)
```bash
sudo apt install ./RetroIndiaMaps-1.2.1-amd64.deb
```
It needs `libwebkit2gtk-4.1-0` (Ubuntu 22.04+, Debian 12+; apt installs it), puts the program in `/usr/bin/retro-india-maps`, adds *Retro India Maps* to the applications menu (Education) and can be removed with `sudo apt remove retro-india-maps`.

**AppImage** (about 80 MB, because it carries its own WebKitGTK)
```bash
chmod +x RetroIndiaMaps-1.2.1-x86_64.AppImage
./RetroIndiaMaps-1.2.1-x86_64.AppImage
```
* It is built on Ubuntu 24.04, so it needs a system at least that new (glibc 2.39: Ubuntu 24.04+, Debian 13+, Fedora 40+). On older systems use the .deb.
* AppImages need FUSE 2. Ubuntu 22.04 and later don't install it by default: `sudo apt install libfuse2` (on Ubuntu 24.04 the package is `libfuse2t64`). Or skip FUSE: `./RetroIndiaMaps-1.2.1-x86_64.AppImage --appimage-extract-and-run`.

**Check the download.** Compare `sha256sum <file>` with the release's `SHA256SUMS` file (`sha256sum -c SHA256SUMS --ignore-missing`). The Linux packages are not code-signed.

**How the desktop app differs from the Android app**
* Saved sheets go to `~/.local/share/com.aerogenin.retroindiamaps/sheets/` (the AppImage and the .deb share it), and their viewer tiles to `…/tiles/` (about the size of the scan again). Saved places, the Wikipedia cache and settings are in `…/webview/` in the same folder.
* The viewer loads only the tiles on screen, so even the biggest scans open at full resolution in little memory. WebKitGTK draws without accelerated compositing to save memory; if panning feels slow on your machine, start the app with `RETRO_INDIA_MAPS_GPU=1`.
* **Upgrading from 1.1.x (Electron):** the old data in `~/.config/Retro India Maps/` is not moved over. Save your sheets again (or copy the `.jpg` files from the old `sheets/` folder into the new one first; saving a sheet whose file is already there takes no download).
* Scans are downloaded by the app itself with its own User-Agent, as on Android, so UT Austin and Zenodo sheets both open and save. The app does not try to get past any bot check.
* **"Near me"** needs a location service, which most Linux desktops don't offer. When there's no position, the app says so and puts the cursor in the search box: type a town, station or coordinates (`26.71, 88.43`).
* Links (Wikipedia, sources, GitHub) open in your normal browser. Only `https://` links to the sites the app uses are allowed, and the app window never navigates away from the app.
* Zoom the viewer with the mouse wheel or a double-click. The window can be resized, and **Ctrl + / Ctrl −** zoom the whole interface.

## Windows (portable .exe)
One self-contained file: `RetroIndiaMaps-1.2.1-portable-x64.exe` from the [Releases](https://github.com/AeroGChronos/Retro-Maps/releases) page (`…-portable-arm64.exe` for Windows on ARM). There's no installer and you don't need admin rights. Double-click it, or keep it on a USB stick. Windows 10 and 11 are supported.

* **It uses Microsoft Edge WebView2**, which is part of Windows 10 (current updates) and Windows 11. If it is missing or turned off, the app says so and offers to open Microsoft's [WebView2 download page](https://developer.microsoft.com/microsoft-edge/webview2/) instead of failing silently.
* **SmartScreen warning.** The .exe isn't code-signed (no certificate is used), so Windows shows *"Windows protected your PC"* the first time. Click **More info**, then **Run anyway**. Check the file first with `certutil -hashfile RetroIndiaMaps-1.2.1-portable-x64.exe SHA256` (or PowerShell `Get-FileHash`) against the release's `SHA256SUMS`.
* **Where your data goes (portable mode).** If the folder holding the .exe can be written, the app keeps everything in a **`RetroIndiaMaps-data`** folder next to the .exe: saved sheets (`RetroIndiaMaps-data\sheets\`), and saved places, the Wikipedia cache and settings (`RetroIndiaMaps-data\webview\`). It creates the folder on first start. Copy the .exe together with that folder and your saved maps go with it, for example on a USB stick.
* If that folder can't be written (for example the .exe sits in `C:\Program Files` or on a read-only stick), the app falls back to `%APPDATA%\com.aerogenin.retroindiamaps\` instead. To force portable mode, make a `RetroIndiaMaps-data` folder next to the .exe in a place you can write to.
* **Upgrading from 1.1.x:** the scan files in `RetroIndiaMaps-data\sheets\` stay where they are, but the list of saved sheets and places was kept by the old Electron app. Save the sheets again; files that are already there are reused without downloading them again.
* It starts straight away (the 1.1.x portable .exe first unpacked itself to the temp folder).
* To remove it, delete the .exe and its `RetroIndiaMaps-data` folder (and `%APPDATA%\com.aerogenin.retroindiamaps` if it was used).
* Otherwise it behaves like the [Linux desktop app](#linux-desktop): same Content-Security-Policy and allowlists, links open in your browser, scans download with the app's own User-Agent. "Near me" may use Windows location if it's switched on (*Settings → Privacy & security → Location*). If there's no position, the app asks you to type a place.

## Copyright and privacy
* **Maps.** The "CC BY 4.0" label on the Survey of India scans is the scan uploader's. The underlying map may still be under Government of India / Survey of India copyright, especially sheets published **in 1966 or later** (the app flags these on their sheet page). The maps are for personal and research use; reuse is your own responsibility. Details in [`NOTICE.md`](NOTICE.md).
* **Privacy.** The app collects nothing. See [`PRIVACY.md`](PRIVACY.md) for the outside services it contacts and how location is used. Security reports: [`SECURITY.md`](SECURITY.md).

## Changelog

### 2.0.0-beta.3: Select, Reference Index, viewer controls and desktop fixes (final beta)
* This is the final beta before the 2.0 release.
* Removed the local AI models and the whole-sheet OCR Find. **Select** reads only the printed text inside a dragged box.
* **Map Reference Index:** searchable abbreviations, old and current place names, and map symbols.
* Recognized text links to India Rail Info and a web search with the district and state; sheets dated before 1947 also offer FIBIwiki (FIBIS) articles.
* **Focus** cycles between pinned locations, the searched location and your GPS position; directional buttons switch to neighboring sheets; **Measure** uses a pencil tool to draw lines and measure distance.
* Desktop mouse and keyboard controls with a shortcuts list (?), navigation tabs at the top of the left sidebar, and a **System** theme that follows Windows or Linux light/dark mode and accent color.
* New squircle app icon, adaptive on Android.
* Fixes: Linux startup crash; Linux overlay sheets breaking into misaligned blocks in Satellite view; desktop tiled viewer; sidebar contents disappearing after resizing; selection panel clearance; compact mobile viewer bars.
* Android versionCode 29, same signing key.

### 2.0.0-beta.2: auto-align, era switcher, compact viewer bars, pin export (beta)
* Combined/coastal sheets: relaxed printed-frame detection; Auto-align reads corner degree/minute figures; OCR search pinpoints use each sheet's saved alignment.
* Era switcher dropdown in the overlay viewer (keeps centre and zoom); compact viewer buttons; Export pins (GPX, KML, GeoJSON, with alignments).
* Overlay and sheet viewers redraw after layout so the map appears without a touch or drag.
* Android versionCode 13.

### 2.0.0-beta.1: themes, smart search groundwork, and crash-safe OCR foundation (beta)
* **Work in progress on `beta/2.0.0`** (1.3.3 remains the stable release for all users and the last feature release for 32-bit Android).
* Themes: Frutiger Aero Bright (default), Frutiger Aero Dark, High Contrast (Bright/Dark), and Android 12+ Material You dynamic colors (Frutiger Aero fallback on older Android and desktop).
* Keyless smart-search groundwork (Wikipedia, Wikidata, OSM Nominatim, DuckDuckGo Instant Answer fallback, deterministic sheet resolver).
* Crash-safe OCR index schema (SQLite + FTS5) and `.rimocr` portable index bundle validation.

### 1.3.3: Survey of India sheets on the modern map, fixes and a security audit
* **Every Survey of India sheet goes on the street map or satellite picture**, like the AMS sheets: one-inch / 1:50,000 (15′ sheets, e.g. `78 B/6`), half-inch (`78 B/NE`), quarter-inch (`78 B`), 1:1,000,000 (`78`), and the Survey of Pakistan reprints. The position comes from the sheet number (4° index sheet, 1° letter A–P down the columns from the north-west, 15′ sheet /1–/16 down the columns), so `78 B/6` is 26.5–26.75°N, 88.25–88.5°E. Older editions are converted from the Indian datum (Everest spheroid, polyconic) to WGS84 the same way as the AMS sheets; the 2012 Open Series Maps are already on WGS84 and are not shifted.
* **Border trim for SoI sheets:** the app finds the thin neatline inside the wide SoI collar (degree and minute figures, the thick printed frame, a deep legend below) and maps its 4 corners onto the sheet's block. A scan that was stretched more one way than the other is still placed correctly (the gap to the printed frame shows how much). If the border can't be found with confidence, the sheet is shown whole and **⌗ Corners** lets you tap the map's 4 corners; they are kept per sheet, and **Reset** forgets them. **Margin** also shows what is printed outside the border.
* Flicker, coordinates (one-inch sheets: about ±100 m before pins), finds, Google Earth KMZ, the GPS dot, pins and the street/satellite switch all work on SoI sheets. **On old sheet** on a place page now opens the most detailed sheet: one-inch first.
* OCR text search was removed (it was too heavy for phones). Esri imagery is deferred.
* **Fixes:** a thin top neatline lost on the 2,600 px working copy (78 B/5 1923 at Sevoke) made the sheet land about 2.8 km off; the app now looks again at up to 4,096 px, on the phone and (new) on the desktop tile pyramid. A sheet whose border cannot be found is remembered, so it is not searched twice on every open (a later finder version, or Reset after marking ⌗ Corners, looks again). On touch screens the coordinate readout, Copy, Open in…, 📌 and Go to use the drawn crosshair, not a point shifted by the tool bars or by the tap on the button. Damaged saved corners or pins are ignored instead of breaking the sheet.
* **Security audit:** the finds CSV no longer lets a name or note that starts with `=`, `+`, `-` or `@` run as a spreadsheet formula; KML/GPX drop characters XML does not allow; the Android app also refuses downloads from anything but https zenodo.org / maps.lib.utexas.edu (as the desktop already did) and keeps its data out of Android 12+ phone-to-phone transfer; the desktop refuses Windows device names (CON, NUL…) as export names; CI checkouts no longer keep the GitHub token. See SECURITY.md.

### 1.3.2 (beta): street map, coordinates, finds and Google Earth
* **OpenStreetMap street map** is now the default modern map under the old sheet (vector tiles from OpenFreeMap: free, no key, apps allowed; map data © OpenStreetMap contributors). International and disputed boundary lines are left out of the style; state boundaries stay. **Satellite** (EOxCloudless 2016) is one tap away. The small locator map on place pages uses the same street map; the app no longer uses `tile.openstreetmap.org`.
* **Tile cache:** street and satellite tiles that the map shows are kept in a bounded on-device cache (about 1,500 tiles, oldest dropped first), so panning back or reopening a sheet does not fetch them again. Nothing is pre-downloaded.
* **Flicker** (button or **F**): the old sheet blinks on and off every 0.6 s over the street map or the satellite picture, to spot what has vanished or moved.
* **Coordinates:** live WGS84 readout under the mouse (or at the centre crosshair on touch) with the accuracy range (the sheet's placement error: about ±300 m before pins, ±120 m with one or two pins, ±60 m with three or more). **Copy** as `lat, lon` to 6 decimals or as degrees-minutes-seconds, **Go to…** a typed position (decimal or DMS), and **Open in…** another map app (desktop: Google Maps in the browser; Android: any map app through a `geo:` link). Right-click (desktop) or long-press (touch) gives the same actions for any spot.
* **Place-name jump:** place and station pages have an **On old sheet** button that opens the covering AMS sheet over the modern map at that spot.
* **📌 Saved finds** with a name, a note, coordinates and accuracy, kept on the device; export all as **KML, KMZ, GPX or CSV**.
* **Open in Google Earth:** the placed sheet is saved as a KMZ GroundOverlay (with its exact corners) and opened with Google Earth Pro on the desktop, or sent to the Google Earth app on Android (with Share / save as a fallback). Nothing is uploaded.
* **◎ My location:** a "you are here" dot with its accuracy circle on the street map and on the old sheet, with the GPS and sheet errors combined in the readout. Android asks for precise location (approximate also works). The position never leaves the device.
* **Fixed (also in 1.3.1):** in the Linux **AppImage** the old sheet stayed invisible in the overlay (its bundled web view clipped the sheet away). The .deb, Windows and Android builds were not affected.
* **Text search (OCR) removed:** the on-device OCR ("Find text") was too heavy and often failed, so it was taken out completely (engine, models and WebAssembly allowance). The old text index kept by earlier builds is deleted once, to free its space. Place and station pages still have **On old sheet** to jump to a place on the sheet.

### 1.3.1 (beta): old sheets on satellite imagery; desktop layout for mouse and keyboard
* **🛰 On satellite** (every AMS 1:250,000 sheet, desktop and Android): the sheet is laid over today's Sentinel-2 satellite picture with no setup. Its position comes from the sheet number (the IMW grid block, e.g. `NG 45-7` = 26–27°N, 87–88.5°E); the app finds the printed neatline in the scan and trims the collar (frame, margin notes, legend) off; the sheet's polyconic projection on the Everest spheroid (Indian datum) is converted to WGS84 (NIMA's Indian-datum shift, a few hundred metres in Assam), and every 256 px piece of the scan is bent onto the Web-Mercator map, so the sheet follows the map to well under a pixel of the scan.
* One **opacity** slider, **Swipe** to compare with a sliding divider, and **📍 Pin a spot** to fine-tune: tap a place on the old map, then where it really is on the satellite picture. Two pins fix position, size and angle; three or more allow a slight skew (best fit). **Undo** and **Reset**; pins are kept per sheet on the device and no numbers are shown.
* Typical placement before any pins, measured against today's railway lines (OpenStreetMap) on five sheets: **about 150–350 m** in Assam and North Bengal (4–10 px of a 5,000 px scan, 0.6–1.4 mm on the paper sheet), under 40 m at Calicut. See "How sheets are placed".
* Imagery: **EOxCloudless 2016** by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016 & 2017), CC BY 4.0, credited on the map. The 2016 mosaic is the one EOX licenses for free use including commercial use with attribution; the newer mosaics are non-commercial only (CC BY-NC-SA), so screenshots and videos made with the overlay can be published freely with the credit.
* **Desktop layout.** Wide windows (1,100 px and more) show three panes: the list on the left, the sheet, viewer or place in the middle, and Wikipedia on the right; drag the dividers to resize them (double-click resets, arrow keys work on a focused divider). Narrow windows keep the single-column layout.
* **Mouse and keyboard:** denser lists, hover tooltips, right-click menus on list rows (open, view, on satellite, save or delete, copy), mouse-wheel zoom, focus rings, and shortcuts: **Ctrl+F** or **/** search, **↑ ↓** and **Enter** in lists, **+ / −** zoom, **Esc** back, **O** sheet on satellite (or show/hide the sheet there), **[ ]** opacity, **V** view the scan.
* **Touch and pen** get 44 px targets and gestures. The app switches live with the input you use (pointer/hover media queries plus Pointer Events), so a touchscreen laptop works both ways. Dark mode follows the system setting.
* The desktop app remembers its window size, position and maximised state (in `window.json` in the data folder; ignored if that screen is gone).
* The page may now load images from `tiles.maps.eox.at` (CSP `img-src` only, desktop and Android); nothing else changed in the app's permissions. Android versionCode 9, same signing key.
* **Memory (Linux x64 AppImage from CI, under Xvfb; total PSS / RSS of the app process tree, web-driver processes excluded). Same three AMS sheets (NG 45-1/2/3).**

  | | Idle (home screen) | 3 sheets saved and opened (third still open) | Third sheet on satellite | Viewer closed, back on home |
  |---|---:|---:|---:|---:|
  | 1.2.1 Tauri | 289 / 467 MiB | 314 / 500 MiB | (no overlay) | 308 / 495 MiB |
  | 1.3.1 beta Tauri, run 1 | 287 / 468 MiB | 318 / 507 MiB | 375 / 570 MiB | 363 / 557 MiB |
  | 1.3.1 beta Tauri, run 2 | 292 / 471 MiB | 311 / 499 MiB | 367 / 561 MiB | 354 / 549 MiB |

  Idle and the plain viewer are unchanged; the overlay adds about 55 MiB (the bent scan tiles and the satellite tiles), and about 45 MiB of that stays after going back home.

### 1.2.1: Linux desktop memory fix (tiled viewer)
* **The desktop viewer now shows scans as tiles.** When a sheet is saved (or first opened), the Rust side cuts it once into a zoom pyramid of 256 px JPEG tiles under `tiles/` in the data folder, and the viewer loads only the tiles on screen. The web view never decodes a whole scan any more, and big scans are shown at **full resolution** instead of being reduced to 4096 px. Sheets saved with 1.2.0 are tiled the first time they are opened (a few seconds for a large scan); deleting a sheet deletes its tiles.
* **Memory on Linux** (AppImage, three large AMS scans opened one after another): **about 320 MiB instead of 1,610 MiB** in 1.2.0 and 557 MiB in the Electron-based 1.1.3, and it no longer grows with each scan or stays high after closing the viewer. Measured with `tools/measure_ram.mjs`; details in the release notes.
* Linux: WebKitGTK is told to keep small memory caches (document-viewer cache model) and to draw without accelerated compositing, which only held large graphics buffers for this flat page. Set `RETRO_INDIA_MAPS_GPU=1` to get WebKitGTK's default back.
* The app process hands memory used for tiling back to the system straight away (glibc `malloc_trim`), and the desktop app no longer reads each saved scan back into the web view to check it (the Rust side already checks that it is a complete JPEG).
* The page can now call five Rust commands (the new one, `tiles`, returns a scan's tile pyramid); tiles are served only from validated `/tiles/<sheets|view>/<name>/<z>/<x>_<y>.jpg` paths. New Rust and end-to-end tests cover tiling, lazy tiling of older saves and deletion.
* Android and the web app are unchanged (the APK is rebuilt for the version number: versionCode 8, same signing key).

### 1.2.0: desktop app rewritten in Rust (Tauri 2), audits in CI
* **The Linux and Windows apps are now Tauri 2 programs** (a ~6 MB Rust binary plus the system web view: WebKitGTK on Linux, Edge WebView2 on Windows) instead of Electron. The .deb drops from 101 MB to about 3 MB and the Windows .exe from 104 MB to a few MB; the AppImage still carries WebKitGTK, so it only drops from 125 MB to about 90 MB. Sizes and memory measurements are in the release notes.
* Same features as 1.1.3: the map and wiki directory, English/Bengali/Hindi Wikipedia, sheet downloads by the app itself with its own User-Agent (no bot-check bypassing), the offline view cache and saved sheets, and the Windows portable `RetroIndiaMaps-data` folder.
* Security: the page can call exactly four Rust commands (download, stat, remove, file_url), granted only to the main window through a Tauri capability; every call checks the caller and its arguments again (https download hosts, file names, folders). No shell, file-system or HTTP plugins, no eval (the same strict CSP is set in `tauri.conf.json` and the page), frozen JavaScript prototypes, navigation and new windows blocked, the webview's own downloads refused, and permission requests other than location denied. Redirects are followed only to the two scan hosts. TLS is rustls on Linux and the Windows system TLS (Schannel) on Windows; no OpenSSL.
* Windows: a missing WebView2 runtime gets a clear message and a link to Microsoft's download page.
* Data folders changed (see [Linux](#linux-desktop) and [Windows](#windows-portable-exe)); 1.1.x saved-sheet lists are not migrated.
* **Audits** (all free tools, all in CI): `cargo clippy -D warnings`, `cargo audit` (RustSec), `cargo deny` (advisories, licences, bans, sources), `npm audit`, OSV-Scanner, Semgrep OSS and GitHub CodeQL (JavaScript, Rust, GitHub Actions). GitHub Actions are pinned to commit SHAs. Accepted findings are listed with reasons in [`SECURITY.md`](SECURITY.md) and `osv-scanner.toml`.
* Tests: Rust unit tests for the validation rules (`cargo test`), `test/desktop-policy.test.mjs` (the JS bridge, the store adapter, the Tauri configuration and capabilities), and `test/desktop.e2e.mjs`, which drives the real app (tauri-driver + WebKitWebDriver on Linux, WebView2 over CDP on Windows). CI builds and tests Linux x64 and arm64 natively and Windows x64, cross-builds Windows arm64, and smoke-tests the packaged AppImage and .exe.
* Electron and electron-builder are gone from the project.
* Android: no functional change (versionCode 7, same signing key).

### 1.1.3: Windows portable app
* **New: Windows portable build.** One self-contained `.exe` for x64 (and arm64), no installer and no admin rights, built with electron-builder's `portable` target. It has the same code, icon, version information, security settings, Electron fuses and https allowlists as the Linux app. See [Windows](#windows-portable-exe).
* **Portable data:** saved sheets and settings go to `RetroIndiaMaps-data` next to the .exe when that folder can be written, so the app works from a USB stick; otherwise to `%APPDATA%\Retro India Maps`.
* The desktop User-Agent now names the platform (`Windows` or `Linux`).
* CI has a `windows-latest` job: unit tests, the Electron end-to-end test, the portable build, and a smoke test of the packaged .exe (browse, live Wikipedia, save a real scan into the portable folder, viewer).
* Android: no functional change (versionCode 6, same signing key). Linux: no functional change.

### 1.1.2: Linux desktop app
* **New: Linux desktop build** (Electron 45) as an AppImage and a .deb for x64 and arm64, with an app icon and a menu entry (Education; Geography). It runs the same `www/` app. See [Linux desktop](#linux-desktop).
* Desktop versions of what the Android plugins do: the main process downloads scans from UT Austin and Zenodo with the app's own User-Agent, saves them to `~/.config/Retro India Maps/sheets/`, and applies the same checks (complete JPEG, at least 100 KB, no partial files). Big scans are reduced for display as on Android. "Near me" falls back to "type a place" when there's no location service, and links open in the system browser through an https-only allowlist.
* Desktop security: context isolation and the Chromium sandbox on, no Node.js in the page, a small preload API whose every call is checked again in the main process (download hosts, file names, folders, sender), the same Content-Security-Policy (also sent as a header), navigation and new windows blocked, permission requests other than location refused, and Electron fuses that stop the binary being run as Node.js.
* Android: no functional change. versionCode 5, same signing key.
* Tests: `test/desktop-policy.test.mjs` (allowlists, path checks, the store.js desktop adapter, Electron settings) and `test/desktop.e2e.mjs` (the real app under Xvfb: launch, browse, search, a place page with Wikipedia, saving a sheet from a fixture server, refusing a bot-check page, offline restart, external-link blocking). CI builds the Linux packages as artifacts.

### 1.1.1: security and robustness fixes (from a code audit)
* **Security.** Added a Content-Security-Policy and removed the inline event handler; only `https:` links are rendered; the Wikipedia language is checked against `en`/`bn`/`hi`; Android cloud backup is off, cleartext traffic is explicitly off, and the FileProvider no longer shares all of external storage.
* **Privacy.** "Near me" now asks for *approximate* location only (precise location is no longer requested on Android 12+), does not store the fix and rounds it to about 1 km. `ACCESS_NETWORK_STATE` is gone. New [`PRIVACY.md`](PRIVACY.md) and an About-page privacy note. The User-Agent now includes the repository URL.
* **Big scans.** The size check now reads up to 4 MB of header (a 64 KB window missed JPEGs with large embedded metadata), and on Android a scan that cannot be sized or shrunk is refused instead of being decoded at full size, which could crash the WebView.
* **Downloads.** A saved file must be a complete JPEG (HTML block pages and truncated files are rejected and removed); a full device no longer leaves an unlisted file behind; two taps on one sheet share one download.
* **Wikipedia.** Requests time out after 12 s with an error message; a slow answer can no longer overwrite a newer language choice; pictures carry a Wikimedia Commons credit and are removed from offline storage when a place is un-saved.
* **Licensing.** Sheets dated 1966 or later show a copyright note; `NOTICE.md` now lists the Apache-2.0 libraries and Google Play services in the APK. The LICENSE holder is now "AeroGChronos and Retro India Maps contributors".
* **Data.** One sheet with a typo in its Zenodo file name (`(9179)`) no longer gets the year 9179.
* **Housekeeping.** Removed dead code, the unused google-services plugin and the Capacitor template tests that asserted the wrong package; one version constant checked by a test; `SECURITY.md`; GitHub Actions CI; larger `.gitignore`.
* **Not changed yet (planned for 1.2).** The Capacitor 6 / Android target SDK 34 platform. Google Play now requires target API 36, so the move to Capacitor 8 or 9 is needed before any Play Store listing; sideloaded APKs are unaffected. Also pending: R8 shrinking, keyboard/TalkBack access to list rows, search debouncing, download cancel and a tiled viewer for full-resolution zoom.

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
* **AMS sheets on satellite imagery** (1.3.1 beta): placed automatically, collar trimmed, opacity, swipe and pins (see below).
* **Survey of India sheets on the modern map** (1.3.3): one-inch, half-inch, quarter-inch and 1:1M sheets, placed from their sheet number, border trimmed, or 4 corners tapped by hand.
* Desktop: three-pane layout on wide windows, keyboard shortcuts, right-click menus; touch and pen get bigger targets.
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

## How sheets are placed on satellite imagery (AMS)
* **Block:** from the sheet number (above). The catalogue footprints agree with the grid for all 273 AMS map faces (checked by `test/georef.test.mjs`).
* **Neatline:** a copy of the scan about 2,500 px wide is searched near each edge for long, straight, dark lines (neutral ink only, so the blue grid and brown contours don't count). Among the candidates, the app picks the four whose rectangle has the sheet's expected shape (±1.5%, paper shrinks a little), preferring lines with the map inside and bare collar outside, then the innermost. Found corners are kept per sheet. If none fits, the whole scan is placed and the app says so (pins then line it up).
* **Projection and datum:** AMS U502 sheets are polyconic on the Everest spheroid, Indian datum. The four neatline corners and the polyconic graticule define a homography; scan pixels are turned into Indian-datum latitude/longitude and shifted to WGS84 with the standard Molodensky formulas and NIMA's "Indian (India, Nepal)" parameters (dX 295, dY 736, dZ 257 m).
* **Accuracy check** (1.3.1, OpenStreetMap railways projected onto the scans and matched with the printed line): Kishanganj 230 m, Karimganj 150 m, Badarpur 310 m, Lumding 335 m, Diphu 330 m, Calicut under 40 m. Without the datum shift the east–west error grows by 150–400 m. The remaining error is mostly north–south in the north-east, from the old survey itself, and is what the pins are for. (Siliguri shows about 840 m, but its railways were rebuilt since 1955.)
* **Imagery:** EOxCloudless 2016 (Sentinel-2 cloudless mosaic), `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/…`, CC BY 4.0; about 10 m pixels, so the app zooms in to level 18 by enlarging level-15 tiles.

## Repository layout
```
www/                 the app (plain HTML/CSS/JS, no bundler)
  js/app.js          directory screens, router, viewer, search, saved, GPS
  js/data.js         in-memory directory: sheets, places, browse tree, search
  js/wiki.js         Wikipedia article matching, summaries, languages, cache logic
  js/geo.js          footprints, coordinate parsing, distance
  js/store.js        downloads (Filesystem on Android, the Rust side on the desktop, IndexedDB in browsers), saved places, wiki cache
  js/desktop.js      the desktop bridge (RIM_DESKTOP) over Tauri's invoke; does nothing on Android and the web
  js/image.js        downsampling for huge scans
  data/catalog.json  generated sheet catalogue (bundled)
  data/gazetteer.json generated places/stations with state and district (bundled)
  vendor/            Leaflet + Capacitor core (copied from node_modules by tools/copy_vendor.mjs)
desktop/             desktop app for Linux and Windows (Tauri 2, Rust): src/main.rs (window, commands, rimfile: protocol),
                     src/policy.rs (allowlists and checks, unit-tested), src/download.rs, capabilities/, tauri.conf.json, deny.toml, icons
android/             Capacitor 6 Android project (minSdk 26 = Android 8.0, target/compile 34)
tools/               catalogue, gazetteer, wiki-link check, icon and APK build scripts; tools/ref = small reference data
test/                unit, integrity and end-to-end tests; screens.mjs makes the README screenshots
.github/workflows/   CI: unit tests, browser tests, audits, Linux x64/arm64 and Windows x64/arm64 desktop builds and tests; CodeQL
PRIVACY.md  SECURITY.md  NOTICE.md  LICENSE  osv-scanner.toml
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

### Desktop: Linux (AppImage, .deb) and Windows (portable .exe)
Requirements: Node 18+, a current stable Rust (`rustup`), and on Linux the WebKitGTK development packages:
`sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev patchelf file` (plus `webkit2gtk-driver xvfb` and `cargo install tauri-driver` for the desktop tests). Windows needs the MSVC build tools; WebView2 is already there.
```bash
npm ci
npm run desktop               # run the app from the checkout (tauri dev)
npm run desktop:build         # Linux: desktop/target/release/bundle/{appimage,deb}/
npm run desktop:build:win     # Windows: desktop/target/release/retro-india-maps.exe (the portable .exe)
npx tauri build --no-bundle --target aarch64-pc-windows-msvc   # Windows on ARM (after rustup target add aarch64-pc-windows-msvc)
npm run test:rust             # Rust unit tests
```
The app is built from `www/` unchanged and takes its version from `package.json`, so Android and desktop always carry the same version. To smoke-test a packaged build (launch, browse, live Wikipedia, save a real scan, viewer, screenshots): `xvfb-run -a node tools/packaged_smoke.mjs <file>.AppImage out-dir`, or on Windows `node tools\packaged_smoke.mjs <file>-portable-x64.exe out-dir`. `tools/measure_ram.mjs` measures memory use on Linux. Icons are made from `tools/icon-1024.png` with `npm run desktop:icons`.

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
npm test                          # unit + data + wiki (incl. live Wikipedia calls) + image + version + end-to-end
NO_LIVE=1 npm run test:unit       # offline: skips the live Wikipedia checks
node test/screens.mjs docs/screens   # re-take the README screenshots (live Wikipedia and tiles; LOCAL_SCANS=dir to reuse scans)
cargo build --manifest-path desktop/Cargo.toml && xvfb-run -a npm run test:desktop   # desktop: bridge/config checks + the real app end to end (NO_LIVE=1 skips live Wikipedia)
```
`npm test` runs `test/native-fs.test.mjs` (Android download paths against a 6.0.x-behaviour mock, including the JPEG check), `test/image.test.mjs` (size reading and downscaling, including big-metadata JPEGs), `test/version.test.mjs` (one version everywhere, manifest settings), `test/data.test.mjs` (catalogue and gazetteer integrity, footprints, search), `test/wiki.test.mjs` (article matching with a mocked network, plus the real REST API) and `test/e2e.mjs` (headless Chromium at a phone viewport: browsing, places by state/district, stations, search, place and sheet pages, the viewer, saving, offline reload, language toggle, GPS, and one live Wikipedia check; `NO_LIVE=1` skips the live part). `npm test` also runs `test/desktop-policy.test.mjs`. `test/desktop.e2e.mjs` drives a debug build of the real desktop app (tauri-driver and WebKitWebDriver under Xvfb on Linux, WebView2's DevTools port on Windows), and `cargo test` runs the Rust unit tests.

## Known limitations
* **UT Austin (AMS) and browsers.** maps.lib.utexas.edu shows an Anubis proof-of-work page to anything with a browser User-Agent, including the Android WebView. The APK therefore never loads scans in the WebView. It downloads them natively with an honest app User-Agent (`RetroIndiaMaps/<version> (…; +https://github.com/AeroGChronos/Retro-Maps)`), which the site serves, then displays the local file. In a plain browser build, AMS sheets can't be opened. The app says so; it does not try to get around the bot check.
* **Zenodo and browser User-Agents.** Zenodo sometimes refuses browser User-Agents from data-centre networks, so the APK uses the same native-download path for its scans. Zenodo also sends no CORS headers, so the web build can show Zenodo scans but can't save them for offline use. Android has no such restriction.
* **Sheet footprints are approximate.** They come from sheet numbers, not from the printed neatlines, so a sheet may cover a few hundred metres more or less than listed.
* **Overlay (beta).** AMS sheets are typically 150–350 m off in the north-east before pins. Survey of India one-inch sheets tested in Siliguri and the Barak Valley were within about 20–80 m of OpenStreetMap railways; half- and quarter-inch sheets within about 50–150 m. On some scans the border is not found (a neatline overprinted by a coloured grid, heavily ruled sheets, some 1:1M sheets): mark the 4 corners. A few joined sheets ("78 A/4 + M/16") with odd catalogue footprints are not offered. The satellite picture is from 2016–2017 and needs a connection (it isn't saved for offline use).
* **Wikipedia matches are best-effort.** A town can get no article, or a neighbouring one; some DHR halts have no article at all.
* **Offline base map.** OpenStreetMap tiles aren't downloaded in bulk (tile policy), so the locator map is blank offline.
* **Large scans.** On Android and in the web app, big scans (5,000–8,000 px, up to about 30 MB) are reduced to 4096 px for display; the saved file is untouched, and on Android a scan whose size can't be read is refused rather than risked. The desktop app shows them at full size as tiles; the tiles take about as much disk space as the scan itself.
* **Location on Linux.** Most Linux desktops have no location service for the web view, so "near me" usually asks you to type a place instead.
* **Linux web view sandbox.** WebKitGTK's own process sandbox (bubblewrap) is not switched on by Tauri, so on Linux the web content process is not OS-sandboxed the way Chromium's renderer was in 1.1.x. The page only ever loads the app's own bundled files under a strict CSP and can call only the four checked commands. WebView2 on Windows keeps Chromium's sandbox.
* **Gazetteer positions.** Historic-site positions such as Siliguri Road and Kishanganj City are approximate, and marked as such.

## Credits & licences
Code: **MIT** (see `LICENSE`). Map scans and data keep their own licences (see `NOTICE.md`): Survey of India scans by John Brown on Zenodo (CC BY 4.0), AMS sheets courtesy of the University of Texas Libraries, The University of Texas at Austin, the locator map © OpenStreetMap contributors (ODbL), places from GeoNames (CC BY 4.0), and article text and pictures from Wikipedia/Wikimedia Commons contributors (CC BY-SA 4.0 and each picture's own licence, linked from its Wikipedia page).
