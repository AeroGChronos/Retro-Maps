#!/usr/bin/env bash
# Install JDK 17 + Android SDK (platform 34, build-tools 34) into ./toolchain (git-ignored).
set -euo pipefail
cd "$(dirname "$0")/.."; mkdir -p toolchain; cd toolchain
if ! ls -d jdk-17* >/dev/null 2>&1; then
  curl -fsSL -o jdk17.tar.gz "https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse" && tar xzf jdk17.tar.gz && rm jdk17.tar.gz
fi
if [ ! -d sdk/cmdline-tools/latest ]; then
  curl -fsSL -o cmdline.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
  unzip -q cmdline.zip && mkdir -p sdk/cmdline-tools && mv cmdline-tools sdk/cmdline-tools/latest && rm cmdline.zip
fi
export JAVA_HOME="$(ls -d "$PWD"/jdk-17*)"; export ANDROID_HOME="$PWD/sdk"
yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null || true
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platform-tools" "platforms;android-34" "build-tools;34.0.0"
echo "JAVA_HOME=$JAVA_HOME"; echo "ANDROID_HOME=$ANDROID_HOME"
