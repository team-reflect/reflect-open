import {
  createContext,
  useCallback,
  use,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'

interface SidebarContextValue {
  collapsed: boolean
  toggleSidebar: () => void
}

const SidebarContext = createContext<SidebarContextValue | null>(null)

/**
 * Side-panel visibility, one per workspace. Session-only: a relaunch starts
 * expanded.
 */
export function SidebarProvider({ children }: { children: ReactNode }): ReactElement {
  const [collapsed, setCollapsed] = useState(false)
  const toggleSidebar = useCallback(() => {
    setCollapsed((current) => !current)
  }, [])

  const value = useMemo<SidebarContextValue>(
    () => ({ collapsed, toggleSidebar }),
    [collapsed, toggleSidebar],
  )
  return <SidebarContext value={value}>{children}</SidebarContext>
}

export function useSidebar(): SidebarContextValue {
  const context = use(SidebarContext)
  if (!context) {
    throw new Error('useSidebar must be used within a SidebarProvider')
  }
  return context
}
