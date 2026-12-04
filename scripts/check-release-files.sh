#!/usr/bin/env bash
# Fails when a PR that release-please did not open changes a file that release-please owns.
#
# Usage: HEAD_REF=<branch> scripts/check-release-files.sh <base-commit>

set -euo pipefail

base=$1

if [[ ${HEAD_REF:-} == release-please--* ]]; then
  exit 0
fi

owned_files=(
  'apps/web/CHANGELOG.md'
  'apps/web/CHANGELOG.beta.md'
  'apps/extension/CHANGELOG.md'
  '.github/release-please/manifest.*.json'
)
versioned_packages=(
  'apps/web/package.json'
  'apps/extension/package.json'
)

status=0
for file in $(git diff --name-only --no-renames "$base" HEAD -- "${owned_files[@]}"); do
  echo "::error file=$file::release-please owns $file. Do not edit it by hand."
  status=1
done
for file in "${versioned_packages[@]}"; do
  if git diff --no-renames "$base" HEAD -- "$file" | grep -qE '^[-+][[:space:]]*"version":'; then
    echo "::error file=$file::release-please owns the version in $file. Do not edit it by hand."
    status=1
  fi
done
exit $status
