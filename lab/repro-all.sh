#!/bin/bash
# Runs every WebKit iframe-retention experiment on this machine and writes the results to $LAB_DIR/repro.txt.
set -u
out="${LAB_DIR:-.}/repro.txt"
LAB=$(cd "$(dirname "$0")" && pwd)
cd "$(dirname "$0")/../apps/web"
log() { echo "$*" | tee -a "$out"; }
cp "$LAB/iframe-leak.mjs" "$LAB/pw-selfloop.mjs" .
core=$(node -e "const p=require('path');console.log(p.join(p.dirname(require.resolve('playwright-core/package.json',{paths:[p.dirname(require.resolve('playwright/package.json'))]})),'lib/coreBundle.js'))")
log "patching $core"
node -e "
const fs=require('fs');const f=process.argv[1];let s=fs.readFileSync(f,'utf8');
const old='      async send(method2, params2) {\n';const i=s.indexOf(old,s.indexOf('WKSession = class'));
if(i<0)throw new Error('send not found');s=s.slice(0,i)+old+\"        if ((process.env.PW_SKIP || '').split(',').includes(method2)) return {};\n\"+s.slice(i+old.length);fs.writeFileSync(f,s)" "$core"
npx playwright install chromium-headless-shell > /dev/null 2>&1 || npx playwright install chromium > /dev/null 2>&1
log "== host"; log "$(sysctl -n hw.memsize hw.ncpu | paste -sd' ' -) $(sw_vers -productVersion)"
log "== 1. Playwright WebKit: create and remove 100 iframes (25 MB each)"
node iframe-leak.mjs plain 100 2>&1 | tee -a "$out"
log "== 2. same, with a forced full GC (\$vm.gc()) every 20 iframes"
FORCE_GC=1 __XPC_JSC_useDollarVM=1 node iframe-leak.mjs plain 100 2>&1 | tee -a "$out"
log "== 3. same, navigate the iframe to about:blank before removal"
FORCE_GC=1 __XPC_JSC_useDollarVM=1 node iframe-leak.mjs blank-first 100 2>&1 | tee -a "$out"
log "== 4. same, clear the iframe's document and big object before removal"
FORCE_GC=1 __XPC_JSC_useDollarVM=1 node iframe-leak.mjs clear-first 100 2>&1 | tee -a "$out"
log "== 5. Chromium, same as 2"
FORCE_GC=1 BROWSER=chromium node iframe-leak.mjs plain 100 2>&1 | tee -a "$out"
log "== 6. self-looping page (no per-frame Playwright calls), one inspector domain skipped per run"
node "$LAB/selfloop-server.mjs" 60 8767 > /dev/null 2>&1 &
srv=$!
sleep 1
for skip in none Runtime.enable Console.enable Page.createUserWorld Network.enable Runtime.enable,Console.enable; do
  PW_SKIP=$skip node pw-selfloop.mjs http://localhost:8767/ 2>&1 | tee -a "$out"
done
log "== 7. system WebKit (WKWebView, no inspector), same self-looping page"
xcrun swiftc -O "$LAB/wkwebview.swift" -o /tmp/wkwebview 2>&1 | tail -3
before=$(pgrep -f 'com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent$' | sort)
/tmp/wkwebview http://localhost:8767/ > /tmp/wkwv.log 2>&1 &
wv=$!
sleep 25
log "wkwebview log: $(tail -2 /tmp/wkwv.log | paste -sd' ' -)"
for p in $(comm -13 <(echo "$before") <(pgrep -f 'com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent$' | sort)); do
  log "wkwebview $(tail -1 /tmp/wkwv.log) pid=$p footprint=$(footprint -f bytes --noCategories -p "$p" | awk '/phys_footprint:/ {printf "%d", $2/1e6; exit}')MB"
done
kill $wv $srv 2>/dev/null
log "== 8. Vitest: 100 empty test files in one worker, by skipped inspector domains"
mkdir -p src/lab-empty
for i in $(seq -w 1 100); do
  printf "import { expect, test } from 'vitest'\n\ntest('empty %s', async () => {\n  await new Promise((resolve) => setTimeout(resolve, 300))\n  expect(1).toBe(1)\n})\n" "$i" > "src/lab-empty/e$i.test.tsx"
done
ALL=Runtime.enable,Page.createUserWorld,Console.enable,Network.enable,Page.setBootstrapScript,Runtime.addBinding,Page.addScriptToEvaluateOnNewDocument
for skip in none Runtime.enable Console.enable Runtime.enable,Console.enable $ALL; do
  d=$(mktemp -d)
  LAB_DIR=$d "$LAB/sample-mem.sh" 1 &
  sp=$!
  LAB_DIR=$d PW_SKIP=$skip npx vitest run --config vitest.browser.config.ts --maxWorkers=1 --reporter=./lab-reporter.ts src/lab-empty > "$d/vitest.log" 2>&1
  kill $sp
  peak=$(awk -F'\t' '$3 ~ /WebContent/ && $6 > m {m=$6} END {printf "%d", m/1e6}' "$d/procs.tsv")
  log "vitest-empty skip=$skip files=$(grep -c end "$d/files.tsv") WebContent peak=${peak}MB"
done
rm -rf src/lab-empty
