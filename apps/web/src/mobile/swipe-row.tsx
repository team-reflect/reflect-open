import {
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { watchScrollSettle, type ScrollSettleWatch } from '@/lib/scroll-settle.ts'
import { cn } from '@/lib/utils.ts'
import { usePrefersReducedMotion } from '@/mobile/use-reduced-motion.ts'
import './swipe-row.css'

interface SwipeRowProps {
  revealed: boolean
  onReveal: () => void
  onClose: () => void
  /**
   * Fires on every primary pointer down, before any scroll starts, so a tap
   * triggers it too, and on every horizontal wheel event.
   */
  onBeginInteraction: () => void
  /**
   * The trailing action buttons. They stay inert until the row is revealed.
   */
  actions: ReactNode
  /**
   * Runs the last action when a full swipe settles: the finger moved the row
   * past the full-swipe threshold and lifted there. The row stays at the end
   * of its range. With it, the last action stretches while the row moves past
   * the open position.
   */
  onFullSwipe?: (() => void) | undefined
  /**
   * Called when the finger moves the row over the full-swipe threshold, in
   * either direction.
   */
  onFullSwipeArmChange?: (() => void) | undefined
  /**
   * The background of the stretched last action, e.g. `bg-destructive`.
   */
  fullSwipeClassName?: string | undefined
  /**
   * Classes for the scroller, e.g. a fixed height.
   */
  className?: string | undefined
  /**
   * Classes for the opaque surface that covers the actions.
   */
  surfaceClassName: string
  children: ReactNode
}

/**
 * An iOS-style swipe-action row on native horizontal scrolling. The row
 * surface and a trailing anchor are the two snap positions (closed, open), and
 * the actions stay pinned under the surface with `position: sticky`. The
 * browser runs the drag, the release decision, and the snap; the row reports
 * where it settled and scrolls itself when `revealed` changes. With
 * `onFullSwipe`, the scroll range goes on past the open position up to the
 * width of the row, and an armed row has a third snap position at its end.
 */
export function SwipeRow({
  revealed,
  onReveal,
  onClose,
  onBeginInteraction,
  actions,
  onFullSwipe,
  onFullSwipeArmChange,
  fullSwipeClassName,
  className,
  surfaceClassName,
  children,
}: SwipeRowProps): ReactElement {
  const reducedMotion = usePrefersReducedMotion()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const watchRef = useRef<ScrollSettleWatch | null>(null)
  const positionedRef = useRef(false)
  // Where the row was when a press held back a placement, or `null`.
  const heldAtRef = useRef<number | null>(null)
  // Bumped when a press ends without moving the row, so the placement reruns.
  const [lifts, setLifts] = useState(0)

  const beginInteraction = useEffectEvent(() => {
    onBeginInteraction()
  })

  // Arms the full swipe while the row is past the threshold. Only an armed row
  // has the snap position at the end of the scroll range, so a released row
  // moves past the threshold only when it was armed.
  const updateArmed = useEffectEvent((scroller: HTMLElement, actions: HTMLElement) => {
    if (onFullSwipe === undefined) {
      return
    }
    const armed = scroller.scrollLeft > getFullSwipeLeft(scroller, actions)
    if (armed === scroller.hasAttribute('data-armed')) {
      return
    }
    scroller.toggleAttribute('data-armed', armed)
    onFullSwipeArmChange?.()
  })

  const reportSettled = useEffectEvent((scroller: HTMLElement, actions: HTMLElement) => {
    // A released row rests at a snap position. A row that rests anywhere else
    // is under a finger: iOS sends no touch events for a finger that lands on
    // a row in motion.
    if (!isAtSnapPosition(scroller, actions)) {
      return
    }
    if (
      onFullSwipe !== undefined &&
      scroller.hasAttribute('data-armed') &&
      scroller.scrollLeft > getFullSwipeLeft(scroller, actions)
    ) {
      onFullSwipe()
      return
    }
    scroller.removeAttribute('data-armed')
    const open = scroller.scrollLeft >= actions.offsetWidth / 2
    if (open && !revealed) {
      onReveal()
    } else if (!open && revealed) {
      onClose()
    }
  })

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const actions = actionsRef.current
    if (scroller === null || actions === null) {
      return
    }
    const controller = new AbortController()
    // Any horizontal scroll (finger, trackpad, keyboard) turns on the swipe styles.
    scroller.addEventListener(
      'scroll',
      () => {
        activate(scroller, actions)
        updateArmed(scroller, actions)
      },
      { passive: true, signal: controller.signal },
    )
    // A cancelled touch never runs the full swipe.
    scroller.addEventListener(
      'touchcancel',
      () => {
        scroller.removeAttribute('data-armed')
      },
      { passive: true, signal: controller.signal },
    )
    // A horizontal trackpad swipe starts an interaction like a press does.
    scroller.addEventListener(
      'wheel',
      (event) => {
        if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
          beginInteraction()
        }
      },
      { passive: true, signal: controller.signal },
    )
    // A row that rests where a press held back a placement runs that
    // placement again. Returns whether it did.
    const placeHeld = (): boolean => {
      if (heldAtRef.current !== scroller.scrollLeft) {
        return false
      }
      setLifts((count) => count + 1)
      return true
    }
    watchRef.current = watchScrollSettle({
      element: scroller,
      onSettle: () => {
        // Ends the swipe styles once the row rests closed.
        if (Math.round(scroller.scrollLeft) === 0) {
          delete scroller.dataset.active
        }
        // A settle report can still be waiting from a scroll before the press.
        // When the press did not move the row, the held placement wins.
        const held = placeHeld()
        // The settle ends the press, so its held position never applies to a
        // later scroll.
        heldAtRef.current = null
        if (!held) {
          reportSettled(scroller, actions)
        }
      },
      // A press that ends without moving the row usually leaves no settle
      // report, so the placement it held back runs again.
      onPressEnd: placeHeld,
      signal: controller.signal,
    })
    return () => {
      controller.abort()
      watchRef.current = null
    }
  }, [])

  // A press on the row owns its position; the settle report reconciles later.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const actions = actionsRef.current
    if (scroller === null || actions === null) {
      return
    }
    if (watchRef.current?.isTouching() === true) {
      heldAtRef.current = scroller.scrollLeft
      return
    }
    heldAtRef.current = null
    // An open row keeps the swipe styles, also when the row remounts open.
    if (revealed) {
      activate(scroller, actions)
    }
    const first = !positionedRef.current
    positionedRef.current = true
    const left = revealed ? actions.offsetWidth : 0
    if (Math.round(scroller.scrollLeft) === left) {
      return
    }
    // The first placement runs before paint, so a remounted open row never animates in.
    scroller.scrollTo({ left, behavior: first || reducedMotion ? 'instant' : 'smooth' })
  }, [revealed, reducedMotion, lifts])

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (event.isPrimary) {
        onBeginInteraction()
      }
    },
    [onBeginInteraction],
  )

  return (
    <div
      ref={scrollerRef}
      data-slot="swipe-row"
      // Marks a horizontal scroller.
      data-scroll-x=""
      data-full-swipe={onFullSwipe === undefined ? undefined : ''}
      onPointerDown={onPointerDown}
      className={cn('swipe-row pager-x flex overflow-x-auto', className)}
    >
      <div
        className={cn(
          // The edge shadow lies past both side edges, so it shows only on a moved row.
          'swipe-row-surface relative z-10 w-full flex-none snap-start shadow-edge',
          surfaceClassName,
        )}
      >
        {children}
      </div>
      <div
        ref={actionsRef}
        data-slot="swipe-row-actions"
        className="swipe-row-actions sticky right-0 flex flex-none"
        aria-hidden={!revealed || undefined}
        inert={!revealed}
      >
        <div className="flex gap-2 px-2">{actions}</div>
        {onFullSwipe === undefined ? null : (
          <div className="swipe-row-stretch">
            <span className={cn('swipe-row-stretch-slice', fullSwipeClassName)}></span>
            <span className="swipe-row-stretch-cap">
              <span className={fullSwipeClassName}></span>
            </span>
          </div>
        )}
      </div>
      <span
        // The open snap point: `snap-end` stops the row at the open position.
        // 1px wide because WebKit ignores zero-width snap areas; `-ml-px` cancels
        // the extra pixel. See also https://github.com/team-reflect/reflect-open/pull/1926
        aria-hidden
        className="-ml-px w-px flex-none snap-end"
      ></span>
    </div>
  )
}

/**
 * Turns on the swipe styles in `swipe-row.css`. A full-swipe row places its
 * animations by the open position.
 */
function activate(scroller: HTMLElement, actions: HTMLElement): void {
  if (scroller.hasAttribute('data-full-swipe')) {
    const open = `${actions.getBoundingClientRect().width}px`
    if (scroller.style.getPropertyValue('--swipe-row-open') !== open) {
      scroller.style.setProperty('--swipe-row-open', open)
    }
  }
  scroller.dataset.active = ''
}

/**
 * Whether the row is closed, open, or at the end of its scroll range.
 */
function isAtSnapPosition(scroller: HTMLElement, actions: HTMLElement): boolean {
  const end = scroller.scrollWidth - scroller.clientWidth
  return [0, actions.offsetWidth, end].some(
    (position) => Math.abs(scroller.scrollLeft - position) < 1,
  )
}

/**
 * The scroll position past which a full swipe is armed: halfway between the
 * open position (the width of the actions) and the end of the scroll range.
 */
function getFullSwipeLeft(scroller: HTMLElement, actions: HTMLElement): number {
  return (actions.offsetWidth + scroller.scrollWidth - scroller.clientWidth) / 2
}
