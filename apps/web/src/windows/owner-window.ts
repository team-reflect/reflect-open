import { createContext, use } from 'react'

const OwnerWindowContext = createContext<Window | null>(null)

/**
 * Provides the DOM window that the subtree renders into.
 */
export const OwnerWindowProvider = OwnerWindowContext

/**
 * The DOM window that this component renders into: the main window, or the
 * note window of the portal around it.
 */
export function useOwnerWindow(): Window {
  return use(OwnerWindowContext) ?? window
}
