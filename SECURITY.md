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
The app has no server. It ships a Content-Security-Policy, escapes all text before showing it, opens external links in the system browser, and downloads only over HTTPS. The desktop app (Linux and Windows) runs the page with context isolation and the Chromium sandbox, with no Node.js in the page, and checks every request from the page again in the main process. Updating the Capacitor platform (and with it the Android target SDK) is planned for 1.2; see the README changelog.
