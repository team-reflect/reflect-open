import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import type { ScrollPosition } from '@reflect/app'
import { useScreenEntry, useScreenScroll } from './router.tsx'

/**
 * Per-entry scroll memory for a view that owns its scroll container. Each
 * arrival at the screen's history entry calls `restoreScroll` once, before
 * paint, with the position saved on the entry, or `null` when the view starts
 * at the top. `ready` holds the restore back until the content is loaded: an
 * empty container would clamp the position. Returns the function that saves a
 * position on the entry.
 */
export function useEntryScroll(
  restoreScroll: (saved: ScrollPosition | null) => void,
  ready: boolean,
): (position: ScrollPosition) => void {
  const { arrivalSeq } = useScreenEntry()
  const { saveScrollState, savedScroll } = useScreenScroll()
  const restoredSeqRef = useRef<number | null>(null)
  const restore = useEffectEvent(() => {
    restoreScroll(savedScroll())
  })
  useLayoutEffect(() => {
    if (ready && restoredSeqRef.current !== arrivalSeq) {
      restoredSeqRef.current = arrivalSeq
      restore()
    }
  }, [arrivalSeq, ready])
  return saveScrollState
}
