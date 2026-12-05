import { useLayoutEffect, useRef } from 'react'

const DOUBLE_TAP_MS = 450

/**
 * Double-tap detection over a set of keys: two taps of the same key (`===`)
 * within `windowMs` pair into a double-tap. A pending tap pairs only while
 * `activeKey` stays on its key. When the state moves off it between taps (a
 * deep link to another tab), the second tap starts a fresh pairing.
 *
 * @param activeKey The key the surrounding state holds, or `null`.
 * @returns Records a tap and reports whether it completed a double-tap.
 */
export function useDoubleTap<Key>(
  activeKey: Key | null,
  windowMs: number = DOUBLE_TAP_MS,
): (key: Key) => boolean {
  const lastTapRef = useRef<{ key: Key; at: number } | null>(null)

  useLayoutEffect(() => {
    if (lastTapRef.current !== null && lastTapRef.current.key !== activeKey) {
      lastTapRef.current = null
    }
  }, [activeKey])

  return (key: Key): boolean => {
    const previous = lastTapRef.current
    const now = Date.now()
    lastTapRef.current = { key, at: now }
    return previous !== null && previous.key === key && now - previous.at <= windowMs
  }
}
