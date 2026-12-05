import '@/styles/index.css'
import { beforeAll, beforeEach } from 'vitest'

const host = window.parent as Window & { __probeSid?: string }
host.__probeSid ??= Math.random().toString(36).slice(2, 6)

async function probe(label: string): Promise<void> {
  const start = performance.now()
  let frames = 0
  let gap = 0
  let last = start
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, 1000)
    const tick = (): void => {
      const now = performance.now()
      gap = Math.max(gap, now - last)
      last = now
      frames += 1
      if (now - start < 300) requestAnimationFrame(tick)
      else {
        clearTimeout(timeout)
        resolve()
      }
    }
    requestAnimationFrame(tick)
  })
  const el = document.createElement('div')
  el.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:20px;overflow:auto'
  el.innerHTML = '<div style="width:1000px;height:1px"></div>'
  document.body.append(el)
  el.scrollTo({ left: 500, behavior: 'smooth' })
  await new Promise((r) => setTimeout(r, 150))
  const smooth150 = el.scrollLeft
  await new Promise((r) => setTimeout(r, 850))
  const smooth1000 = el.scrollLeft
  el.remove()
  const snap = document.createElement('div')
  snap.style.cssText = 'position:fixed;left:0;top:30px;width:100px;height:20px;overflow:auto;scroll-snap-type:none'
  snap.innerHTML =
    '<div style="position:relative;width:250px;height:10px"><i style="position:absolute;left:0;width:1px;scroll-snap-align:start"></i><i style="position:absolute;left:150px;width:1px;scroll-snap-align:start"></i></div>'
  document.body.append(snap)
  snap.scrollTo({ left: 90, behavior: 'instant' })
  snap.style.scrollSnapType = 'x mandatory'
  const snapNow = snap.scrollLeft
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const snapLater = snap.scrollLeft
  snap.remove()
  console.log(
    `[probe] ${label} sid=${host.__probeSid} at=${new Date().toISOString()} frames300=${frames} maxGap=${Math.round(gap)} smooth150=${smooth150} smooth1000=${smooth1000} snapNow=${snapNow} snapLater=${snapLater} w=${window.innerWidth} vis=${document.visibilityState} focus=${document.hasFocus()}`,
  )
}

beforeAll(async ({}, suite) => {
  await probe(`file ${suite.file.name}`)
})

beforeEach(({ task, onTestFailed }) => {
  onTestFailed(async () => {
    await probe(`FAIL ${task.name}`)
  })
})
