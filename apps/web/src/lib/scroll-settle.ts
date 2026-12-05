import { anySignal } from '@/lib/any-signal.ts'

/**
 * Quiet time after the last scroll event before a scroll counts as settled.
 */
const SETTLE_IDLE_MS = 120

/**
 * Mouse travel before a press becomes a drag, so a click stays a click.
 */
const DRAG_THRESHOLD_PX = 4

/**
 * Press targets that keep their own meaning (focus, caret, text selection) and
 * start no mouse drag.
 */
const NO_DRAG_SELECTOR = 'input, textarea, select, [contenteditable]'

export interface ScrollSettleOptions {
  /**
   * The scroller to watch. Its `scroll-snap-type` axis is the mouse drag axis.
   */
  element: HTMLElement
  onSettle: () => void
  /**
   * Called when the last finger lifts from a touch that scrolled the element,
   * or when a mouse drag is released. A settle report always follows.
   */
  onRelease?: (() => void) | undefined
  /**
   * Called when a press on the element ends: the last finger lifts, a mouse
   * click is released, or the release scroll of a mouse drag stops. It runs
   * after any settle report of that press, with `isTouching` already false.
   */
  onPressEnd?: (() => void) | undefined
  /**
   * Stops the watch and any mouse drag in progress.
   */
  signal: AbortSignal
  /**
   * Whether the element already rests where no further scroll can follow, for
   * example a pager at its first page. When this returns true on a `scroll` or
   * `touchend` with no finger down, the report runs at once instead of after
   * the quiet time.
   */
  isSettled?: (() => boolean) | undefined
  /**
   * Where a mouse drag may start. Defaults to `element`. `null` starts no
   * mouse drag.
   */
  dragHandle?: HTMLElement | null | undefined
}

export interface ScrollSettleWatch {
  /**
   * True while a finger that landed on the element is down, or a mouse drag
   * and its release scroll are running.
   */
  isTouching: () => boolean
  /**
   * How many gestures (a touch that scrolled the element, a wheel event, a
   * mouse drag) have started on the element. A tap counts as none. A caller
   * that remembers the count at one rest can tell whether a later rest
   * follows a gesture or a scroll that code, focus, or the engine started.
   */
  gestures: () => number
}

/**
 * Calls `onSettle` each time `element` stops scrolling with no finger down:
 * after a swipe, its momentum, and its snap, or after a scroll that code,
 * focus, or a re-snap started. `scrollend` reports early where the engine has
 * it; a quiet-time timer covers the engines without it.
 *
 * A mouse drag scrolls the element the way a finger does: snapping is off
 * from the first move until the release scroll stops, and on release the
 * element scrolls smoothly to the snap position the browser picks from there.
 * The drag and that scroll count as one gesture.
 */
