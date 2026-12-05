import { useCallback, useState } from 'react'

interface SwipeTargetState {
  readonly navigationKey: string
  readonly date: string | null
}

export interface SwipeTarget {
  /**
   * The day an in-flight swipe is heading toward, or `null` when settled.
   */
  targetDate: string | null
  /**
   * An update from a superseded arrival (a transition applying after a newer
   * navigation) is ignored.
   */
  followSwipeTarget: (date: string, sourceNavigationKey: string) => void
}

/**
 * The calendar strip's optimistic day: a swipe's destination announced
 * mid-swipe, before the settle-time route change.
 *
 * The target is scoped to the router arrival that created it. Any new arrival
 * changes `navigationKey` and clears the target during render, so stale
 * transition state never reaches a frame.
 */
export function useSwipeTarget(navigationKey: string): SwipeTarget {
  const [swipeTarget, setSwipeTarget] = useState<SwipeTargetState>(() => ({
    navigationKey,
    date: null,
  }))
  if (swipeTarget.navigationKey !== navigationKey) {
    setSwipeTarget({ navigationKey, date: null })
  }
  const followSwipeTarget = useCallback((date: string, sourceNavigationKey: string): void => {
    setSwipeTarget((current) => {
      return current.navigationKey === sourceNavigationKey ? { ...current, date } : current
    })
  }, [])
  return { targetDate: swipeTarget.date, followSwipeTarget }
}
