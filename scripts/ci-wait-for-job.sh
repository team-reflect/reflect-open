#!/usr/bin/env bash
# Waits until the job named $1 in this workflow run succeeds, and fails when it does not.

set -euo pipefail

JOB_NAME=$1
POLL_INTERVAL_SECONDS=5
TIMEOUT_SECONDS=1800

deadline=$((SECONDS + TIMEOUT_SECONDS))
while ((SECONDS < deadline)); do
  conclusion=$(gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?filter=latest" \
    --jq ".jobs[] | select(.name == \"$JOB_NAME\") | .conclusion // \"pending\"")
  case "$conclusion" in
    success)
      exit 0
      ;;
    "" | pending)
      sleep "$POLL_INTERVAL_SECONDS"
      ;;
    *)
      echo "$JOB_NAME finished with $conclusion" >&2
      exit 1
      ;;
  esac
done
echo "Timed out waiting for $JOB_NAME" >&2
exit 1
