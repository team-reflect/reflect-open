import {
  createContext,
  startTransition,
  useCallback,
  use,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'
import type { SelectionJSON } from '@meowdown/react'
import type {
  NavigateOptions,
  NavigationEntry,
  NavigationService,
  NavigationState,
  Route,
  ScrollPosition,
  Section,
} from '@reflect/app'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

export type RouterNavigate = (route: Route, options?: NavigateOptions) => void

/**
 * The app router (Plan 06): the React face of core's `NavigationService`, a
 * history stack over typed {@link Route}s — no URL, no dependency. Mount it
 * per graph (keyed by the graph root) so switching graphs starts a fresh
 * history.
 */

/**
 * The history entry on screen and the state around it.
 */
type RouterState = NavigationState

/**
 * The scroll callbacks of a screen, bound to the history entry it shows.
 */
interface ScreenScroll {
  /**
   * Record the view's scroll position on the history entry it renders.
   // * FIXME: rename "saveScrollState" to "saveScroll"
   */
  saveScrollState: (position: ScrollPosition) => void
  /**
   * Discard the current view's saved scroll positions — the active history
   * entry's and, when the route belongs to a long-lived surface, the surface's
   * too — so the view re-anchors when revisited through **any** door (⌘[ back
   * or a Daily section return alike).
   // * FIXME: rename "saveScrollState" to "clearScroll"
   */
  clearScrollState: () => void
  /**
   * The rendered entry's recorded position (present when revisited), or `null`.
   // * FIXME: rename "saveScrollState" to "loadScroll"
   */
  savedScroll: () => ScrollPosition | null
}

/**
 * The editor selection callbacks of a screen, bound to the history entry it
 * shows.
 */
export interface ScreenSelection {
  // FIXME: rename "saveSelection" to "saveSelection"
  saveSelection: (selection: SelectionJSON) => void
  // FIXME: rename "savedSelection" to "loadSelection"
  savedSelection: () => SelectionJSON | null
}

/**
 * The router's navigation callbacks, stable for the provider's lifetime.
 */
interface RouterActions {
  navigate: RouterNavigate
  selectSection: (section: Section, options?: NavigateOptions) => void
  back: () => void
  forward: () => void
}

const RouterStateContext = createContext<RouterState | null>(null)
const ScreenEntryContext = createContext<NavigationEntry | null>(null)
const ScreenScrollContext = createContext<ScreenScroll | null>(null)
const ScreenSelectionContext = createContext<ScreenSelection | null>(null)
const ScreenFocusedContext = createContext(true)
const RouterActionsContext = createContext<RouterActions | null>(null)

interface RouterProviderProps {
  /** The launch route; defaults to today (the daily note is the spine). */
  initialRoute?: Route | undefined
  /** The launch route's section; defaults to the one its route implies. */
  initialSection?: Section | undefined
  children: ReactNode
}

/**
 * Thin React shell over the app's `NavigationService`, which owns the history.
 * Each mount starts a fresh history on `initialRoute`. Navigation runs inside
 * a transition, so the screen on show stays up while the next one loads.
 */
export function RouterProvider({
  initialRoute = { kind: 'today' },
  initialSection,
  children,
}: RouterProviderProps): ReactElement {
  const { navigation: appNavigation, noteVisits } = useAppServices()
  const [navigation] = useState(() => {
    appNavigation.reset(initialRoute, initialSection)
    return appNavigation
  })

  // `reset` notifies no subscriber, so tracking starts here, from the route on
  // screen when this effect runs. StrictMode runs this twice in dev; the
  // second visit is an upsert.
  useEffect(() => noteVisits.track(), [noteVisits])

  return (
    <RouterActionsProvider navigation={navigation}>
      <RouterStateProvider navigation={navigation}>{children}</RouterStateProvider>
    </RouterActionsProvider>
  )
}

interface NavigationProviderProps {
  navigation: NavigationService
  children: ReactNode
}

/**
 * Provides the navigation callbacks. Each one runs the service call inside a
 * transition, so the `setState` its subscriber fires is a transition update.
 */
function RouterActionsProvider({ navigation, children }: NavigationProviderProps): ReactElement {
  const navigate = useCallback(
    (route: Route, options?: NavigateOptions): void => {
      startTransition(() => {
        return navigation.navigate(route, options)
      })
    },
    [navigation],
  )

  const selectSection = useCallback(
    (section: Section, options?: NavigateOptions): void => {
      startTransition(() => {
        navigation.selectSection(section, options)
      })
    },
    [navigation],
  )

  const back = useCallback((): void => {
    startTransition(() => {
      navigation.back()
    })
  }, [navigation])

  const forward = useCallback((): void => {
    startTransition(() => {
      navigation.forward()
    })
  }, [navigation])

  const routerActions = useMemo<RouterActions>(
    () => ({ navigate, selectSection, back, forward }),
    [navigate, selectSection, back, forward],
  )

  return <RouterActionsContext value={routerActions}>{children}</RouterActionsContext>
}

/**
 * Provides the service's state as rendered by React, and makes the current
 * history entry the screen of everything below, for a shell that shows one
 * screen at a time. A shell that keeps several screens mounted wraps each one
 * in its own {@link ScreenProvider}.
 */
function RouterStateProvider({ navigation, children }: NavigationProviderProps): ReactElement {
  const { noteMove, noteRows } = useCoreServices()
  // React state rather than `useSyncExternalStore`: a store read through that
  // hook always updates synchronously, which would drop the transition and
  // flash the loading fallback of every lazily loaded screen.
  const [state, setState] = useState(() => navigation.get())

  useEffect(() => {
    const sync = (): void => setState(navigation.get())
    const unsubscribe = navigation.subscribe(sync)
    // A descendant's effect may have navigated before this subscription.
    startTransition(sync)
    return unsubscribe
  }, [navigation])

  // A note file move (Plan 17) rewrites every history entry that points at
  // the old path, so the current route (and back/forward) follow the file.
  useEffect(() => {
    return noteMove.onMoved((from, to) => navigation.noteMoved(from, to))
  }, [navigation, noteMove])

  // A section never returns to a note trashed in the app.
  useEffect(() => {
    return noteRows.subscribe(() => {
      const overlays = noteRows.get()
      navigation.forgetNotes((path) => overlays.get(path)?.trashed === true)
    })
  }, [navigation, noteRows])

  return (
    <RouterStateContext value={state}>
      <ScreenProvider entry={state} focused>
        {children}
      </ScreenProvider>
    </RouterStateContext>
  )
}

interface ScreenProviderProps {
  entry: NavigationEntry
  focused: boolean
  children: ReactNode
}

/**
 * Gives one mounted screen its own history entry: the entry's state, scroll
 * callbacks bound to the entry, and whether the screen is on top.
 */
export function ScreenProvider({ entry, focused, children }: ScreenProviderProps): ReactElement {
  const { navigation } = useAppServices()
  // The scroll callbacks are bound to the entry this render shows. The
  // service's current entry runs ahead of the screen while a transition is
  // pending, and a render that suspends never commits, so neither can tell
  // which entry the views on screen belong to.
  const { entryId, route } = entry
  const position = useMemo(() => ({ entryId, route }), [entryId, route])
  const saveScrollState = useCallback(
    (scroll: ScrollPosition) => {
      navigation.saveScrollState(scroll, position)
    },
    [navigation, position],
  )
  const clearScrollState = useCallback(() => {
    navigation.clearScrollState(position)
  }, [navigation, position])
  const savedScroll = useCallback(() => {
    return navigation.savedScroll(position)
  }, [navigation, position])

  const scroll = useMemo<ScreenScroll>(() => {
    return { saveScrollState, clearScrollState, savedScroll }
  }, [saveScrollState, clearScrollState, savedScroll])

  const selection = useMemo<ScreenSelection>(() => {
    return {
      saveSelection: (saved) => navigation.saveSelection(saved, position),
      savedSelection: () => navigation.savedSelection(position),
    }
  }, [navigation, position])

  return (
    <ScreenEntryContext value={entry}>
      <ScreenScrollContext value={scroll}>
        <ScreenSelectionContext value={selection}>
          <ScreenFocusedContext value={focused}>{children}</ScreenFocusedContext>
        </ScreenSelectionContext>
      </ScreenScrollContext>
    </ScreenEntryContext>
  )
}

/** Access the current route state. Use within a RouterProvider. */
export function useRouterState(): RouterState {
  const context = use(RouterStateContext)
  if (!context) {
    throw new Error('useRouterState must be used within a RouterProvider')
  }
  return context
}

/**
 * The history entry this screen shows. Use within a RouterProvider.
 */
export function useScreenEntry(): NavigationEntry {
  const context = use(ScreenEntryContext)
  if (!context) {
    throw new Error('useScreenEntry must be used within a RouterProvider')
  }
  return context
}

/**
 * The scroll callbacks for the history entry this screen shows. Use within a
 * RouterProvider.
 */
export function useScreenScroll(): ScreenScroll {
  const context = use(ScreenScrollContext)
  if (!context) {
    throw new Error('useScreenScroll must be used within a RouterProvider')
  }
  return context
}

/**
 * The editor selection callbacks for the history entry this screen shows. Use
 * within a RouterProvider.
 */
export function useScreenSelection(): ScreenSelection {
  const context = use(ScreenSelectionContext)
  if (!context) {
    throw new Error('useScreenSelection must be used within a RouterProvider')
  }
  return context
}

/**
 * Whether this screen is the one on top.
 */
export function useIsFocused(): boolean {
  return use(ScreenFocusedContext)
}

/**
 * The intents of one arrival at a screen's history entry.
 */
interface Arrival {
  focusEditor: boolean
  reanchor: boolean
}

/**
 * Run `onArrive` once each time this screen shows a new arrival: a `navigate`
 * that lands on its entry, the one that mounts the screen included, or a
 * history move to another entry of the screen.
 */
export function useArrival(onArrive: (arrival: Arrival) => void): void {
  const { arrivalSeq, arrivalFocusEditor, arrivalReanchor } = useScreenEntry()
  const focused = useIsFocused()
  const handledSeqRef = useRef<number | null>(null)
  const handleArrival = useEffectEvent(() => {
    // A screen that mounts under a card shows an entry that still holds the
    // focus request it took while on top.
    onArrive({ focusEditor: arrivalFocusEditor && focused, reanchor: arrivalReanchor })
  })
  useEffect(() => {
    if (handledSeqRef.current !== arrivalSeq) {
      handledSeqRef.current = arrivalSeq
      handleArrival()
    }
  }, [arrivalSeq])
}

/**
 * Access the navigation callbacks without subscribing to route changes. Use
 * within a RouterProvider.
 */
export function useRouterActions(): RouterActions {
  const context = use(RouterActionsContext)
  if (!context) {
    throw new Error('useRouterActions must be used within a RouterProvider')
  }
  return context
}
