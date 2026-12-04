#!/usr/bin/env bash
# Builds the Android web bundle and copies it (no source maps) with the CSP of tauri.conf.json into the Android assets.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ASSETS="$ROOT/apps/android/build/web-assets"

pnpm --dir "$ROOT" build:web:android
rm -rf "$ASSETS"
mkdir -p "$ASSETS/web"
rsync -a --exclude '*.map' "$ROOT/apps/web/dist/android/" "$ASSETS/web/"
node -p "require('$ROOT/apps/tauri/tauri.conf.json').app.security.csp" >"$ASSETS/content-security-policy.txt"
