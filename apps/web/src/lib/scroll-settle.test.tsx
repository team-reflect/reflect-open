import { afterEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { mouse } from 'vitest-browser-commands/playwright'
import { watchScrollSettle } from '@/lib/scroll-settle.ts'
import { scrollElement, touch } from '@/test-utils/scroll.ts'
import { sleep, returnTrue } from '@ocavue/utils'

/**
 * Settle reports for a native scroller: one report per scroll, never while a
 * finger is down, at once where the caller can tell the scroll is over, and a
 * count of the gestures that started on the element.
 */

const listeners = { controller: new AbortController() }

function mountScroller(): HTMLElement {
  const element = document.createElement('div')
  element.style.cssText = 'width: 100px; height: 20px; overflow-x: auto'
  element.innerHTML = '<div style="width: 300px; height: 10px"></div>'
  document.body.append(element)
  return element
}

afterEach(() => {
  listeners.controller.abort()
  listeners.controller = new AbortController()
  document.body.replaceChildren()
})

describe('watchScrollSettle', () => {
  it('reports once after a scroll that no finger started', async () => {
    const element = mountScroller()
    const onSettle = vi.fn()
    watchScrollSettle({ element, onSettle, signal: listeners.controller.signal })

    element.scrollLeft = 50

    await vi.waitFor(() => expect(onSettle).toHaveBeenCalledOnce())
  })

  it('waits for the finger to lift, then reports', async () => {
    const element = mountScroller()
    const onSettle = vi.fn()
    const watch = watchScrollSettle({ element, onSettle, signal: listeners.controller.signal })

    await touch(element, 'start')
    await scrollElement({ element, left: 50 })
    expect(watch.isTouching()).toBe(true)
    expect(onSettle).not.toHaveBeenCalled()

    await touch(element, 'end')

    await vi.waitFor(() => expect(onSettle).toHaveBeenCalledOnce())
  })

  it('stops touching when a finger lifts from a removed node', async () => {
    const element = mountScroller()
    const watch = watchScrollSettle({
      element,
      onSettle: vi.fn(),
      signal: listeners.controller.signal,
    })
    const child = element.firstElementChild!

    await touch(child, 'start')
    child.remove()
    await touch(child, 'end')

    expect(watch.isTouching()).toBe(false)
  })

  it('reports on touchend with no scroll after it once the element is settled', async () => {
    const element = mountScroller()
    const onSettle = vi.fn()
    watchScrollSettle({
      element,
      onSettle,
      signal: listeners.controller.signal,
      isSettled: () => element.scrollLeft <= 1,
    })

    await touch(element, 'start')
    element.scrollLeft = 50
    await scrollElement({ element, left: 0 })
    // Longer than the quiet time, so only the touchend can report.
    await sleep(200)
    expect(onSettle).not.toHaveBeenCalled()

    await touch(element, 'end')

    expect(onSettle).toHaveBeenCalledOnce()
  })

  it('reports a settled scroll at once, without the quiet time', () => {
    const element = mountScroller()
    const onSettle = vi.fn()
    watchScrollSettle({
      element,
      onSettle,
      signal: listeners.controller.signal,
      isSettled: returnTrue,
    })

    element.dispatchEvent(new Event('scroll'))

    expect(onSettle).toHaveBeenCalledOnce()
  })

  it('does not report again when a settled snap moves on inside the settled range', async () => {
    const element = mountScroller()
    const onSettle = vi.fn()
    watchScrollSettle({
      element,
      onSettle,
      signal: listeners.controller.signal,
      isSettled: () => element.scrollLeft <= 1,
    })

    await touch(element, 'start')
    element.scrollLeft = 50
    await touch(element, 'end')
    await scrollElement({ element, left: 1 })
    expect(onSettle).toHaveBeenCalledOnce()

    await scrollElement({ element, left: 0 })

    expect(onSettle).toHaveBeenCalledOnce()
  })

  it('reports a wheel scroll that comes right after an early report', async () => {
    const element = mountScroller()
    const onSettle = vi.fn()
    watchScrollSettle({
      element,
      onSettle,
      signal: listeners.controller.signal,
      isSettled: () => element.scrollLeft <= 1,
    })
    element.scrollLeft = 50
    await vi.waitFor(() => expect(onSettle).toHaveBeenCalledOnce())
    await scrollElement({ element, left: 1 })
    expect(onSettle).toHaveBeenCalledTimes(2)

    await userEvent.wheel(element, { delta: { x: -1 } })

    await vi.waitFor(() => expect(onSettle).toHaveBeenCalledTimes(3))
    expect(element.scrollLeft).toBe(0)
  })

  it('reports a scroll inside the settled range once the quiet time has passed', async () => {
    const element = mountScroller()
    const onSettle = vi.fn()
    watchScrollSettle({
      element,
      onSettle,
      signal: listeners.controller.signal,
      isSettled: () => element.scrollLeft <= 1,
    })
    await scrollElement({ element, left: 1, touch: true })
    expect(onSettle).toHaveBeenCalledOnce()

    await sleep(200)
    await scrollElement({ element, left: 0 })

    expect(onSettle).toHaveBeenCalledTimes(2)
  })

  it('reports a release when the finger lifts from a scrolling touch, and not from a tap', async () => {
    const element = mountScroller()
    const onRelease = vi.fn()
    watchScrollSettle({
      element,
      onSettle: vi.fn(),
      onRelease,
      signal: listeners.controller.signal,
    })

    await touch(element, 'start')
    await touch(element, 'end')
    expect(onRelease).not.toHaveBeenCalled()

    await touch(element, 'start')
    await scrollElement({ element, left: 50 })
    expect(onRelease).not.toHaveBeenCalled()
    await touch(element, 'end')
    expect(onRelease).toHaveBeenCalledOnce()
  })

  it('reports a press end when the last finger lifts, after a tap too', async () => {
    const element = mountScroller()
    const onPressEnd = vi.fn()
    const watch = watchScrollSettle({
      element,
      onSettle: vi.fn(),
      onPressEnd: () => {
        onPressEnd(watch.isTouching())
      },
      signal: listeners.controller.signal,
    })

    await touch(element, 'start')
    expect(onPressEnd).not.toHaveBeenCalled()
    await touch(element, 'end')
    expect(onPressEnd).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('counts a scrolling touch and a wheel as gestures, and a tap or a program scroll as none', async () => {
    const element = mountScroller()
    const watch = watchScrollSettle({
      element,
      onSettle: vi.fn(),
      signal: listeners.controller.signal,
    })
    expect(watch.gestures()).toBe(0)

    await scrollElement({ element, left: 50 })
    expect(watch.gestures()).toBe(0)

    await touch(element, 'start')
    await touch(element, 'end')
    expect(watch.gestures()).toBe(0)

    await scrollElement({ element, left: 80, touch: true })
    expect(watch.gestures()).toBe(1)

    await userEvent.wheel(element, { delta: { x: 10 } })
    await vi.waitFor(() => expect(watch.gestures()).toBeGreaterThan(1))
  })

  describe('mouse drag', () => {
    // The drag axis comes from `scroll-snap-type`, set by a class as in the app.
    // The scroll range is short enough that one drag across the element passes
    // half of it.
    function mountSnapScroller(): HTMLElement {
      const style = document.createElement('style')
      style.textContent = '.snap-x { scroll-snap-type: x mandatory }'
      const element = mountScroller()
      element.className = 'snap-x'
      // Snap targets at both ends of the range, as in a drawer.
      element.innerHTML = `
        <div style="position: relative; width: 250px; height: 10px">
          <i style="position: absolute; left: 0; width: 1px; scroll-snap-align: start"></i>
          <i style="position: absolute; left: 150px; width: 1px; scroll-snap-align: start"></i>
        </div>`
      document.head.append(style)
      listeners.controller.signal.addEventListener('abort', () => style.remove())
      return element
    }

    // Moves the real mouse to `x` px from the left edge of `element`.
    async function mouseTo(element: Element, x: number): Promise<void> {
      const box = element.getBoundingClientRect()
      await mouse.move(box.left + x, box.top + 5, { steps: 5 })
    }

    it('scrolls with the mouse, then settles at the nearer end', async () => {
      const element = mountSnapScroller()
      const onSettle = vi.fn()
      const onClick = vi.fn()
      element.addEventListener('click', onClick)
      const watch = watchScrollSettle({ element, onSettle, signal: listeners.controller.signal })

      await mouseTo(element, 95)
      await mouse.down()
      await mouseTo(element, 45)
      expect(element.scrollLeft).toBe(50)
      expect(element.style.scrollSnapType).toBe('none')
      expect(watch.isTouching()).toBe(true)
      expect(watch.gestures()).toBe(1)
      // Past half of the range.
      await mouseTo(element, 5)
      await mouse.up()

      await vi.waitFor(() => expect(onSettle).toHaveBeenCalledOnce())
      expect(element.style.scrollSnapType).toBe('')
      expect(element.scrollLeft).toBe(150)
      expect(watch.isTouching()).toBe(false)
      expect(onClick).not.toHaveBeenCalled()
    })

    it('reports a release at once, and a press end after the release scroll settles', async () => {
      const element = mountSnapScroller()
      const calls: string[] = []
      watchScrollSettle({
        element,
        onSettle: () => {
          calls.push('settle')
        },
        onRelease: () => {
          calls.push('release')
        },
        onPressEnd: () => {
          calls.push('press end')
        },
        signal: listeners.controller.signal,
      })

      await mouseTo(element, 95)
      await mouse.down()
      await mouseTo(element, 45)
      await mouse.up()
      expect(calls).toEqual(['release'])

      await vi.waitFor(() => expect(calls).toEqual(['release', 'settle', 'press end']))
    })

    it('reports a press end and no release when a click is released', async () => {
      const element = mountSnapScroller()
      const onRelease = vi.fn()
      const onPressEnd = vi.fn()
      watchScrollSettle({
        element,
        onSettle: vi.fn(),
        onRelease,
        onPressEnd,
        signal: listeners.controller.signal,
      })

      await mouseTo(element, 50)
      await mouse.down()
      expect(onPressEnd).not.toHaveBeenCalled()
      await mouse.up()
      expect(onPressEnd).toHaveBeenCalledOnce()
      expect(onRelease).not.toHaveBeenCalled()
    })

    it('settles at the snap target nearest the release, not only at an end', async () => {
      const element = mountSnapScroller()
      element.firstElementChild?.insertAdjacentHTML(
        'beforeend',
        '<i style="position: absolute; left: 60px; width: 1px; scroll-snap-align: start"></i>',
      )
      const onSettle = vi.fn()
      watchScrollSettle({ element, onSettle, signal: listeners.controller.signal })

      await mouseTo(element, 95)
      await mouse.down()
      await mouseTo(element, 45)
      expect(element.scrollLeft).toBe(50)
      await mouse.up()

      await vi.waitFor(() => expect(onSettle).toHaveBeenCalledOnce())
      expect(element.scrollLeft).toBe(60)
    })

    it('leaves a click under the drag distance alone', async () => {
      const element = mountSnapScroller()
      const onSettle = vi.fn()
      const onClick = vi.fn((event: MouseEvent) => event.defaultPrevented)
      element.addEventListener('click', onClick)
      watchScrollSettle({ element, onSettle, signal: listeners.controller.signal })

      await mouseTo(element, 50)
      await mouse.down()
      await mouseTo(element, 48)
      await mouse.up()

      expect(element.scrollLeft).toBe(0)
      expect(onClick).toHaveReturnedWith(false)
      await sleep(200)
      expect(onSettle).not.toHaveBeenCalled()
    })

    it('stops following the mouse when the watch aborts mid-drag', async () => {
      const element = mountSnapScroller()
      watchScrollSettle({ element, onSettle: vi.fn(), signal: listeners.controller.signal })

      await mouseTo(element, 95)
      await mouse.down()
      await mouseTo(element, 45)
      listeners.controller.abort()
      const left = element.scrollLeft
      await mouseTo(element, 5)
      await mouse.up()

      expect(element.scrollLeft).toBe(left)
      expect(element.style.scrollSnapType).toBe('')
    })

    it('lets a new press take over from a release scroll', async () => {
      const element = mountSnapScroller()
      const onSettle = vi.fn()
      const watch = watchScrollSettle({ element, onSettle, signal: listeners.controller.signal })

      await mouseTo(element, 95)
      await mouse.down()
      await mouseTo(element, 45)
      await mouse.up()
      // A second press during the release scroll.
      await mouse.down()
      await mouseTo(element, 5)
      await sleep(200)

      expect(watch.isTouching()).toBe(true)
      expect(onSettle).not.toHaveBeenCalled()
      await mouse.up()
      await vi.waitFor(() => expect(onSettle).toHaveBeenCalledOnce())
    })

    it('ends a drag on `pointercancel`', async () => {
      const element = mountSnapScroller()
      const onSettle = vi.fn()
      const watch = watchScrollSettle({ element, onSettle, signal: listeners.controller.signal })

      await mouseTo(element, 95)
      await mouse.down()
      await mouseTo(element, 45)
      // A real mouse cannot cancel its pointer.
      window.dispatchEvent(new PointerEvent('pointercancel', { pointerType: 'mouse' }))

      await vi.waitFor(() => expect(onSettle).toHaveBeenCalledOnce())
      expect(watch.isTouching()).toBe(false)
      expect(element.style.scrollSnapType).toBe('')
      await mouse.up()
    })

    it('stops following the mouse once the button is up', async () => {
      const element = mountSnapScroller()
      watchScrollSettle({ element, onSettle: vi.fn(), signal: listeners.controller.signal })

      await mouseTo(element, 95)
      await mouse.down()
      await mouseTo(element, 45)
      await mouse.up()
      const scrollTo = vi.spyOn(element, 'scrollTo')
      await mouseTo(element, 5)

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('starts a drag only on the drag handle', async () => {
      const element = mountSnapScroller()
      const handle = document.createElement('div')
      handle.style.cssText = 'width: 20px; height: 10px; margin-left: 80px'
      element.firstElementChild!.append(handle)
      watchScrollSettle({
        element,
        onSettle: vi.fn(),
        signal: listeners.controller.signal,
        dragHandle: handle,
      })

      await mouseTo(element, 50)
      await mouse.down()
      await mouseTo(element, 5)
      await mouse.up()
      expect(element.scrollLeft).toBe(0)

      await mouseTo(element, 90)
      await mouse.down()
      await mouseTo(element, 40)

      expect(element.scrollLeft).toBe(50)
      await mouse.up()
    })

    it('leaves the press to a control, so it still gets `mousedown`', async () => {
      const element = mountSnapScroller()
      const control = document.createElement('button')
      control.style.cssText = 'display: block; width: 100px; height: 10px; padding: 0; border: 0'
      element.firstElementChild!.append(control)
      const onMouseDown = vi.fn()
      control.addEventListener('mousedown', onMouseDown)
      watchScrollSettle({ element, onSettle: vi.fn(), signal: listeners.controller.signal })

      await mouseTo(element, 50)
      await mouse.down()
      await mouse.up()

      expect(onMouseDown).toHaveBeenCalledOnce()
    })

    it('starts no drag on a text field', async () => {
      const element = mountSnapScroller()
      const field = document.createElement('input')
      field.style.cssText = 'width: 100px; height: 10px; padding: 0; border: 0'
      element.firstElementChild!.append(field)
      watchScrollSettle({ element, onSettle: vi.fn(), signal: listeners.controller.signal })

      await mouseTo(element, 95)
      await mouse.down()
      await mouseTo(element, 45)
      await mouse.up()

      expect(element.scrollLeft).toBe(0)
    })

    it('starts no drag with a `null` drag handle', async () => {
      const element = mountSnapScroller()
      watchScrollSettle({
        element,
        onSettle: vi.fn(),
        signal: listeners.controller.signal,
        dragHandle: null,
      })

      await mouseTo(element, 95)
      await mouse.down()
      await mouseTo(element, 45)
      await mouse.up()

      expect(element.scrollLeft).toBe(0)
    })
  })

  it('stops reporting after abort', async () => {
    const element = mountScroller()
    const onSettle = vi.fn()
    watchScrollSettle({ element, onSettle, signal: listeners.controller.signal })
    listeners.controller.abort()

    element.scrollLeft = 50

    await sleep(200)
    expect(onSettle).not.toHaveBeenCalled()
  })
})
