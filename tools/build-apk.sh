#!/usr/bin/env bash
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JDK="F:/小游戏/.tools/jdk21/jdk-21"
SDK="F:/小游戏/.tools/android-sdk"
if [ -d "$JDK" ]; then export JAVA_HOME="$JDK"; export PATH="$JAVA_HOME/bin:$PATH"; fi
if [ -d "$SDK/platforms" ]; then export ANDROID_HOME="$SDK"; export ANDROID_SDK_ROOT="$SDK"; export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"; fi
cd "$ROOT"
node tools/gen-share-config.mjs
npx cap sync android
cd "$ROOT/android"
chmod +x gradlew
./gradlew assembleRelease
mkdir -p "$ROOT/dist"
cp app/build/outputs/apk/release/app-release.apk "$ROOT/dist/yunyu-signin.apk"
echo "APK: $ROOT/dist/yunyu-signin.apk"
