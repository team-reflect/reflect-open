// Serves a page that creates and removes N iframes by itself, then sets document.title to "done".
import { createServer } from 'node:http'

const count = Number(process.argv[2] ?? 100)
const port = Number(process.argv[3] ?? 8765)
const child = `<!doctype html><script>
globalThis.big = Array.from({ length: 200000 }, (_, i) => ({ i, s: 'x' + i }))
document.body.append(...Array.from({ length: 2000 }, () => document.createElement('div')))
</script>`
const top = `<!doctype html><body><script>
(async () => {
  for (let i = 1; i <= ${count}; i++) {
    const iframe = document.createElement('iframe')
    iframe.src = '/child?' + i
    await new Promise((resolve) => { iframe.onload = resolve; document.body.append(iframe) })
    iframe.remove()
    document.title = 'n=' + i
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  await new Promise((resolve) => setTimeout(resolve, 3000))
  document.title = 'done'
})()
</script></body>`
createServer((req, res) => {
  res.setHeader('content-type', 'text/html')
  res.end(req.url.startsWith('/child') ? child : top)
}).listen(port)
