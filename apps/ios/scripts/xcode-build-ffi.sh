#!/bin/bash
# The "Build Rust core" phase of Reflect.xcodeproj: builds
# apps/ios/build/rust/ReflectCore.xcframework through scripts/build-ios-ffi.ts for the
# SDK of the current build. A Debug build uses the dev profile. A Debug-Dev
# simulator build runs the `reflect-ffi#build:ios-simulator` turbo task, which
# restores the xcframework from the turbo cache when the Rust inputs match.
#
# The Reflect scheme also runs this script as a build pre-action: Xcode reads
# the xcframework and its header while it plans the build, before any build
# phase runs.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../../.."

# Xcode launched from the Dock runs script phases with the minimal launchd
# PATH. This file adds node and cargo to it.
if [ ! -f apps/ios/.xcode.env.local ]; then
  echo "error: apps/ios/.xcode.env.local is missing; run \`pnpm install\` once from a terminal" >&2
  exit 1
fi
source apps/ios/.xcode.env.local

if [ "${CONFIGURATION:?}" = "Debug-Dev" ] && [ "${PLATFORM_NAME:?}" = iphonesimulator ]; then
  command=(node_modules/.bin/turbo run build:ios-simulator --filter=reflect-ffi)
elif [ "$CONFIGURATION" = "Debug-Dev" ]; then
  command=(node scripts/build-ios-ffi.ts --sdk "$PLATFORM_NAME" --debug)
else
  command=(node scripts/build-ios-ffi.ts --sdk "$PLATFORM_NAME")
fi

keep=(
  # The Xcode that runs this build.
  DEVELOPER_DIR
)
# cargo, rustc and rustup settings, mise's `cargo` wrapper (MISE_*), mbx
# (MBX_*), sccache with its S3 bucket and GitHub Actions cache, and the turbo
# cache settings (TURBO_*).
for name in $(compgen -e); do
  case "$name" in
    CARGO_* | RUSTC_* | RUSTUP_* | MISE_* | MBX_* | SCCACHE_* | AWS_* | ACTIONS_* | TURBO_*)
      keep+=("$name")
      ;;
  esac
done
env_args=()
for name in "${keep[@]}"; do
  if [ -n "${!name:-}" ]; then
    env_args+=("$name=${!name}")
  fi
done

# A clean environment: Xcode's SDKROOT and deployment target variables would
# otherwise leak into the host build scripts that cargo compiles for macOS.
exec env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" \
  ${env_args[@]+"${env_args[@]}"} \
  "${command[@]}"
