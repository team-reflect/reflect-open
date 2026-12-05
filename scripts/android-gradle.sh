#!/usr/bin/env bash
# Copies the Android web app into apps/android/build/web-assets and runs Gradle
# with the given tasks.
set -euo pipefail

: "${1:?usage: $0 <gradle task>...}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ASSETS="$ROOT/apps/android/build/web-assets"

rm -rf "$ASSETS"
mkdir -p "$ASSETS/web"
rsync -a --exclude '*.map' "$ROOT/apps/web/dist/android/" "$ASSETS/web/"
node -p "require(process.argv[1]).app.security.csp" "$ROOT/apps/tauri/tauri.conf.json" >"$ASSETS/content-security-policy.txt"

cd "$ROOT"
./gradlew "$@"

# I do not like this script. Could we just use turborepo to describe the relationship between the web task and the android task? FIXME
