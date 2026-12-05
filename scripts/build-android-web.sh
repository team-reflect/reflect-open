#!/usr/bin/env bash
# Builds the Android web bundle into apps/android/build/web-assets.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ASSETS="$ROOT/apps/android/build/web-assets"

pnpm --dir "$ROOT" build:web:android
rm -rf "$ASSETS"
mkdir -p "$ASSETS/web"
rsync -a --exclude '*.map' "$ROOT/apps/web/dist/android/" "$ASSETS/web/"
node -p "require(process.argv[1]).app.security.csp" "$ROOT/apps/tauri/tauri.conf.json" >"$ASSETS/content-security-policy.txt"