export function watchScrollSettle({
  element,
  onSettle,
  onRelease,
  onPressEnd,
  signal,
  isSettled,
  dragHandle = element,
}: ScrollSettleOptions): ScrollSettleWatch {
  const fingers = new Set<number>()
  let mouseDragging = false
  let gestures = 0
  // The touch in progress has scrolled the element, so it counted as a gesture.
  let touchScrolled = false
  let pending = false
  let timer: ReturnType<typeof setTimeout> | undefined
  // A scroll was reported early because the element was settled. A snap
  // animation can still move inside the settled range (to 0 after 1); those
  // frames belong to the reported scroll.
  let snapTail = false
  let snapTailTimer: ReturnType<typeof setTimeout> | undefined
  // The current mouse press, from `pointerdown` until its release scroll stops.
  let press: AbortController | undefined
  // The current touch gesture, from the first finger down until the last lifts.
  let gesture = new AbortController()

  const isTouching = (): boolean => fingers.size > 0 || mouseDragging
  const endSnapTail = (): void => {
    snapTail = false
    clearTimeout(snapTailTimer)
  }
  const extendSnapTail = (): void => {
    snapTail = true
    clearTimeout(snapTailTimer)
    snapTailTimer = setTimeout(endSnapTail, SETTLE_IDLE_MS)
  }
  const flush = (): void => {
    clearTimeout(timer)
    if (!pending || isTouching()) {
      return
    }
    pending = false
    onSettle()
  }
  const settleOrWait = (): void => {
    if (isSettled?.() ?? false) {
      flush()
      extendSnapTail()
      return
    }
    clearTimeout(timer)
    timer = setTimeout(flush, SETTLE_IDLE_MS)
  }

  element.addEventListener(
    'touchstart',
    (event: TouchEvent) => {
      if (fingers.size === 0) {
        gesture = new AbortController()
        touchScrolled = false
      }
      for (const touch of event.changedTouches) {
        fingers.add(touch.identifier)
      }
      // `touchend` fires on the node the finger landed on, and does not bubble
      // to `element` once that node is removed, so the listeners go on the node.
      const target: GlobalEventHandlers | null =
        event.target instanceof HTMLElement || event.target instanceof SVGElement
          ? event.target
          : null
      target?.addEventListener('touchend', release, { passive: true, signal: gesture.signal })
      target?.addEventListener('touchcancel', release, { passive: true, signal: gesture.signal })
      endSnapTail()
    },
    { passive: true, signal },
  )
  const release = (event: TouchEvent): void => {
    for (const touch of event.changedTouches) {
      fingers.delete(touch.identifier)
    }
    if (fingers.size > 0) {
      return
    }
    gesture.abort()
    if (touchScrolled) {
      onRelease?.()
    }
    if (!mouseDragging && pending) {
      settleOrWait()
    }
    onPressEnd?.()
  }
  element.addEventListener(
    'wheel',
    () => {
      gestures += 1
      endSnapTail()
    },
    { passive: true, signal },
  )
  element.addEventListener(
    'scroll',
    () => {
      if (fingers.size > 0 && !touchScrolled) {
        touchScrolled = true
        gestures += 1
      }
      if (snapTail) {
        if (isSettled?.() ?? false) {
          extendSnapTail()
          return
        }
        endSnapTail()
      }
      pending = true
      if (isTouching()) {
        // The finger decides; `touchend` checks again.
        clearTimeout(timer)
        return
      }
      settleOrWait()
    },
    { passive: true, signal },
  )
  element.addEventListener('scrollend', flush, { signal })
  dragHandle?.addEventListener('pointerdown', (down) => dragWithMouse(down), { signal })
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer)
      clearTimeout(snapTailTimer)
      gesture.abort()
    },
    { once: true },
  )

  // One press, from `pointerdown` until the release scroll stops. Aborting
  // the press undoes everything it set.
  function dragWithMouse(down: PointerEvent): void {
    if (down.pointerType !== 'mouse' || down.button !== 0) {
      return
    }
    // A new press ends the last one first: the last press may still hold the
    // inline snap type the axis comes from. A release scroll it cuts short
    // still settles.
    press?.abort()
    if (pending) {
      settleOrWait()
    }
    const axis = snapAxis(element)
    if (!axis || (down.target instanceof Element && down.target.closest(NO_DRAG_SELECTOR))) {
      return
    }
    const x = axis === 'x'
    const position = (): number => (x ? element.scrollLeft : element.scrollTop)
    const pointer = (event: PointerEvent): number => (x ? event.clientX : event.clientY)
    const start = position()
    const origin = pointer(down)
    let dragging = false
    let quiet: ReturnType<typeof setTimeout> | undefined
    const controller = new AbortController()
    press = controller
    const pressSignal = anySignal([signal, controller.signal])
    // Stops text selection and native drag and drop, and leaves the press
    // itself to the control under it: a `preventDefault` on `pointerdown`
    // would cancel its `mousedown`.
    for (const type of ['selectstart', 'dragstart']) {
      window.addEventListener(type, (event) => event.preventDefault(), {
        capture: true,
        signal: pressSignal,
      })
    }
    // The button is down: from `pointerdown` until `pointerup` or `pointercancel`.
    const released = new AbortController()
    const held = anySignal([pressSignal, released.signal])
    pressSignal.addEventListener(
      'abort',
      () => {
        clearTimeout(quiet)
        mouseDragging = false
        element.style.scrollSnapType = ''
      },
      { once: true },
    )
    const finish = (): void => {
      controller.abort()
      flush()
      onPressEnd?.()
    }

    // On the window, so the drag goes on when the mouse leaves the element.
    window.addEventListener(
      'pointermove',
      (move) => {
        const delta = pointer(move) - origin
        if (!dragging && Math.abs(delta) < DRAG_THRESHOLD_PX) {
          return
        }
        if (!dragging) {
          dragging = true
          mouseDragging = true
          gestures += 1
          endSnapTail()
          element.style.scrollSnapType = 'none'
        }
        element.scrollTo({ [x ? 'left' : 'top']: start - delta, behavior: 'instant' })
      },
      { signal: held },
    )
    // `pointercancel` ends the press like `pointerup`, so a lost pointer cannot
    // hold the element.
    const release = (): void => {
      released.abort()
      if (!dragging) {
        controller.abort()
        onPressEnd?.()
        return
      }
      suppressNextClick()
      onRelease?.()
      // Snap turned back on moves the element to its snap position at the next
      // layout, which the read forces. Safari makes that move a jump
      // (docs/mobile-motion.md), so snap goes off again within the same task,
      // before a frame paints, and stays off until the smooth scroll there stops.
      const from = position()
      element.style.scrollSnapType = ''
      const end = position()
      element.style.scrollSnapType = 'none'
      console.log(`[release] from=${from} end=${end} snapType=${getComputedStyle(element).scrollSnapType}`)
      element.scrollTo({ [x ? 'left' : 'top']: from, behavior: 'instant' })
      // The press lasts until the release scroll stops: on `scrollend` at
      // `end`, or after the quiet time. A late `scrollend` from the drag
      // itself does not end it, and an interrupted scroll cannot hold it.
      const wait = (): void => {
        clearTimeout(quiet)
        quiet = setTimeout(finish, SETTLE_IDLE_MS)
      }
      element.addEventListener('scroll', wait, { passive: true, signal: pressSignal })
      element.addEventListener(
        'scrollend',
        () => {
          if (Math.abs(position() - end) < 1) {
            finish()
          }
        },
        { signal: pressSignal },
      )
      wait()
      element.scrollTo({ [x ? 'left' : 'top']: end, behavior: 'smooth' })
    }
    window.addEventListener('pointerup', release, { signal: held })
    window.addEventListener('pointercancel', release, { signal: held })
  }

  return {
    isTouching,
    gestures: () => gestures,
  }
}

/**
 * The axis of `element`'s `scroll-snap-type`, if it snaps on one axis.
 */
function snapAxis(element: HTMLElement): 'x' | 'y' | undefined {
  const type = getComputedStyle(element).scrollSnapType
  if (/^(?:x|inline)\b/.test(type)) {
    return 'x'
  }
  if (/^(?:y|block)\b/.test(type)) {
    return 'y'
  }
  return undefined
}

/**
 * Swallows the click that ends a drag, if one comes. It fires in the same task
 * as `pointerup`, so the trap is gone by the next task either way.
 */
function suppressNextClick(): void {
  const controller = new AbortController()
  window.addEventListener(
    'click',
    (event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true, once: true, signal: controller.signal },
  )
  setTimeout(() => controller.abort(), 0)
}
