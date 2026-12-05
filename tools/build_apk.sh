#!/usr/bin/env bash
# Build the APKs. Uses ./toolchain if present, otherwise JAVA_HOME / ANDROID_HOME from the environment.
# Release signing needs android/keystore.properties (git-ignored); without it only the debug APK is signed.
# Usage: tools/build_apk.sh [output-dir]
set -euo pipefail
cd "$(dirname "$0")/.."; ROOT=$PWD; OUT="${1:-$ROOT/apk-out}"
if ls -d toolchain/jdk-17* >/dev/null 2>&1; then export JAVA_HOME="$(ls -d "$ROOT"/toolchain/jdk-17*)"; fi
if [ -d toolchain/sdk ]; then export ANDROID_HOME="$ROOT/toolchain/sdk"; fi
export PATH="$JAVA_HOME/bin:$PATH"
echo "sdk.dir=$ANDROID_HOME" > android/local.properties
node tools/copy_vendor.mjs
npx cap sync android
(cd android && ./gradlew --no-daemon assembleDebug $( [ -f keystore.properties ] && echo assembleRelease ))
mkdir -p "$OUT"
cp android/app/build/outputs/apk/debug/app-debug.apk "$OUT/retro-india-maps-debug.apk"
[ -f android/app/build/outputs/apk/release/app-release.apk ] && cp android/app/build/outputs/apk/release/app-release.apk "$OUT/retro-india-maps-release.apk" || true
ls -la "$OUT"
