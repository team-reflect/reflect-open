import { createContext, use } from 'react'
import type { PortalWindowsHost } from './portal-windows-host.ts'

const PortalWindowsContext = createContext<PortalWindowsHost | null>(null)

/**
 * Provides the host that opens note windows, or `null` where there are none.
 */
export const PortalWindowsProvider = PortalWindowsContext

export function usePortalWindows(): PortalWindowsHost | null {
  return use(PortalWindowsContext)
}
