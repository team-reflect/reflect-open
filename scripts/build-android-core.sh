#!/usr/bin/env bash
# Builds libreflect_ffi.so for the given Android ABIs into apps/android/build/rust/jniLibs.
set -euo pipefail

DEFAULT_ABIS=(arm64-v8a x86_64)
MIN_SDK=36
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/apps/android/build/rust/jniLibs"
STAGE="$ROOT/apps/android/build/rust/stage"

[ $# -gt 0 ] || set -- "${DEFAULT_ABIS[@]}"
for abi in "$@"; do
  cargo ndk -t "$abi" -P "$MIN_SDK" -o "$STAGE" \
    rustc -p reflect-ffi --lib --crate-type cdylib --release
  mkdir -p "$OUT/$abi"
  cp "$STAGE/$abi/libreflect_ffi.so" "$OUT/$abi/"
done
