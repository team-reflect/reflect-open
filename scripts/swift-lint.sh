#!/bin/bash
# Lints every tracked Swift file, including the lines that swift-format.sh would change.
set -euo pipefail
cd "$(dirname "$0")/.."
git ls-files -z '*.swift' | xargs -0 swift format lint --strict --parallel
