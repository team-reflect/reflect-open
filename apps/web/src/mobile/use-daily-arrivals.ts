import { useCallback, useRef, useState } from 'react'
import { useArrival } from '@/routing/router.tsx'

export interface DailyArrivals {
  /**
   * Bumped on an explicit re-arrival at the day already shown (the Daily tab
   * or title tapped while already there): the selected slide re-anchors to
   * the top and the strip re-centers.
   */
  resetSeq: number
  /** The day whose editor should focus with the caret at its end, if any. */
  focusDate: string | null
  /** Clear {@link focusDate} once the focus request has been applied. */
  consumeFocus: () => void
}

/**
 * Turns the arrivals at the daily screen into the daily surface's two
 * intents: focus (a capture arrival, the Daily-tab double-tap) and re-anchor
 * (an arrival that asks for its target while that day is already shown). A
 * swipe's own echo arrives at another day, so it does not re-anchor.
 *
 * @param date The daily route's shown day (ISO date).
 */
export function useDailyArrivals(date: string): DailyArrivals {
  const [resetSeq, setResetSeq] = useState(0)
  const [focusDate, setFocusDate] = useState<string | null>(null)
  const arrivedDateRef = useRef<string | null>(null)
  useArrival((arrival) => {
    setFocusDate(arrival.focusEditor ? date : null)
    if (arrival.reanchor && arrivedDateRef.current === date) {
      setResetSeq((seq) => seq + 1)
    }
    arrivedDateRef.current = date
  })

  const consumeFocus = useCallback((): void => {
    setFocusDate(null)
  }, [])

  return { resetSeq, focusDate, consumeFocus }
}
