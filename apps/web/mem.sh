#!/bin/sh
# Samples swap, compressed memory, and WebKit processes every 15 s while the browser tests run.
while true; do
  swap=$(sysctl -n vm.swapusage | awk '{print "swap_used=" $6}')
  vm=$(vm_stat | awk '/occupied by compressor/{c=$NF} /Swapouts/{o=$NF} /Pages free/{f=$NF} END{gsub(/\./,"",c); gsub(/\./,"",o); gsub(/\./,"",f); print "free_mb=" int(f*16/1024) " compressor_mb=" int(c*16/1024) " swapouts=" o}')
  wk=$(ps -axo rss=,pcpu=,comm= | awk '/WebKit|WebContent|pw_run|Playwright/{r+=$1; c+=$2; n++} END{print "webkit_rss_mb=" int(r/1024) " webkit_cpu=" c}')
  echo "[mem] $(date -u +%H:%M:%S) $swap $vm $wk"
  sleep 15
done &
M=$!
vitest run --config vitest.browser.config.ts --silent=false
r=$?
kill $M
exit $r
