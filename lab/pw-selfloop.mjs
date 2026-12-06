// Opens the self-looping page in Playwright WebKit and prints the WebContent footprint every 2 s until the page title is "done".
import { execSync } from 'node:child_process'
import { webkit } from 'playwright'

const browser = await webkit.launch()
const page = await browser.newPage()
await page.goto(process.argv[2], { waitUntil: 'commit' })
function footprintMB() {
  const pids = execSync("pgrep -f 'ms-playwright.*WebContent' || true").toString().trim().split('\n').filter(Boolean)
  return pids.map((pid) => Math.round(Number(execSync(`footprint -f bytes --noCategories -p ${pid} | awk '/phys_footprint:/ {print $2; exit}'`).toString()) / 1e6)).join('+')
}
// Waits a fixed time: page.title() needs Runtime, which some runs turn off.
await new Promise((resolve) => setTimeout(resolve, Number(process.env.WAIT_MS ?? 20000)))
console.log(`skip=${process.env.PW_SKIP ?? ''} footprint=${footprintMB()}MB`)
await browser.close()
