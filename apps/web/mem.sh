#!/bin/sh
# Samples memory and WebKit process usage every 15 s while the browser tests run.
while true; do
  mem=$(top -l 1 -n 0 | awk '/PhysMem/{print $2 "used " $(NF-1) "unused"}')
  wk=$(ps -axo rss=,pcpu=,comm= | awk '/WebKit|WebContent|pw_run|Playwright/{r+=$1; c+=$2; n++} END{print "webkit_rss_mb=" int(r/1024) " webkit_cpu=" c " procs=" n}')
  echo "[mem] $(date -u +%H:%M:%S) $mem $wk"
  sleep 15
done &
M=$!
vitest run --config vitest.browser.config.ts --silent=false
r=$?
kill $M
ps -axo rss=,pcpu=,comm= | sort -rn | head -15
exit $r
