import {
  startTransition,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { createDayWindow, dateAtIndex, indexWithin, type DayWindow } from '@reflect/app'
import { attachSnapPager, type SnapPager } from '@/lib/snap-pager.ts'
import { usePrefersReducedMotion } from '@/mobile/use-reduced-motion.ts'

/**
 * Days either side of the carousel anchor. The fixed symmetric window lets
 * the carousel page without re-anchoring in ordinary use. Only the days near
 * the selection mount a slide. Swiping within {@link RECENTER_MARGIN} of an
 * edge (or a date link beyond the window) re-anchors it around the current
 * day, so both directions stay effectively infinite (Reflect Classic parity).
 *
 * Every cell is a DOM node and a snap area, and a re-anchor re-lays them all
 * out, so the swipe cost scales linearly with this radius.
 *
 * The window does not re-center on every day change: on iOS a cell shift that
 * lands during the next gesture moves the scroller to another day
 * (docs/mobile-motion.md).
 */
export const CAROUSEL_RADIUS = 90

/**
 * How close (in slides) a settled swipe may get to a window edge before the
 * window re-centers around the current day. A swipe burst must never reach
 * the hard edge between settles.
 */
export const RECENTER_MARGIN = 30

const CAROUSEL_WINDOW: Readonly<{ past: number; future: number }> = {
  past: CAROUSEL_RADIUS,
  future: CAROUSEL_RADIUS,
}

export function shouldRecenter(
  window: DayWindow,
  index: number,
  margin: number = RECENTER_MARGIN,
): boolean {
  return index < margin || index >= window.count - margin
}

export type CarouselSync =
  | { action: 'none' }
  | { action: 'reinit'; index: number }
  | { action: 'scroll'; index: number }

export interface ReconcileInput {
  /**
   * Index of the target date in the current window, or `-1` if outside it.
   */
  index: number
  windowStart: string
  /**
   * The window start the carousel was last reconciled against.
   */
  lastWindowStart: string
  date: string
  /**
   * The day last reported back through `onSelect`, the echo guard.
   */
  reported: string
  /**
   * A date-preserving arrival must still cancel any in-flight swipe.
   */
  forceScroll: boolean
}

/**
 * Decides how the carousel follows an external `date` change:
 *
 * - `none` when the date is outside the window (`index === -1`, a re-anchor is
 *   pending), or when it is the echo of our own swipe. The carousel already
 *   shows that slide, and a redundant jump clips an animation the user may
 *   have restarted.
 * - `reinit` when the window was re-anchored (its start moved): the scroller
 *   must move onto the rebuilt cells at the target index.
 * - `scroll` for an ordinary in-window jump (calendar tap, Today, near link),
 *   or a forced same-date arrival that must cancel an in-flight swipe.
 */
export function reconcileCarousel(input: ReconcileInput): CarouselSync {
  if (input.index === -1) {
    return { action: 'none' }
  }
  if (input.windowStart !== input.lastWindowStart) {
    return { action: 'reinit', index: input.index }
  }
  if (input.forceScroll) {
    return { action: 'scroll', index: input.index }
  }
  if (input.date === input.reported) {
    return { action: 'none' }
  }
  return { action: 'scroll', index: input.index }
}

export interface DayCarousel {
  scrollerRef: RefObject<HTMLDivElement | null>
  dayWindow: DayWindow
  selectedIndex: number
  /**
   * The first and last index (inclusive) that mount a slide.
   */
  mountedRange: { low: number; high: number }
}

/**
 * Days either side of the selection and the swipe's reach that mount a slide.
 */
const MOUNT_RADIUS = 1

/**
 * The settled slide, and the nearest indexes (`low` to `high`) a swipe has
 * scrolled to since that settle.
 */
interface CarouselSelectionState {
  readonly navigationKey: string
  readonly index: number
  readonly low: number
  readonly high: number
}

function settledOn(navigationKey: string, index: number): CarouselSelectionState {
  return { navigationKey, index, low: index, high: index }
}

/**
 * Returns the current state when it already matches, because the state is an
 * object and an unconditional set re-renders the carousel.
 */
function adoptSelection(
  navigationKey: string,
  index: number,
): (current: CarouselSelectionState) => CarouselSelectionState {
  return (current) => {
    return current.navigationKey === navigationKey &&
      current.index === index &&
      current.low === index &&
      current.high === index
      ? current
      : settledOn(navigationKey, index)
  }
}

interface CarouselNavigationState {
  readonly navigationKey: string
  readonly date: string
}

/**
 * Drives the swipeable day carousel: owns the slide window, the native
 * scroller's position, and the bidirectional `date ↔ slide` sync.
 *
 * The browser moves the scroller with the finger and snaps it to a day, so the
 * gesture never waits for the main thread. Once a user scroll passes half a
 * page, the next day mounts and `onTarget` announces the nearest day for light
 * chrome to follow. `onSelect` fires once the scroll settles. The route flows
 * back in as `date` and moves the scroller to match, guarded by
 * {@link reconcileCarousel} so the swipe's own echo does not re-scroll. A
 * `date` beyond the window re-anchors it.
 */
export function useDayCarousel(
  date: string,
  navigationKey: string,
  onSelect: (date: string) => void,
  onTarget: (date: string, navigationKey: string) => void,
): DayCarousel {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [dayWindow, setDayWindow] = useState<DayWindow>(() => {
    return createDayWindow(date, CAROUSEL_WINDOW)
  })
  const routeIndex = indexWithin(dayWindow, date)
  const [selection, setSelection] = useState<CarouselSelectionState>(() => {
    return settledOn(navigationKey, routeIndex)
  })
  // A newer router arrival is authoritative over transition-priority swipe
  // state. Carry its identity in the state itself so an older queued updater
  // cannot restore the old mount range after navigation has won.
  const currentSelection =
    selection.navigationKey === navigationKey
      ? selection
      : settledOn(navigationKey, routeIndex === -1 ? selection.index : routeIndex)
  if (currentSelection !== selection) {
    setSelection(currentSelection)
  }
  const selectedIndex = currentSelection.index
  const mountedRange = {
    low: Math.max(0, currentSelection.low - MOUNT_RADIUS),
    high: Math.min(dayWindow.count - 1, currentSelection.high + MOUNT_RADIUS),
  }

  const pagerRef = useRef<SnapPager | null>(null)
  const reducedMotion = usePrefersReducedMotion()
  // The route echo of this day must not trigger a momentum-cancelling scroll.
  const reportedRef = useRef(date)
  const windowStartRef = useRef(dayWindow.start)
  const reconciledNavigationRef = useRef<CarouselNavigationState>({ navigationKey, date })

  const count = useEffectEvent(() => dayWindow.count)
  const prefersReducedMotion = useEffectEvent(() => reducedMotion)
  const initialIndex = useEffectEvent(() => routeIndex)

  // Half a page is the earliest point the swipe's day is known without
  // predicting the snap. The reach only grows until the settle, so dragging
  // back and forth mounts nothing twice. The strip update stays out of the
  // transition, so it does not wait for the next day's editor to render.
  const handleIndex = useEffectEvent((nearest: number, byScroll: boolean) => {
    if (!byScroll) {
      return
    }
    onTarget(dateAtIndex(dayWindow, nearest), navigationKey)
    startTransition(() => {
      setSelection((current) => {
        return current.navigationKey === navigationKey
          ? {
              ...current,
              low: Math.min(current.low, nearest),
              high: Math.max(current.high, nearest),
            }
          : current
      })
    })
  })

  // Reporting the day (a route navigation) waits for the settle. A recenter
  // lands in the same batch as the report, so the follow effect sees the
  // re-anchored window together with the new `date`.
  const handleSettle = useEffectEvent((index: number) => {
    const day = dateAtIndex(dayWindow, index)
    // An editor left focused on another day would scroll the carousel back to
    // reveal its caret.
    const active = document.activeElement
    const activeDay = active?.closest('[data-day]')?.getAttribute('data-day')
    if (active instanceof HTMLElement && activeDay && activeDay !== day) {
      active.blur()
    }
    setSelection(adoptSelection(navigationKey, index))
    if (day !== reportedRef.current) {
      reportedRef.current = day
      onSelect(day)
    }
    if (shouldRecenter(dayWindow, index)) {
      setDayWindow(createDayWindow(day, CAROUSEL_WINDOW))
    }
  })

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) {
      return
    }
    const controller = new AbortController()
    pagerRef.current = attachSnapPager({
      element: scroller,
      index: initialIndex(),
      count,
      prefersReducedMotion,
      dragHandle: null,
      onIndex: handleIndex,
      onSettle: handleSettle,
      signal: controller.signal,
    })
    return () => {
      pagerRef.current = null
      controller.abort()
    }
  }, [])

  // The follow effect below moves the scroller onto the rebuilt cells, so
  // `reportedRef` stays untouched here. A layout effect lands the rebuild in
  // the same frame as the strip's new selection.
  useLayoutEffect(() => {
    if (indexWithin(dayWindow, date) === -1) {
      // The rebuilt window contains the date, so this cannot loop.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDayWindow(createDayWindow(date, CAROUSEL_WINDOW))
    }
  }, [date, dayWindow])

  // A layout effect, so the scroll and `selectedIndex` update before paint.
  // Safari does not keep the snapped cell across a window rebuild
  // (docs/mobile-motion.md), so the scroll must land in the same task.
  useLayoutEffect(() => {
    const pager = pagerRef.current
    if (!pager) {
      return
    }
    const previousNavigation = reconciledNavigationRef.current
    const forceScroll =
      previousNavigation.navigationKey !== navigationKey && previousNavigation.date === date
    reconciledNavigationRef.current = { navigationKey, date }
    const sync = reconcileCarousel({
      index: indexWithin(dayWindow, date),
      windowStart: dayWindow.start,
      lastWindowStart: windowStartRef.current,
      date,
      reported: reportedRef.current,
      forceScroll,
    })
    if (sync.action === 'none') {
      return
    }
    windowStartRef.current = dayWindow.start
    reportedRef.current = date
    pager.restOn(sync.index)
    setSelection(adoptSelection(navigationKey, sync.index))
  }, [date, dayWindow, navigationKey])

  return { scrollerRef, dayWindow, selectedIndex, mountedRange }
}
