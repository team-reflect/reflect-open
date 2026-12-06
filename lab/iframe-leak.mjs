// Creates and removes N same-origin iframes in Playwright WebKit and prints the WebContent footprint every 20 iframes.
// Usage: node iframe-leak.mjs <mode> [count]
import { createServer } from 'node:http'
import { execSync } from 'node:child_process'
import { webkit, chromium } from 'playwright'

const mode = process.argv[2] ?? 'plain'
const count = Number(process.argv[3] ?? 100)

const child = `<!doctype html><script>
globalThis.big = Array.from({ length: 200000 }, (_, i) => ({ i, s: 'x' + i }))
document.body.append(...Array.from({ length: 2000 }, () => document.createElement('div')))
${mode === 'parent-listener' ? "parent.addEventListener('message', () => big.length)" : ''}
${mode === 'websocket' ? "globalThis.ws = new WebSocket('ws://' + location.host + '/ws')" : ''}
${mode === 'parent-ref' ? 'parent.refs = (parent.refs ?? []).concat(window)' : ''}
</script>`

const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html')
  res.end(req.url.startsWith('/child') ? child : '<!doctype html><body>top</body>')
}).listen(0)
const port = server.address().port

const browserType = process.env.BROWSER === 'chromium' ? chromium : webkit
const browser = await browserType.launch(process.env.BROWSER === 'chromium' ? { args: ['--js-flags=--expose-gc'] } : {})
const page = await browser.newPage()
await page.goto(`http://localhost:${port}/`)

function webContentMB() {
  const out = execSync("ps -axo pid=,command= | grep -E 'ms-playwright.*(WebContent|--type=renderer)' | grep -v grep || true").toString()
  let total = 0
  for (const line of out.trim().split('\n').filter(Boolean)) {
    const pid = line.trim().split(/\s+/)[0]
    const fp = execSync(`footprint -f bytes --noCategories -p ${pid} 2>/dev/null | awk '/phys_footprint:/ {print $2; exit}'`).toString()
    total += Number(fp || 0)
  }
  return Math.round(total / 1e6)
}

for (let i = 1; i <= count; i++) {
  await page.evaluate(async ({ src, mode }) => {
    const iframe = document.createElement('iframe')
    iframe.src = src
    await new Promise((resolve) => {
      iframe.onload = resolve
      document.body.append(iframe)
    })
    if (mode === 'blank-first') {
      await new Promise((resolve) => {
        iframe.onload = resolve
        iframe.src = 'about:blank'
      })
    }
    if (mode === 'clear-first') {
      iframe.contentDocument.documentElement.remove()
      iframe.contentWindow.big = null
    }
    iframe.remove()
  }, { src: `/child?${i}`, mode })
  if (i === 1) console.log(`$vm in top page: ${await page.evaluate(() => typeof globalThis.$vm)}`)
  if (i % 20 === 0 && process.env.FORCE_GC) {
    await page.evaluate(async () => {
      for (let k = 0; k < 3; k++) {
        globalThis.$vm?.gc()
        globalThis.gc?.()
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    })
  }
  if (i % 20 === 0) console.log(`${mode} iframes=${i} footprint=${webContentMB()}MB`)
}
await browser.close()
server.close()
