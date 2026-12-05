#!/bin/sh
# Samples memory and WebKit process usage every 15 s while the browser tests run.
while true; do
  mem=$(free -m | awk '/Mem:/{print "used=" $3 " avail=" $7}')
  wk=$(ps -eo rss,pcpu,comm | awk '/WebKit|WPE|pw_run|webkit/{r+=$1; c+=$2; n++} END{print "webkit_rss_mb=" int(r/1024) " webkit_cpu=" c " procs=" n}')
  echo "[mem] $(date -u +%H:%M:%S) $mem $wk"
  sleep 15
done &
M=$!
vitest run --config vitest.browser.config.ts --silent=false
r=$?
kill $M
ps -eo rss,pcpu,comm --sort=-rss | head -15
exit $r
