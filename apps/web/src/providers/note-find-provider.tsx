import { noteEditorHandleFor } from '@/editor/editor-handle-registry.ts'
import { useToday } from '@/lib/use-today.ts'
import { useFocusedDailyDate } from '@/providers/focused-daily-provider.tsx'
import { focusedNotePathForRoute } from '@reflect/app'
import { useRouterState } from '@/routing/router.tsx'
import { getIsComposing, type SearchStatus } from '@meowdown/core'
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'
import { noop } from '@ocavue/utils'
import { useOwnerWindow } from '@/windows/owner-window.ts'

const NO_MATCHES: SearchStatus = { total: 0, active: 0 }

interface FindTarget {
  readonly path: string
  readonly query: string
}

/**
 * Render state for the window's Find bar.
 */
export interface NoteFindValue {
  readonly open: boolean
  readonly query: string
  readonly status: SearchStatus
  /**
   * Increments whenever a repeated ⌘F should reselect the query.
   */
  readonly focusRequest: number
  updateQuery(query: string): void
  next(this: void): void
  previous(this: void): void
  close(restoreFocus: boolean): void
}

/**
 * Find actions, stable across renders.
 */
export interface NoteFindActions {
  /**
   * Returns false when there is no note to search.
   */
  openForPath(this: void, path: string | null): boolean
  next(this: void): void
  previous(this: void): void
  close(this: void, restoreFocus: boolean): void
}

const NoteFindContext = createContext<NoteFindValue | null>(null)
const NoteFindActionsContext = createContext<NoteFindActions | null>(null)
const NoteFindTargetContext = createContext<FindTarget | null>(null)
const NoteFindReportContext = createContext<(path: string, status: SearchStatus) => void>(noop)

/**
 * One note-local Find session for the current webview window.
 */
export function NoteFindProvider({ children }: { children: ReactNode }): ReactElement {
  const { route, arrivalSeq } = useRouterState()
  const today = useToday()
  const focusedDailyDate = useFocusedDailyDate()
  const notePath = focusedNotePathForRoute(route, today, focusedDailyDate)
  const ownerWindow = useOwnerWindow()

  const [session, setSession] = useState<{ path: string; arrival: number } | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<SearchStatus>(NO_MATCHES)
  const [focusRequest, setFocusRequest] = useState(0)
  // Set by ⌘G on a closed bar, consumed once the pane has applied the query.
  const pendingStepRef = useRef(0)

  // The session belongs to one note reached by one navigation, so leaving that
  // note (or arriving at it again) ends it with no teardown of its own.
  const target =
    session !== null && session.path === notePath && session.arrival === arrivalSeq
      ? session.path
      : null
  // A history move back to the entry shows the session's arrival again.
  if (session !== null && session.arrival !== arrivalSeq) {
    setSession(null)
  }

  const openForPath = useCallback(
    (path: string | null): boolean => {
      if (path === null) return false
      setSession({ path, arrival: arrivalSeq })
      setFocusRequest((request) => request + 1)
      return true
    },
    [arrivalSeq],
  )

  const stepIn = useCallback(
    (path: string, step: 1 | -1): void => {
      const handle = noteEditorHandleFor(ownerWindow, path)
      if (step > 0) handle?.findNext()
      else handle?.findPrevious()
    },
    [ownerWindow],
  )

  const move = useCallback(
    (step: 1 | -1): void => {
      if (target !== null) {
        stepIn(target, step)
        return
      }
      // ⌘G with the bar closed resumes the last query, then advances once the
      // pane has pushed it into the editor.
      if (query.length > 0 && openForPath(notePath)) pendingStepRef.current = step
    },
    [notePath, openForPath, query, stepIn, target],
  )

  // Runs when a session opens. The pane's own effect went first (child effects
  // precede the parent's), so a resumed query is already in the editor here.
  useEffect(() => {
    const step = pendingStepRef.current
    if (step === 0 || target === null) return
    pendingStepRef.current = 0
    stepIn(target, step > 0 ? 1 : -1)
  }, [stepIn, target])

  const close = useCallback(
    (restoreFocus: boolean): void => {
      const handle = target === null ? null : noteEditorHandleFor(ownerWindow, target)
      setSession(null)
      setStatus(NO_MATCHES)
      if (restoreFocus) handle?.focus()
    },
    [ownerWindow, target],
  )

  const next = useCallback((): void => move(1), [move])
  const previous = useCallback((): void => move(-1), [move])

  const report = useCallback(
    (path: string, nextStatus: SearchStatus): void => {
      if (path === target) setStatus(nextStatus)
    },
    [target],
  )

  useEffect(() => {
    if (target === null) return
    function onEscape(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || event.defaultPrevented || getIsComposing()) return
      // Never consume the key: meowdown owns Escape inside the editor (its
      // menus close on it) and an overlay above the bar owns its own. This
      // only ends a Find session the user has already navigated away from.
      if (event.target instanceof Element && event.target.closest('.ProseMirror') !== null) {
        return
      }
      close(false)
    }
    const controller = new AbortController()
    ownerWindow.addEventListener('keydown', onEscape, { signal: controller.signal })
    return () => controller.abort()
  }, [close, ownerWindow, target])

  const value = useMemo<NoteFindValue>(
    () => ({
      open: target !== null,
      query,
      status,
      focusRequest,
      updateQuery: setQuery,
      next,
      previous,
      close,
    }),
    [close, focusRequest, next, previous, query, status, target],
  )
  const actions = useMemo<NoteFindActions>(
    () => ({ openForPath, next, previous, close }),
    [close, next, openForPath, previous],
  )
  const findTarget = useMemo<FindTarget | null>(
    () => (target === null ? null : { path: target, query }),
    [query, target],
  )

  return (
    <NoteFindActionsContext value={actions}>
      <NoteFindReportContext value={report}>
        <NoteFindTargetContext value={findTarget}>
          <NoteFindContext value={value}>{children}</NoteFindContext>
        </NoteFindTargetContext>
      </NoteFindReportContext>
    </NoteFindActionsContext>
  )
}

export function useNoteFind(): NoteFindValue {
  const value = use(NoteFindContext)
  if (value === null) {
    throw new Error('useNoteFind must be used within NoteFindProvider')
  }
  return value
}

/**
 * Reads only the stable actions, so it does not re-render on Find state changes.
 */
export function useNoteFindActions(): NoteFindActions {
  const value = use(NoteFindActionsContext)
  if (value === null) {
    throw new Error('useNoteFindActions must be used within NoteFindProvider')
  }
  return value
}

/**
 * The search query for one note, empty when it is not the Find target.
 */
export function useNoteSearchQuery(path: string): string {
  const target = use(NoteFindTargetContext)
  return target?.path === path ? target.query : ''
}

export function useNoteSearchReport(): (path: string, status: SearchStatus) => void {
  return use(NoteFindReportContext)
}
