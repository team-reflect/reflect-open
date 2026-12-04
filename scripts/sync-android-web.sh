#!/usr/bin/env bash
# Copies the Android web bundle (no source maps) and the CSP of tauri.conf.json into the Android assets.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ASSETS="$ROOT/apps/android/build/web-assets"

rm -rf "$ASSETS"
mkdir -p "$ASSETS/web"
rsync -a --exclude '*.map' "$ROOT/apps/web/dist/android/" "$ASSETS/web/"
node -p "require('$ROOT/apps/tauri/tauri.conf.json').app.security.csp" >"$ASSETS/content-security-policy.txt"
