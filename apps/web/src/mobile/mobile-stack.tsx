import {
  Activity,
  Fragment,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from 'react'
import { cn } from '@/lib/utils.ts'
import { MobileScreen } from '@/mobile/mobile-screen.tsx'
import {
  ROUTE_META,
  routeMeta,
  routesEqual,
  type AllNotesFilters,
  type Route,
  type Section,
} from '@reflect/app'
import { ChromeLayerContext, useChromeRenderer } from '@/mobile/chrome/chrome-renderer.ts'
import { BACK_PAGER_OVERSHOOT_PX, useBackPager } from '@/mobile/use-back-pager.ts'
import { RouterFreeze, useRouterState, useRouterActions } from '@/routing/router.tsx'
import './mobile-stack.css'

/** The stacked card's leading-edge shadow, visible while it slides. */
const CARD_SHADOW = '-8px 0 24px rgb(0 0 0 / 0.18)'

type StackTransition =
  | { kind: 'none' }
  | { kind: 'push' }
  | { kind: 'pop'; exiting: { key: string; route: Route } }

/**
 * `parked` is the tab layer while a card sits on another card: mounted, not shown.
 */
type LayerRole = 'parked' | 'below' | 'current' | 'exiting'

interface StackLayer {
  key: string
  /**
   * `null` on the parked tab layer.
   */
  route: Route | null
  role: LayerRole
}

/**
 * The key of the layer that holds every tab root.
 */
const TABS_KEY = 'tabs'

/**
 * Whether a route renders as a card pushed over a tab root: every route that
 * is not the root of its entry's section. Notes and the settings screens
 * have no section, and Chat is a card over All where Chat is no section.
 *
 * @param section The section of the route's history entry.
 */
function isStacked(route: Route, section: Section): boolean {
  return ROUTE_META[route.kind].section !== section
}

/**
 * The mounted identity of a stacked route's screen: one screen per note path,
 * one Chat, one screen per settings page.
 */
function layerKey(route: Route): string {
  switch (route.kind) {
    case 'note':
      return `note:${route.path}`
    case 'chat':
      return 'chat'
    case 'settings':
      return `settings:${route.page}`
    case 'allNotes':
      return 'all'
    default:
      return 'daily'
  }
}

/**
 * The key of the layer that shows `route`: the tab layer for a tab root.
 */
function stackKey(route: Route, section: Section): string {
  return isStacked(route, section) ? layerKey(route) : TABS_KEY
}

/**
 * The animation an arrival deserves, V1 semantics: entering the note stack
 * slides in, leaving it slides out, moving within it follows history order,
 * and root-to-root moves (tab switches, date links) stay instant. Only a card
 * pushed onto the screen being left slides in; one that lands over any other
 * screen (the All tab returning to its open Chat or note, with All's list put
 * beneath it, or Back from another tab into a card) is a tab switch too, so
 * it appears in place. Likewise a card slides out only on the way back (a
 * history pop, or a move to the screen beneath it); a tab tap that leaves a
 * card for another tab's root is instant.
 *
 * @param below The screen the arriving route sits on (what its Back reveals).
 */
function transitionFor(
  from: { route: Route; entryId: number; below: Route; section: Section },
  to: { route: Route; entryId: number; section: Section },
  below: Route,
): StackTransition {
  const fromStacked = isStacked(from.route, from.section)
  const toStacked = isStacked(to.route, to.section)
  const pop: StackTransition = {
    kind: 'pop',
    exiting: { key: layerKey(from.route), route: from.route },
  }
  if (toStacked && !fromStacked) {
    return routesEqual(below, from.route) ? { kind: 'push' } : { kind: 'none' }
  }
  if (!toStacked && fromStacked) {
    return to.entryId < from.entryId || routesEqual(to.route, from.below) ? pop : { kind: 'none' }
  }
  if (toStacked && fromStacked) {
    // Note to note: entry ids grow monotonically, so a smaller id means the
    // arrival walked back down the history stack.
    return to.entryId > from.entryId ? { kind: 'push' } : pop
  }
  return { kind: 'none' }
}

interface LayerPresentation {
  className?: string
  style: CSSProperties
}

function presentLayer(
  role: Exclude<LayerRole, 'parked'>,
  stacked: boolean,
  transition: StackTransition,
): LayerPresentation {
  const shadow = stacked ? CARD_SHADOW : undefined
  if (role === 'below') {
    return { style: { zIndex: 0 } }
  }
  if (role === 'exiting') {
    return {
      className: 'mobile-stack-slide-out',
      style: {
        transform: 'translate3d(100%, 0, 0)',
        zIndex: 20,
        boxShadow: shadow,
        willChange: 'transform',
      },
    }
  }
  const base: CSSProperties = { zIndex: 10, boxShadow: shadow }
  if (transition.kind === 'push') {
    return { className: 'mobile-stack-slide-in', style: { ...base, willChange: 'transform' } }
  }
  // Resting layers carry no transform at all: a transform would turn the
  // layer into the containing block for `position: fixed` descendants (the
  // daily screen's capture menu) and shift them. The finger moves a layer by
  // scrolling the pager instead.
  return { style: base }
}

const STRIP_CONTROLS = 'button, a, [role="button"], label'
const STRIP_FIELDS = 'input, textarea, select'

/**
 * Hands a tap on the back-swipe edge strip to what lies under it on the same
 * page, so the strip only takes horizontal drags.
 */
function forwardStripTap(event: ReactMouseEvent<HTMLElement>): void {
  const strip = event.currentTarget
  const page = strip.parentElement
  const { clientX, clientY } = event
  // Hit tests see through the strip only while it ignores pointers.
  strip.style.pointerEvents = 'none'
  const target = document
    .elementsFromPoint(clientX, clientY)
    .find((element) => page?.contains(element) ?? false)
  const caret = document.caretRangeFromPoint(clientX, clientY)
  strip.style.removeProperty('pointer-events')
  // An icon's `<svg>` or `<path>` is an `Element`, not an `HTMLElement`.
  if (!(target instanceof Element)) {
    return
  }
  const field = target.closest<HTMLElement>(STRIP_FIELDS)
  if (field) {
    field.focus()
    return
  }
  // Only HTML controls: an SVG `<a>` or `role="button"` has no `click()`.
  const control = target.closest(STRIP_CONTROLS)
  if (control instanceof HTMLElement) {
    control.click()
    return
  }
  const editable = target.closest<HTMLElement>('[contenteditable="true"]')
  if (editable && caret && editable.contains(caret.startContainer)) {
    editable.focus({ preventScroll: true })
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(caret)
  }
}

/**
 * The dim scrim over what a push or pop animation reveals. It sits above the
 * lower screen and below the moving card, fully dimmed while covered and
 * clearing as the card departs: depth without transforming the screen
 * underneath (see {@link presentLayer} on why layers must not transform).
 */
function presentScrim(transition: StackTransition): LayerPresentation {
  // During a pop the revealed screen IS the current layer (z 10), so the
  // scrim rises above it while staying under the exiting card (z 20).
  if (transition.kind === 'pop') {
    return { className: 'mobile-stack-dim-out', style: { zIndex: 15, opacity: 0 } }
  }
  return { className: 'mobile-stack-dim-in', style: { zIndex: 5, opacity: 1 } }
}

interface ScreenProps {
  /** The All tab's search text (owned by the shell — survives navigation). */
  allQuery: string
  onAllQueryChange: (query: string) => void
  /** The All tab's badge filters (owned by the shell — survive navigation). */
  allFilters: AllNotesFilters
  onAllFiltersChange: (filters: AllNotesFilters) => void
  /**
   * The Tasks tab's search text (owned by the shell — survives navigation).
   */
  tasksQuery: string
  onTasksQueryChange: (query: string) => void
}

interface TabRootsProps extends ScreenProps {
  /**
   * The tab root to show, or `null` while the layer is parked.
   */
  route: Route | null
  section: Section
  /**
   * Whether a card covers the layer.
   */
  covered: boolean
}

/**
 * The root screen of every tab the user has visited. The tabs that are not
 * shown stay mounted and hidden, so a tab switch keeps their state: the
 * editor, the scroll positions, the open rows.
 */
function TabRoots({ route, section, covered, ...props }: TabRootsProps): ReactElement {
  const [roots, setRoots] = useState<Partial<Record<Section, Route>>>({})
  if (route !== null && roots[section] !== route) {
    setRoots({ ...roots, [section]: route })
  }
  return (
    <>
      {Object.entries(roots).map(([key, rootRoute]) => {
        const shown = route !== null && key === section
        const onTop = shown && !covered
        return (
          <Activity key={key} mode={shown ? 'visible' : 'hidden'}>
            {/* A screen that is not on top must not observe navigation: a push
              bumps arrivalSeq, which the daily surface would read as a
              re-arrival and re-anchor its scroll while hidden. */}
            <RouterFreeze frozen={!onTop}>
              <ChromeLayerContext value={onTop}>
                <MobileScreen route={rootRoute} {...props} />
              </ChromeLayerContext>
            </RouterFreeze>
          </Activity>
        )
      })}
    </>
  )
}

/**
 * The mobile navigation stack: V1's native-feeling push/pop restored over the
 * typed-route history. A note screen is a card over its tab root: pushing
 * slides it in from the right and popping slides it out, both as CSS
 * keyframes. The screen underneath stays mounted (hidden and inert) while a
 * card covers it, so a pop reveals it live with scroll intact instead of
 * remounting it, bounded to the one screen `back()` would land on. The tab
 * roots share one layer that is always mounted ({@link TabRoots}).
 *
 * The layers are pages of a horizontal scroll-snap pager, each sticky at the
 * left edge with the current one last, after a spacer that puts the pop
 * snap point past the screen edge. A back-swipe is a native scroll of
 * that pager ({@link useBackPager}): the browser moves the card with the
 * finger and snaps it home or off, so the drag never waits for the main
 * thread. A horizontal drag reaches the pager from the background of a
 * stacked screen and from rows marked `data-back-swipe="on"`; controls, the
 * editor and `data-back-swipe="off"` pan only vertically (`.mobile-pager-content`
 * in index.css). A strip along the card's left edge takes the horizontal
 * drag over any of them, by finger or by mouse, and hands taps to what lies
 * under it. A horizontal scroller inside a stacked screen needs
 * `data-scroll-x`. The layers under the current card take no hits. From the
 * release of a swipe until the pager settles, the pager and every layer take
 * no hits either ({@link useBackPager}), so a touch while the card snaps
 * leaves the snap running. At rest the pager takes hits: on iOS a scroller
 * with `pointer-events: none` moves only from a nested scroller, so the
 * edge strip, the header and a short screen could not swipe it.
 *
 * A stacked screen must not hold a `position: fixed` element: it stays put
 * while the card moves. Put floating UI in a portal or the top layer.
 *
 * Deliberately not the View Transitions API: view transitions commit the DOM
 * swap before animating, which would unmount the editor at gesture start and
 * remount it on a canceled swipe.
 */
export function MobileStack(props: ScreenProps): ReactElement {
  const { route, entryId, backRoute, canBack, section } = useRouterState()
  const { back, navigate } = useRouterActions()
  const chromeRenderer = useChromeRenderer()
  const containerRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  const edgeRef = useRef<HTMLDivElement>(null)

  const [transition, setTransition] = useState<StackTransition>({ kind: 'none' })
  const below: Route = backRoute ?? routeMeta(route).parent(route)
  const [arrival, setArrival] = useState({ route, entryId, below, section })
  // Set when a completed back-swipe commits its pop: the screen is already
  // offscreen, so the arrival it causes must not animate a second time.
  const [poppedByGesture, setPoppedByGesture] = useState(false)

  // Transition detection happens during render (the mobile-shell `lastTab`
  // pattern) so the new screen's very first frame starts offscreen.
  if (entryId !== arrival.entryId) {
    setArrival({ route, entryId, below, section })
    setPoppedByGesture(false)
    setTransition(
      poppedByGesture
        ? { kind: 'none' }
        : transitionFor(arrival, { route, entryId, section }, below),
    )
  } else if (route !== arrival.route) {
    // Same entry, new route object: a note move rewrote the history in
    // place. Track it so a later pop's exiting card shows the live path.
    setArrival({ route, entryId, below, section })
  }

  const popByGesture = useCallback((): void => {
    setPoppedByGesture(true)
    if (canBack) {
      back()
    } else {
      navigate(below)
    }
  }, [canBack, back, navigate, below])

  const reportSwipe = useCallback(
    (phase: 'start' | 'cancel'): void => {
      chromeRenderer.reportStackMotion({ type: 'backSwipe', phase })
    },
    [chromeRenderer],
  )

  const finishTransition = useCallback((): void => {
    setTransition((current) => (current.kind === 'none' ? current : { kind: 'none' }))
  }, [])

  // A transition finishes when the CSS animations on the layers and the scrim
  // finish. Under reduced motion they have none, so it finishes before the
  // browser paints. Animations inside a screen (editor UI etc.) do not count.
  useLayoutEffect(() => {
    const node = containerRef.current
    if (transition.kind === 'none' || !node) {
      return
    }
    const animations = Array.from(
      node.querySelectorAll('.mobile-stack-layer, .mobile-stack-scrim'),
    ).flatMap((element) => element.getAnimations())
    if (animations.length === 0) {
      finishTransition()
      return
    }
    const controller = new AbortController()
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (!controller.signal.aborted) {
        finishTransition()
      }
    })
    return () => controller.abort()
  }, [transition, finishTransition])

  const currentKey = stackKey(route, section)
  // What the back gesture reveals.
  const belowRoute: Route | null = isStacked(route, section) ? below : null
  const belowKey = belowRoute === null ? null : stackKey(belowRoute, section)

  const pages: StackLayer[] = []
  if (belowRoute !== null && belowKey !== null && belowKey !== currentKey) {
    pages.push({ key: belowKey, route: belowRoute, role: 'below' })
  }
  pages.push({ key: currentKey, route, role: 'current' })
  if (
    transition.kind === 'pop' &&
    transition.exiting.key !== currentKey &&
    transition.exiting.key !== belowKey
  ) {
    pages.push({ key: transition.exiting.key, route: transition.exiting.route, role: 'exiting' })
  }
  // The tab layer is always the first layer, so its screens stay mounted
  // under any number of cards.
  const layers: StackLayer[] =
    pages[0]?.key === TABS_KEY ? pages : [{ key: TABS_KEY, route: null, role: 'parked' }, ...pages]

  const hasBelow = pages.some((layer) => layer.role === 'below')
  const currentIndex = pages.findIndex((layer) => layer.role === 'current')
  const swipeEnabled = isStacked(route, section) && transition.kind === 'none' && hasBelow

  useBackPager({
    scrollerRef: pagerRef,
    scrimRef,
    edgeRef,
    pagesKey: pages.map((layer) => layer.key).join('|'),
    enabled: swipeEnabled,
    onPop: popByGesture,
    onSwipe: reportSwipe,
  })

  const transitionScrim = transition.kind === 'none' ? null : presentScrim(transition)

  return (
    <div ref={containerRef} className="mobile-stack relative h-full overflow-hidden">
      <div
        ref={pagerRef}
        className={cn(
          'mobile-pager relative flex h-full snap-x snap-mandatory scrollbar-none overflow-y-hidden overscroll-none',
          swipeEnabled ? 'overflow-x-auto' : 'overflow-x-hidden',
        )}
      >
        {layers.map((layer) => {
          const stacked = layer.key !== TABS_KEY
          const { className, style } =
            layer.role === 'parked'
              ? { className: undefined, style: undefined }
              : presentLayer(layer.role, stacked, transition)
          const hidden = layer.role !== 'current'
          return (
            <Fragment key={layer.key}>
              {layer.role === 'current' && hasBelow ? (
                // Puts the pop snap point past the screen edge.
                <div
                  aria-hidden
                  className="h-full shrink-0"
                  style={{ width: BACK_PAGER_OVERSHOOT_PX }}
                />
              ) : null}
              <div
                className={
                  layer.role === 'parked'
                    ? 'hidden'
                    : cn(
                        'mobile-stack-layer sticky left-0 h-full w-full shrink-0 bg-surface-canvas',
                        hidden && 'pointer-events-none',
                        className,
                      )
                }
                style={style}
                data-stack-role={layer.role}
                aria-hidden={hidden || undefined}
                inert={hidden}
              >
                <div className={cn('h-full', stacked && 'mobile-pager-content')}>
                  {layer.route === null || !stacked ? (
                    <TabRoots route={layer.route} section={section} covered={hidden} {...props} />
                  ) : (
                    // A background card must not observe navigation.
                    <RouterFreeze frozen={hidden}>
                      <ChromeLayerContext value={!hidden}>
                        <MobileScreen route={layer.route} {...props} />
                      </ChromeLayerContext>
                    </RouterFreeze>
                  )}
                </div>
                {swipeEnabled && !hidden ? (
                  <>
                    <div
                      ref={scrimRef}
                      aria-hidden
                      className="mobile-pager-scrim pointer-events-none absolute inset-y-0 right-full w-full bg-black/25"
                    />
                    {/* `pl-safe` widens the strip past the left safe area,
                        so it stays touchable beside an overlapping iPad sidebar. */}
                    <div
                      ref={edgeRef}
                      aria-hidden
                      data-pager-edge
                      className="absolute inset-y-0 left-0 z-10 box-content w-5 pl-safe touch-pan-x select-none"
                      onClick={forwardStripTap}
                    />
                  </>
                ) : null}
              </div>
            </Fragment>
          )
        })}
        {pages.map((layer, index) => {
          // The current layer and the layers after it sit after the spacer.
          const afterSpacer = hasBelow && index >= currentIndex
          return (
            <div
              key={`snap:${layer.key}`}
              aria-hidden
              className="pointer-events-none absolute top-0 size-px snap-start"
              style={{
                left: afterSpacer
                  ? `calc(${index * 100}% + ${BACK_PAGER_OVERSHOOT_PX}px)`
                  : `${index * 100}%`,
              }}
            />
          )
        })}
      </div>
      {transitionScrim ? (
        <div
          aria-hidden
          className={cn(
            'mobile-stack-scrim pointer-events-none absolute inset-0 bg-black/25',
            transitionScrim.className,
          )}
          style={transitionScrim.style}
        />
      ) : null}
    </div>
  )
}
