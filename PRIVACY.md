# Privacy

**Retro India Maps collects nothing.** There are no accounts, no analytics, no advertising and no crash-reporting libraries, and the developer runs no server that the app talks to. This document says what the app does on your device and which outside services it contacts.

## On your device
* **Saved sheets, saved places and cached Wikipedia text** are stored in the app's private storage on your phone. They never leave it. Uninstalling the app deletes them. Android's cloud backup is switched off for the app (`allowBackup="false"`).
* **Location** (optional, only when you tap the ◎ "near me" button): the app asks for *approximate* location only. It uses the position once, on the device, to find the old sheets and places that cover it. It is **not stored and not sent anywhere**; only a position rounded to about 1 km appears in the page address inside the app while you look at the result. Android 8–11 shows its single "Location" permission; from Android 12 you get the approximate-location prompt.
* **"My location" GPS dot** (1.3.2, optional, only after you tap ◎ My location on the old-sheet map and allow it): the position is watched on the device to draw a "you are here" dot with its accuracy circle. On Android this asks for *precise* location (you can still choose approximate). The position is **never stored and never sent anywhere** by the app; it stops when you leave the map or tap the button again. As with any map, the street-map or satellite tiles for the area on screen are fetched from the tile servers below, so if you look at the map around your own position those servers see requests for that area.
* **Saved finds, OCR text index and exports** (1.3.2): finds (name, note, coordinates) and the text read from a sheet are stored only on the device. Exports (KML, KMZ, GPX, CSV, and the "Open in Google Earth" KMZ) are written to the app's `exports` folder on your computer, or on Android to the app's storage and then handed to an app you pick. Nothing is uploaded by the app. The text search runs entirely on the device (no OCR service is contacted).

* **Linux desktop app:** saved sheets (and the viewer tiles made from them), saved places and cached text are kept under `~/.local/share/com.aerogenin.retroindiamaps/` on your computer (1.1.x kept them in `~/.config/Retro India Maps/`). Deleting that folder removes them. The desktop app grants only the location permission, and only to its own page. Most Linux desktops give the web view no location service, so "near me" then simply asks you to type a place, and nothing is sent anywhere.

* **Windows portable app:** the same data is kept in the `RetroIndiaMaps-data` folder next to the .exe (or `%APPDATA%\com.aerogenin.retroindiamaps\` if that folder can't be written). Deleting it removes everything. "Near me" can only use Windows location if you have switched location on for apps.

## Outside services the app contacts
The app only contacts these when the matching feature is used. Each of them sees your IP address and the request itself, and (for requests made by the Android WebView or the desktop app's web view) the standard browser User-Agent, which includes your Android version and device model, or the WebKitGTK or Edge WebView2 version and operating system.

| Service | When | What it receives |
|---|---|---|
| OpenFreeMap (`tiles.openfreemap.org`, OpenStreetMap street map, 1.3.2) | The old-sheet map is opened (the street map is the default base map), or a place or location page is opened (the small locator map) | The vector tiles, fonts and icons for the area on screen. Using "near me" or the GPS dot and looking at the map around you therefore reveals roughly where you are, as map tile requests. See <https://openfreemap.org>. The app no longer contacts `tile.openstreetmap.org`. |
| EOX IT Services (`tiles.maps.eox.at`, EOxCloudless satellite imagery) | You switch the old-sheet map to Satellite | The satellite tiles for the area on screen, which is the area of the sheet you are looking at. Pins you place stay on the device. |
| Wikipedia and Wikimedia (`en`, `bn`, `hi` `.wikipedia.org`, `upload.wikimedia.org`) | A place or station page is opened | The name and coordinates of the **catalogued place** being shown (never your own GPS position), the language you picked, and the picture request. See the [Wikimedia privacy policy](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy). |
| Zenodo (`zenodo.org`) | You open or save a Survey of India sheet | The file you asked for, with the User-Agent `RetroIndiaMaps/<version> (…; +https://github.com/AeroGChronos/Retro-Maps)`. |
| UT Austin Libraries (`maps.lib.utexas.edu`) | You open or save a U.S. Army Map Service sheet | The same as above. |
| Google Maps or another map app | Only when you tap "Open in…" on a coordinate | The coordinate you chose, opened in your browser (desktop: a `https://www.google.com/maps/search/?api=1&query=…` link) or in the map app you pick (Android: a `geo:` link). |
| GitHub (`github.com`) | You tap a link to the source or to this page | Whatever a normal browser visit sends. |

Links to Wikipedia articles and the original scan pages open in your browser, which then follows that site's own privacy rules.

## Permissions
`INTERNET` (to reach the services above), `ACCESS_COARSE_LOCATION` (the optional "near me" button) and, since 1.3.2, `ACCESS_FINE_LOCATION` on all Android versions (the optional GPS dot; Android lets you grant approximate location instead). Nothing else.

## Children, sharing, retention
The app does not collect data, so there is nothing to share, sell or retain.

## Contact and changes
Questions or concerns: open an issue at <https://github.com/AeroGChronos/Retro-Maps/issues>. Changes to this policy are made in this file and visible in its Git history.
