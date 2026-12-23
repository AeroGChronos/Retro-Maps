// One version everywhere: package.json, Gradle, store.js (User-Agent) and the README changelog must agree. Run: node test/version.test.mjs
import fs from 'node:fs'; import { ok, done } from './_t.mjs';
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')), gradle = fs.readFileSync('android/app/build.gradle', 'utf8');
const store = fs.readFileSync('www/js/store.js', 'utf8'), readme = fs.readFileSync('README.md', 'utf8'), manifest = fs.readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
const v = pkg.version;
ok('package.json version looks like x.y.z(-prerelease)', /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v), v);
ok('Gradle versionName matches package.json', new RegExp(`versionName "${v.replace(/\./g, '\\.')}"`).test(gradle), v);
ok('Gradle versionCode is a positive integer', /versionCode (\d+)/.test(gradle) && +gradle.match(/versionCode (\d+)/)[1] >= 4, gradle.match(/versionCode (\d+)/)[0]);
ok('store.js VERSION matches package.json', store.includes(`const VERSION = '${v}'`));
ok('User-Agent carries the version and the repository URL', store.includes('RetroIndiaMaps/${VERSION}') && store.includes('+${REPO_URL}') && store.includes("https://github.com/AeroGChronos/Retro-Maps"));
ok('README has a changelog entry for this version', new RegExp(`### ${v.replace(/\./g, '\\.')}\\b`).test(readme));
ok('README shows the release certificate SHA-256', /01fb70f11c85f51395e79b32eb22579443562fb3abd6f7e518b8d98008e529af/i.test(readme));
ok('manifest: backup off, cleartext off, no ACCESS_NETWORK_STATE', /allowBackup="false"/.test(manifest) && /usesCleartextTraffic="false"/.test(manifest) && !/ACCESS_NETWORK_STATE/.test(manifest));
ok('manifest: precise location declared for the GPS dot (1.3.2)', /ACCESS_FINE_LOCATION" \/>/.test(manifest) && /ACCESS_COARSE_LOCATION/.test(manifest));
ok('no personal real name in the working tree', !/片平/.test(fs.readFileSync('LICENSE', 'utf8') + readme + fs.readFileSync('NOTICE.md', 'utf8') + JSON.stringify(pkg)));
// 1.3.3 audit: Android 12+ device-to-device transfer excluded too (allowBackup=false alone does not stop it)
{ const rules = fs.readFileSync('android/app/src/main/res/xml/data_extraction_rules.xml', 'utf8');
  ok('manifest: data extraction rules exclude app data from cloud backup and device transfer', /dataExtractionRules="@xml\/data_extraction_rules"/.test(manifest) && /<device-transfer>[\s\S]*domain="root"[\s\S]*<\/device-transfer>/.test(rules) && /<cloud-backup>[\s\S]*domain="sharedpref"/.test(rules)); }
done();
