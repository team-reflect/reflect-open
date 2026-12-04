#!/usr/bin/env bash
# Builds libreflect_ffi.so for the given Android ABIs into apps/android/build/rust/jniLibs.
set -euo pipefail

: "${1:?usage: $0 <abi>...}"
MIN_SDK=36 # minSdk in settings.gradle.kts
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/apps/android/build/rust/jniLibs"
STAGE="$ROOT/apps/android/build/rust/stage"

rm -rf "$OUT"
for abi in "$@"; do
  cargo ndk -t "$abi" -P "$MIN_SDK" -o "$STAGE" \
    rustc -p reflect-ffi --lib --crate-type cdylib --release
  mkdir -p "$OUT/$abi"
  cp "$STAGE/$abi/libreflect_ffi.so" "$OUT/$abi/"
done
