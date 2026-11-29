import { useState } from 'react'

/**
 * Returns `value` while `frozen` is false, and the last value seen unfrozen
 * while `frozen` is true (the first value, if it was never unfrozen). `value`
 * must keep its identity between renders while unfrozen: a new object on
 * every render re-renders without end.
 */
export function useFrozen<T>(frozen: boolean, value: T): T {
  const [captured, setCaptured] = useState(() => value)
  if (!frozen && captured !== value) {
    setCaptured(() => value)
  }
  return frozen ? captured : value
}
