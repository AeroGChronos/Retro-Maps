# Third-party data and software

The MIT licence in `LICENSE` covers this project's own code. Everything below keeps its own terms.

## Map scans (not bundled — fetched from the holders on demand)
| Source | Holder | Licence / terms |
|---|---|---|
| Survey of India quarter-inch, half-inch, one-inch and 1:1M sheets | Scans published on Zenodo by **John Brown**, community [`classicsouthasiamaps`](https://zenodo.org/communities/classicsouthasiamaps/) | **CC BY 4.0**. Credit: "Survey of India map, scan by John Brown, Zenodo (CC BY 4.0)" plus the record DOI |
| U.S. Army Map Service *India and Pakistan 1:250,000*, Series U502 (1955–) | [Perry-Castañeda Library Map Collection](https://maps.lib.utexas.edu/maps/ams/india/), University of Texas at Austin | U.S. Government work (public domain). PCL asks for the credit "Courtesy of the University of Texas Libraries, The University of Texas at Austin." |

`www/data/catalog.json` contains only metadata (file names, sizes, links, computed footprints) taken from those collections' public listings and the Zenodo REST API.

## Base map and places
* Locator-map tiles © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL, served by the OSM Foundation under its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) (no bulk prefetching; the app never pre-downloads tiles).
* `www/data/gazetteer.json`: [GeoNames](https://www.geonames.org/) (CC BY 4.0), towns ≥ 5,000 people plus railway stations (`RSTN`/`RSTP`/`RJCT`) for India, Bangladesh, Nepal and Bhutan, plus `tools/ref/historic_places.json` (hand-made, approximate).
* `tools/ref/iac_degree_sheets.json`: 4°×4° "India and Adjacent Countries" sheet bounds, derived from the KMZ published at <https://www.deeppradhan.heliohost.org/gis/map-numbering/iac.htm> and checked against known sheets.

## Wikipedia
Summaries, descriptions and thumbnails come live from the Wikipedia REST API (`en`, `bn`, `hi`) and are cached on the device. Text © Wikipedia contributors, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); each picture carries its own Wikimedia Commons licence, reachable from the linked article. The app shows the attribution and an "Open on Wikipedia" link with every summary.

## Software
* [Leaflet](https://leafletjs.com) 1.9.4, BSD-2-Clause (`www/vendor/leaflet/LICENSE`)
* [Capacitor](https://capacitorjs.com) 6 core, Android runtime and plugins (App, Filesystem, Geolocation), MIT (`www/vendor/capacitor/LICENSE`)
