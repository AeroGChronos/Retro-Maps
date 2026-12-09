# Security policy

## Supported versions
Only the latest release receives fixes.

## Reporting a vulnerability
Please **do not open a public issue** for a security problem. Use GitHub's private reporting instead: <https://github.com/AeroGChronos/Retro-Maps/security/advisories/new> (repository → *Security* → *Report a vulnerability*). Include the app version, what you did, and what happened. You should get a first reply within about a week. This is a hobby project, so there is no bounty, but reports are credited if you wish.

## Verifying a download
Releases are signed with a single key. Check the APK before installing:
* `sha256sum RetroIndiaMaps-<version>.apk` must equal the value in the release's `.sha256` file.
* `apksigner verify --print-certs RetroIndiaMaps-<version>.apk` must show the certificate SHA-256 digest listed in the README (`01fb70f1…e529af`). If the certificate differs, do not install the file.
* Linux AppImage and .deb files and the Windows portable .exe: compare with the release's `SHA256SUMS` (`sha256sum -c SHA256SUMS --ignore-missing`, or `certutil -hashfile <file> SHA256` on Windows). They are not code-signed, so Windows SmartScreen warns on first start.

## Scope notes
The app has no server. It ships a Content-Security-Policy, escapes all text before showing it, opens external links in the system browser, and downloads only over HTTPS.

The desktop app (Linux and Windows, Tauri 2) shows only its own bundled files. Since 1.3.1 the CSP also lets the page load images (only images, `img-src`) from `tiles.maps.eox.at` for the satellite overlay; the overlay reads the scan's own tiles into a canvas to find the neatline, which works because the `rimfile:` server answers the app origin with CORS headers (no other origin gets them). The page has no Node.js or shell access and can call exactly five Rust commands (download, stat, remove, file_url, tiles), granted to the main window only; each call checks the caller and its arguments again. `tiles` decodes a saved scan in Rust (zune-jpeg, with size limits) and writes 256 px JPEG tiles under the data folder; the file server hands out only tile paths that match `/tiles/<sheets|view>/<valid name>/<z>/<x>_<y>.jpg`. Downloads are allowed only from `zenodo.org` and `maps.lib.utexas.edu` over https (redirects too), with the app's own User-Agent, a size limit and a JPEG check. Navigation away from the app, new windows, the web view's own downloads, `eval` and permission requests other than location are refused. On Windows, WebView2 keeps Chromium's renderer sandbox. On Linux, WebKitGTK's optional bubblewrap sandbox is not switched on by Tauri, so the web content process runs without an OS sandbox; the CSP, the bundled-only content and the five checked commands are the protection there. On Windows the app honours only one part of WebView2's standard `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` variable, `--remote-debugging-port=N` (used by the automated tests, as with any WebView2 app); someone who can set your environment variables can already run programs as you.

## Audits
Every push runs `cargo clippy -D warnings`, `cargo test`, `cargo audit` (RustSec), `cargo deny check` (advisories, licences, bans, sources), `npm audit`, OSV-Scanner, Semgrep OSS and GitHub CodeQL (JavaScript, Rust, GitHub Actions). Accepted findings:
* **npm, development only:** `tar` 6, `glob` 9 and `minimatch` 8 inside `@capacitor/cli` 6 (the Capacitor build tool). It uses `tar` only to unpack its own bundled template archives during `cap sync`, never downloaded or user archives, and none of it ships in any app. The fixed `tar` 8 cannot be dropped in (Capacitor CLI 6 needs its old CommonJS default export); the fix is the planned Capacitor 7/8 upgrade, which also raises the Android target SDK. `npm audit --omit=dev` (everything that ships) is clean. Listed with expiry dates in `osv-scanner.toml`.
* **RustSec RUSTSEC-2026-0543 (chrono unmaintained):** chrono appears in `Cargo.lock` as an optional feature of `serde_with` but is not compiled into the program.
* **Semgrep:** the Android launcher activity must be exported; `current_exe()` is used only to find the portable data folder next to the .exe; `temp_dir()` only in a unit test; the two `unsafe` blocks are the "WebView2 missing" message box and a glibc `malloc_trim(0)` call after tiling (no pointers); the Python catalogue tools fetch fixed https URLs at build time.
