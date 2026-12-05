#!/usr/bin/env bash
# Fails when OpenSSL or libssh2 is in the dependency tree of a platform that has its own transports.
set -euo pipefail

TARGETS=(aarch64-apple-darwin x86_64-unknown-linux-gnu aarch64-apple-ios aarch64-linux-android)
FORBIDDEN='^(openssl-sys|openssl-src|libssh2-sys) '

status=0
for target in "${TARGETS[@]}"; do
  found=$(cargo tree --locked --workspace --target "$target" -e normal,build --prefix none -f '{p}' \
    | grep -E "$FORBIDDEN" | sort -u || true)
  if [[ -n $found ]]; then
    echo "::error::$target depends on: $found"
    status=1
  fi
done
exit "$status"
