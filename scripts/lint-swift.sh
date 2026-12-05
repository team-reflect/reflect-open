#!/bin/bash
# Lints every tracked Swift file, including the lines that format-swift.sh would change.
set -euo pipefail
cd "$(dirname "$0")/.."
git ls-files -z '*.swift' | xargs -0 swift format lint --strict --parallel

# FIXME: rename to swift-lint.sh and swift-format.sh
