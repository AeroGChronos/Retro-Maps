// electron-builder configuration for the Linux desktop build. Run: npm run desktop:build  (stages desktop/stage first)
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
  deb: { priority: 'optional', packageCategory: 'education',
    fpm: ['desktop/deb/copyright=/usr/share/doc/retro-india-maps/copyright'] },
};
