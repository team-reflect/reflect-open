#!/usr/bin/env bash
# Copies the Android web bundle, without source maps, into the assets of the Android app.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/apps/android/build/web-assets/web"

rm -rf "$OUT"
mkdir -p "$OUT"
rsync -a --exclude '*.map' "$ROOT/apps/web/dist/android/" "$OUT/"
