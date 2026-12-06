#!/bin/bash
# Samples system memory and the footprint of every Playwright WebKit and node process every $1 seconds into $LAB_DIR.
set -u
interval=${1:-5}
dir=${LAB_DIR:-.}
mkdir -p "$dir"
while true; do
  now=$(date +%s)
  vm=$(vm_stat | awk -F: '/Pages free|Pages active|Pages inactive|Pages wired|occupied by compressor|Swapouts|Pageouts/ {gsub(/[ .]/,"",$2); printf "%s=%s ", $1, $2}')
  swap=$(sysctl -n vm.swapusage | awk '{print $6}')
  echo "$now	$swap	$vm" >> "$dir/system.tsv"
  ps -axo pid=,rss=,pcpu=,command= | awk '/ms-playwright|vitest|node .*vite/ && !/awk/' | while read -r pid rss cpu cmd; do
    name=$(basename "${cmd%% *}")
    fp=$(footprint -f bytes --noCategories -p "$pid" 2>/dev/null | awk '/phys_footprint:/ {print $2; exit}')
    echo "$now	$pid	$name	$rss	$cpu	${fp:-}" >> "$dir/procs.tsv"
  done
  sleep "$interval"
done
