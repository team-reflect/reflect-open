import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { getIsComposing } from '@meowdown/core'
import type { WritableStore } from '@reflect/core'
import { watchScrollSettle, type ScrollSettleWatch } from '@/lib/scroll-settle.ts'
import { cn } from '@/lib/utils.ts'
import { hapticImpactLight } from '@/mobile/haptics.ts'
import { useMobileServices } from '@/mobile/mobile-services.ts'
import { useRevealedRow } from '@/mobile/revealed-row.ts'
import { usePrefersReducedMotion } from '@/mobile/use-reduced-motion.ts'
import './swipe-row.css'

/**
 * One action behind a swipe row: an icon-and-caption pill.
 */
export interface SwipeAction {
  icon: ReactNode
  /**
   * The short caption beside the icon.
   */
  label: string
  ariaLabel: string
  destructive?: boolean | undefined
  onSelect: () => void
}

interface SwipeRowProps {
  /**
   * The key of the list's one open row, `null` when every row is closed.
   */
  openRowKeyStore: WritableStore<string | null>
  rowKey: string
  actions: readonly SwipeAction[]
  /**
   * Whether a swipe past the threshold runs the last action on release.
   */
  fullSwipe?: boolean | undefined
  children: ReactNode
}

/**
 * An iOS-style swipe-action row on native horizontal scrolling. The row
 * surface and a trailing anchor are the two snap positions (closed, open), and
 * the actions stay pinned under the surface with `position: sticky`. The
 * browser runs the drag, the release decision, and the snap; the row reports
 * where it settled and scrolls itself when it opens or closes from outside.
 * A tap on an action closes the row and runs the action; a tap on an open
 * row only closes it.
 *
 * With `fullSwipe`, the scroll range goes on past the open position up to the
 * width of the row, and the last action stretches. A finger that moves the row
 * past the threshold arms it, and an armed row has no open snap position, so a
 * release runs the last action and snaps the row closed.
 */
export function SwipeRow({
  openRowKeyStore,
  rowKey,
  actions,
  fullSwipe: fullSwipeOption,
  children,
}: SwipeRowProps): ReactElement {
  const fullSwipe = fullSwipeOption ?? false
  const { haptics } = useMobileServices()
  const { revealed, reveal, close, beginInteraction } = useRevealedRow(openRowKeyStore, rowKey)
  const reducedMotion = usePrefersReducedMotion()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const watchRef = useRef<ScrollSettleWatch | null>(null)
  const positionedRef = useRef(false)
  // Where the row was when a press held back a placement, or `null`.
  const heldAtRef = useRef<number | null>(null)
  // A press on the row is down, from its pointer down to its release.
  const pressedRef = useRef(false)
  const lastAction = actions.at(-1)

  // Moves the row to the position `revealed` gives. A finger on the row owns
  // its position, so the move waits until the press ends.
  const place = useEffectEvent((instant: boolean): void => {
    const scroller = scrollerRef.current
    const actionsBox = actionsRef.current
    if (scroller === null || actionsBox === null) {
      return
    }
    if (watchRef.current?.isTouching() === true) {
      heldAtRef.current = scroller.scrollLeft
      return
    }
    heldAtRef.current = null
    // An open row keeps the swipe styles, also when the row remounts open.
    if (revealed) {
      activate(scroller, actionsBox)
    }
    const left = revealed ? actionsBox.offsetWidth : 0
    if (Math.round(scroller.scrollLeft) !== left) {
      scroller.scrollTo({ left, behavior: instant || reducedMotion ? 'instant' : 'smooth' })
    }
  })

  // Arms the full swipe while a press holds the row past the threshold. The
  // state stays as the finger left it until the row settles.
  const updateArmed = useEffectEvent((scroller: HTMLElement, actionsBox: HTMLElement) => {
    if (!fullSwipe || !pressedRef.current) {
      return
    }
    const armed = scroller.scrollLeft > getFullSwipeLeft(scroller, actionsBox)
    if (armed === scroller.hasAttribute('data-armed')) {
      return
    }
    scroller.toggleAttribute('data-armed', armed)
    hapticImpactLight(haptics)
  })

  const release = useEffectEvent((scroller: HTMLElement) => {
    pressedRef.current = false
    if (scroller.hasAttribute('data-armed')) {
      lastAction?.onSelect()
    }
  })

  const reportSettled = useEffectEvent((scroller: HTMLElement, actionsBox: HTMLElement) => {
    // A released row rests at a snap position. A row that rests anywhere else
    // is under a finger: iOS sends no touch events for a finger that lands on
    // a row in motion.
    if (!isAtSnapPosition(scroller, actionsBox)) {
      return
    }
    // An armed row ran its action on release.
    scroller.removeAttribute('data-armed')
    const open = scroller.scrollLeft >= actionsBox.offsetWidth / 2
    if (open && !revealed) {
      reveal()
    } else if (!open && revealed) {
      close()
    }
  })

  // A horizontal trackpad swipe starts an interaction like a press does.
  const handleWheel = useEffectEvent((event: WheelEvent) => {
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      beginInteraction()
    }
  })

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const actionsBox = actionsRef.current
    if (scroller === null || actionsBox === null) {
      return
    }
    const controller = new AbortController()
    // Any horizontal scroll (finger, trackpad, keyboard) turns on the swipe styles.
    scroller.addEventListener(
      'scroll',
      () => {
        activate(scroller, actionsBox)
        updateArmed(scroller, actionsBox)
      },
      { passive: true, signal: controller.signal },
    )
    // A cancelled touch never runs the full swipe. The capture phase runs
    // before the release that the settle watch hears on the touch target.
    scroller.addEventListener(
      'touchcancel',
      () => {
        scroller.removeAttribute('data-armed')
      },
      { capture: true, passive: true, signal: controller.signal },
    )
    scroller.addEventListener('wheel', handleWheel, { passive: true, signal: controller.signal })
    // A row that rests where a press held back a placement runs that
    // placement again. Returns whether it did.
    const placeHeld = (): boolean => {
      if (heldAtRef.current !== scroller.scrollLeft) {
        return false
      }
      place(false)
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
          reportSettled(scroller, actionsBox)
        }
      },
      onRelease: () => release(scroller),
      // A press that ends without moving the row usually leaves no settle
      // report, so the placement it held back runs again.
      onPressEnd: () => {
        pressedRef.current = false
        placeHeld()
      },
      signal: controller.signal,
    })
    return () => {
      controller.abort()
      watchRef.current = null
    }
  }, [])

  // Keeps the scroll position in sync with `revealed`. The first placement
  // runs before paint, so a remounted open row never animates in.
  useLayoutEffect(() => {
    const first = !positionedRef.current
    positionedRef.current = true
    place(first)
  }, [revealed])

  // A tap or key press on an open row only closes it.
  const closeInstead = (event: ReactMouseEvent | ReactKeyboardEvent): void => {
    if (!revealed) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    close()
  }

  const stretchClassName = lastAction?.destructive === true ? 'bg-destructive' : 'bg-accent'

  return (
    <div
      ref={scrollerRef}
      data-slot="swipe-row"
      // Marks a horizontal scroller.
      data-scroll-x=""
      data-full-swipe={fullSwipe ? '' : undefined}
      onPointerDown={(event) => {
        if (event.isPrimary) {
          pressedRef.current = true
          beginInteraction()
        }
      }}
      className="swipe-row pager-x flex h-full overflow-x-auto"
    >
      <div
        onClickCapture={closeInstead}
        onKeyDownCapture={(event) => {
          if ((event.key === 'Enter' || event.key === ' ') && !getIsComposing()) {
            closeInstead(event)
          }
        }}
        // The edge shadow lies past both side edges, so it shows only on a moved row.
        className="swipe-row-surface relative z-10 w-full flex-none snap-start bg-surface-canvas shadow-edge"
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
        <div className="flex gap-2 px-2">
          {actions.map((action) => (
            <SwipeActionButton
              key={action.label}
              action={action}
              armedLabel={fullSwipe && action === lastAction}
              onClick={() => {
                close()
                action.onSelect()
              }}
            />
          ))}
        </div>
        {fullSwipe ? (
          <div className="swipe-row-stretch">
            <span className={cn('swipe-row-stretch-slice', stretchClassName)}></span>
            <span className="swipe-row-stretch-cap">
              <span className={stretchClassName}></span>
            </span>
          </div>
        ) : null}
      </div>
      <span
        // The open snap position (see `swipe-row.css`). 1px wide because WebKit
        // ignores zero-width snap areas; `-ml-px` cancels the extra pixel. See
        // also https://github.com/team-reflect/reflect-open/pull/1926
        aria-hidden
        className="swipe-row-open -ml-px w-px flex-none"
      ></span>
    </div>
  )
}

