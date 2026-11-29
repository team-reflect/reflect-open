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
  advanceScreenStack,
  popScreenStackByGesture,
  settleScreenStack,
  startScreenStack,
  type AllNotesFilters,
  type StackLayerRole,
  type StackTransition,
} from '@reflect/app'
import { ChromeLayerContext, useChromeRenderer } from '@/mobile/chrome/chrome-renderer.ts'
import { BACK_PAGER_OVERSHOOT_PX, useBackPager } from '@/mobile/use-back-pager.ts'
import { RouterFreeze, useRouterState, useRouterActions } from '@/routing/router.tsx'
import './mobile-stack.css'

/** The stacked card's leading-edge shadow, visible while it slides. */
const CARD_SHADOW = '-8px 0 24px rgb(0 0 0 / 0.18)'

interface LayerPresentation {
  className: string
  style: CSSProperties
}

const LAYER_CLASS = 'mobile-stack-layer sticky left-0 h-full w-full shrink-0 bg-surface-canvas'

function presentLayer(
  role: StackLayerRole,
  stacked: boolean,
  transition: StackTransition,
): LayerPresentation {
  const shadow = stacked ? CARD_SHADOW : undefined
  if (role === 'parked') {
    return { className: 'hidden', style: {} }
  }
  if (role === 'below') {
    return { className: cn(LAYER_CLASS, 'pointer-events-none'), style: { zIndex: 0 } }
  }
  if (role === 'exiting') {
    return {
      className: cn(LAYER_CLASS, 'pointer-events-none mobile-stack-slide-out'),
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
    return {
      className: cn(LAYER_CLASS, 'mobile-stack-slide-in'),
      style: { ...base, willChange: 'transform' },
    }
  }
  // Resting layers carry no transform at all: a transform would turn the
  // layer into the containing block for `position: fixed` descendants (the
  // daily screen's capture menu) and shift them. The finger moves a layer by
  // scrolling the pager instead.
  return { className: LAYER_CLASS, style: base }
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

/**
 * The mobile navigation stack: V1's native-feeling push/pop restored over the
 * typed-route history. A note screen is a card over its tab root: pushing
 * slides it in from the right and popping slides it out, both as CSS
 * keyframes. The screen underneath stays mounted (hidden and inert) while a
 * card covers it, so a pop reveals it live with scroll intact instead of
 * remounting it, bounded to the one screen `back()` would land on. The tab
 * roots share one layer that is always mounted: the tabs that are not shown
 * stay mounted and hidden, so a tab switch keeps their state.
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
  const state = useRouterState()
  const { back, navigate } = useRouterActions()
  const chromeRenderer = useChromeRenderer()
  const containerRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  const edgeRef = useRef<HTMLDivElement>(null)

  // The stack follows the router state during render (the mobile-shell
  // `lastTab` pattern) so the new screen's very first frame starts offscreen.
  const [stack, setStack] = useState(() => startScreenStack(state))
  if (stack.state !== state) {
    setStack(advanceScreenStack(stack, state))
  }
  const { transition, layers, below } = stack
  const { canBack } = state

  const popByGesture = useCallback((): void => {
    setStack(popScreenStackByGesture)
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
    setStack(settleScreenStack)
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

  const pages = layers.filter((layer) => layer.role !== 'parked')
  const hasBelow = pages.some((layer) => layer.role === 'below')
  const currentIndex = pages.findIndex((layer) => layer.role === 'current')
  const swipeEnabled = transition.kind === 'none' && hasBelow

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
          const { className, style } = presentLayer(layer.role, layer.stacked, transition)
          const onTop = layer.role === 'current'
          return (
            <Fragment key={layer.key}>
              {onTop && hasBelow ? (
                // Puts the pop snap point past the screen edge.
                <div
                  aria-hidden
                  className="h-full shrink-0"
                  style={{ width: BACK_PAGER_OVERSHOOT_PX }}
                />
              ) : null}
              <div
                className={className}
                style={style}
                data-stack-role={layer.role}
                aria-hidden={!onTop || undefined}
                inert={!onTop}
              >
                <div className={cn('h-full', layer.stacked && 'mobile-pager-content')}>
                  {layer.screens.map((screen) => (
                    <Activity key={screen.key} mode={screen.shown ? 'visible' : 'hidden'}>
                      {/* A screen that is not on top must not observe navigation: a push
                        bumps arrivalSeq, which the daily surface would read as a
                        re-arrival and re-anchor its scroll while hidden. */}
                      <RouterFreeze frozen={!screen.focused}>
                        <ChromeLayerContext value={screen.focused}>
                          <MobileScreen route={screen.entry.route} {...props} />
                        </ChromeLayerContext>
                      </RouterFreeze>
                    </Activity>
                  ))}
                </div>
                {swipeEnabled && onTop ? (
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
