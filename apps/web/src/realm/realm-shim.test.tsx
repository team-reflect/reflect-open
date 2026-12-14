import { sleep } from '@ocavue/utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { installRealmShim, registerPortalWindow } from './realm-shim.ts'

const visible = new Set<Window>([window])
const cleanups: (() => void)[] = []

beforeAll(() => {
  installRealmShim(window, (realm) => !realm.closed && visible.has(realm))
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
  }
  visible.clear()
  visible.add(window)
})

function openPortal(): Window {
  const portal = window.open('about:blank', '_blank', 'width=320,height=240')
  if (portal === null) {
    throw new Error('the browser blocked the popup')
  }
  const unregister = registerPortalWindow(portal)
  cleanups.push(() => {
    unregister()
    portal.close()
  })
  return portal
}

describe('registerPortalWindow', () => {
  it('matches nodes of a portal window with the main window classes', () => {
    const portal = openPortal()
    const div = portal.document.createElement('div')
    const text = portal.document.createTextNode('x')

    expect(div instanceof HTMLDivElement).toBe(true)
    expect(div instanceof HTMLElement).toBe(true)
    expect(text instanceof Node).toBe(true)
    expect(text instanceof Element).toBe(false)
    expect(portal.document.createEvent('Event') instanceof Event).toBe(true)
  })

  it('matches nodes of a window only while it is registered', () => {
    const portal = window.open('about:blank', '_blank', 'width=320,height=240')
    if (portal === null) {
      throw new Error('the browser blocked the popup')
    }
    cleanups.push(() => portal.close())

    expect(portal.document.createElement('div') instanceof HTMLElement).toBe(false)
  })

  it('creates custom elements of the main registry in the portal document', () => {
    class PortalProbeElement extends HTMLElement {}
    customElements.define('portal-probe-element', PortalProbeElement)
    const portal = openPortal()

    const element = portal.document.createElement('portal-probe-element')

    expect(element).toBeInstanceOf(PortalProbeElement)
    expect(portal.document.createElement('span').ownerDocument).toBe(portal.document)
  })

  it('observes the size of elements in the portal document', async () => {
    const portal = openPortal()
    const box = portal.document.createElement('div')
    box.style.width = '40px'
    portal.document.body.append(box)
    const sizes: number[] = []

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        sizes.push(entry.contentRect.width)
      }
    })
    observer.observe(box)
    await vi.waitFor(() => expect(sizes).toContain(40))
    box.style.width = '60px'
    await vi.waitFor(() => expect(sizes).toContain(60))
    observer.disconnect()
  })
})

describe('installRealmShim', () => {
  it('schedules on the main window while it is visible', async () => {
    const portal = openPortal()
    visible.add(portal)
    const portalTimeout = vi.spyOn(portal, 'setTimeout')

    await sleep(0)

    expect(portalTimeout).not.toHaveBeenCalled()
  })

  it('runs timers and frames on a visible portal while main is hidden', async () => {
    const portal = openPortal()
    visible.delete(window)
    visible.add(portal)
    const portalTimeout = vi.spyOn(portal, 'setTimeout')
    const portalFrame = vi.spyOn(portal, 'requestAnimationFrame')

    await sleep(0)
    const time = await new Promise<number>((resolve) => {
      requestAnimationFrame(resolve)
    })

    expect(portalTimeout).toHaveBeenCalledTimes(1)
    expect(portalFrame).toHaveBeenCalledTimes(1)
    expect(Math.abs(time - performance.now())).toBeLessThan(1000)
  })

  it('cancels a timer scheduled on a portal', async () => {
    const portal = openPortal()
    visible.delete(window)
    visible.add(portal)
    const run = vi.fn()

    clearTimeout(setTimeout(run, 0))
    await sleep(10)

    expect(run).not.toHaveBeenCalled()
  })

  it('moves pending timers back to main when the portal closes', async () => {
    const portal = window.open('about:blank', '_blank', 'width=320,height=240')
    if (portal === null) {
      throw new Error('the browser blocked the popup')
    }
    const unregister = registerPortalWindow(portal)
    visible.delete(window)
    visible.add(portal)
    const run = vi.fn()
    setTimeout(run, 20)

    visible.add(window)
    unregister()
    portal.close()

    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
  })
})