interface SwipeActionButtonProps {
  action: SwipeAction
  /**
   * Whether the pill carries the label that an armed row shows at its
   * leading edge.
   */
  armedLabel: boolean
  onClick: () => void
}

/**
 * One icon-and-caption pill beside a swiped list row. The button fills the row
 * height, so a tap above or below the pill still counts.
 */
function SwipeActionButton({ action, armedLabel, onClick }: SwipeActionButtonProps): ReactElement {
  const content = (
    <span className="flex items-center gap-1">
      {action.icon}
      <span aria-hidden>{action.label}</span>
    </span>
  )
  return (
    <button
      type="button"
      className="swipe-action flex items-center active:opacity-70"
      aria-label={action.ariaLabel}
      onClick={onClick}
    >
      <span
        className={cn(
          'relative flex h-9 items-center rounded-full px-3 text-sm font-medium text-text-on-brand',
          action.destructive === true ? 'bg-destructive' : 'bg-accent',
        )}
      >
        <span className="swipe-action-label">{content}</span>
        {armedLabel ? (
          <span className="swipe-action-armed-label absolute inset-y-0 left-3 flex">{content}</span>
        ) : null}
      </span>
    </button>
  )
}

/**
 * Turns on the swipe styles in `swipe-row.css`. A full-swipe row places its
 * animations by the open position.
 */
function activate(scroller: HTMLElement, actionsBox: HTMLElement): void {
  if (scroller.hasAttribute('data-full-swipe')) {
    const open = `${actionsBox.getBoundingClientRect().width}px`
    if (scroller.style.getPropertyValue('--swipe-row-open') !== open) {
      scroller.style.setProperty('--swipe-row-open', open)
    }
  }
  scroller.dataset.active = ''
}

/**
 * Whether the row is closed or open.
 */
function isAtSnapPosition(scroller: HTMLElement, actionsBox: HTMLElement): boolean {
  return [0, actionsBox.offsetWidth].some(
    (position) => Math.abs(scroller.scrollLeft - position) < 1,
  )
}

/**
 * The scroll position past which a full swipe is armed: halfway between the
 * open position (the width of the actions) and the end of the scroll range.
 */
function getFullSwipeLeft(scroller: HTMLElement, actionsBox: HTMLElement): number {
  return (actionsBox.offsetWidth + scroller.scrollWidth - scroller.clientWidth) / 2
}
