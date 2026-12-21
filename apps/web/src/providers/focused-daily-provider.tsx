import {
  createContext,
  use,
  useLayoutEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'
import {
  contextSidebarTarget,
  type ContextSidebarTarget,
} from '@/components/context-sidebar/sidebar-route.ts'
import { useToday } from '@/lib/use-today.ts'
import { effectiveDailyDate } from '@reflect/app'
import { useRouterState } from '@/routing/router.tsx'
import { noop } from '@ocavue/utils'

/**
 * Which day in the daily stream holds the user's focus, so the context sidebar
 * describes that day rather than the routed one. The daily stream is a run of
 * per-day editors under a single `daily/:date` route, and moving focus between
 * days does not change the route.
 *
 * The stream is the only writer. Value and setter live in separate contexts so
 * the stream reads the stable setter without re-rendering on every focus move.
 */

const FocusedDailyDateContext = createContext<string | null>(null)
const SetFocusedDailyDateContext = createContext<(date: string | null) => void>(noop)

export function FocusedDailyProvider({ children }: { children: ReactNode }): ReactElement {
  const [focusedDate, setFocusedDate] = useState<string | null>(null)
  return (
    <SetFocusedDailyDateContext value={setFocusedDate}>
      <FocusedDailyDateContext value={focusedDate}>{children}</FocusedDailyDateContext>
    </SetFocusedDailyDateContext>
  )
}

/**
 * The focused day, or `null` when nothing in the stream is focused.
 */
export function useFocusedDailyDate(): string | null {
  return use(FocusedDailyDateContext)
}

/**
 * Records the focused day, or clears it with `null`. A no-op without a provider.
 */
export function useSetFocusedDailyDate(): (date: string | null) => void {
  return use(SetFocusedDailyDateContext)
}

/**
 * The context-sidebar target for the current route, following the day focused
 * in the daily stream (the {@link effectiveDailyDate} precedence).
 *
 * Focus stays through transient moves such as opening ⌘K; only navigation
 * restores the routed day. The reset keys off `arrivalSeq` and `entryId`, not
 * the routed date, so re-targeting the current day (⌘D on today) snaps back
 * too. It runs in a layout effect so no stale day paints.
 */
export function useDailyContextTarget(): ContextSidebarTarget | null {
  const { route, arrivalSeq, entryId } = useRouterState()
  const today = useToday()
  const focusedDailyDate = useFocusedDailyDate()
  const setFocusedDailyDate = useSetFocusedDailyDate()
  useLayoutEffect(() => {
    setFocusedDailyDate(null)
  }, [arrivalSeq, entryId, setFocusedDailyDate])
  const daily = effectiveDailyDate(route, today, focusedDailyDate)
  return daily !== null ? { kind: 'daily', date: daily } : contextSidebarTarget(route, today)
}
