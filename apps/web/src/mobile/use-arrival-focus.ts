import type { RefObject } from 'react'
import type { Focusable } from '@/mobile/chrome/screen-chrome.ts'
import { useArrival } from '@/routing/router.tsx'

export interface ArrivalFocusOptions {
  /**
   * Select existing text after focusing text controls.
   */
  selectText?: boolean
}

/**
 * Focus `target` on capture arrivals at this screen (`navigate(..., {
 * focusEditor: true })`, e.g. tab double-taps landing on search/composer
 * inputs).
 */
export function useArrivalFocus(
  target: RefObject<Focusable | null>,
  options?: ArrivalFocusOptions,
): void {
  const selectText = options?.selectText ?? false
  useArrival((arrival) => {
    if (arrival.focusEditor) {
      const element = target.current
      element?.focus()
      if (selectText) {
        element?.select?.()
      }
    }
  })
}
