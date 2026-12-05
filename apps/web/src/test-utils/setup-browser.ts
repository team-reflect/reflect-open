import '@/styles/index.css'
import { beforeAll } from 'vitest'

beforeAll(async ({}, suite) => {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;width:100px;height:10px;overflow:auto;scroll-snap-type:none'
  probe.innerHTML = '<div style="position:relative;width:250px;height:10px"><i style="position:absolute;left:0;width:1px;scroll-snap-align:start"></i><i style="position:absolute;left:150px;width:1px;scroll-snap-align:start"></i></div>'
  document.body.append(probe)
  probe.scrollLeft = 90
  probe.style.scrollSnapType = 'x mandatory'
  if (probe.scrollLeft !== 150) console.log(`[leak] ${suite.file.name} left=${probe.scrollLeft}`)
  probe.remove()
})
