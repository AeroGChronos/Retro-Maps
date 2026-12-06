// electron-builder configuration for the desktop builds (stages desktop/stage first).
// Linux AppImage + deb: npm run desktop:build    Windows portable .exe: npm run desktop:build:win (works from Linux too)
const root = require('../package.json');
module.exports = {
  appId: 'com.aerogenin.retroindiamaps',
  productName: 'Retro India Maps',
  copyright: 'Copyright (c) 2026 AeroGChronos and Retro India Maps contributors',
  electronVersion: root.devDependencies.electron,
  directories: { app: 'desktop/stage', output: 'desktop/dist', buildResources: 'desktop/build-res' },
  artifactName: 'RetroIndiaMaps-${version}-${arch}.${ext}',
  asar: true,
  // The staged app has no runtime dependencies; never pull in the repository's node_modules (Capacitor, Leaflet sources).
  files: ['**/*', '!**/node_modules{,/**}'],
  npmRebuild: false,
  electronLanguages: ['en-US', 'en-GB', 'hi', 'bn'],
  publish: null,
  // Electron fuses: the packaged binary cannot be used as a plain Node.js runtime or debugged through Node flags,
  // only loads app.asar, and file:// pages get no extra privileges (the app is served from rim://app/).
  electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true, grantFileProtocolExtraPrivileges: false },
  linux: {
    target: [{ target: 'AppImage', arch: ['x64', 'arm64'] }, { target: 'deb', arch: ['x64', 'arm64'] }],
    icon: 'desktop/icons',
    category: 'Education;Geography',   // the .desktop Categories line
    executableName: 'retro-india-maps',
    synopsis: 'Old survey maps of India, places and railway stations',
    maintainer: 'AeroGChronos <152822521+AeroGChronos@users.noreply.github.com>',
    vendor: 'AeroGChronos',
    desktop: { entry: { Name: 'Retro India Maps', GenericName: 'Historical map viewer',
      Keywords: 'map;maps;India;Survey of India;railway;history;' } },
    syncDesktopName: true,   // window class = retro-india-maps, matching the .desktop file
  },
  win: {
    // One self-contained .exe: no installer, no admin rights (runs as the current user), unsigned.
    target: [{ target: 'portable', arch: ['x64', 'arm64'] }],
    icon: 'desktop/icons/256x256.png',
    legalTrademarks: 'Retro India Maps',
    signAndEditExecutable: true,   // sets the icon and version resources (no certificate is configured, so nothing is signed)
  },
  portable: {
    artifactName: 'RetroIndiaMaps-${version}-portable-${arch}.exe',
    requestExecutionLevel: 'user',
    buildUniversalInstaller: false,   // one .exe per architecture, not a 200 MB combined one
  },
  deb: { priority: 'optional', packageCategory: 'education',
    fpm: ['desktop/deb/copyright=/usr/share/doc/retro-india-maps/copyright'] },
};
