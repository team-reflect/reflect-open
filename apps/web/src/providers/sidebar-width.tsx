import { useEffect, useState, type ReactElement } from 'react'
import { activeSidebarWidthDrags, effectiveSidebarWidths } from '@/hooks/use-sidebar-resize.ts'
import { useContextSidebarWidth, useSidebarWidth } from '@/providers/settings-provider.tsx'

/**
 * Applies the sidebar widths to the document root as `--sidebar-width` and
 * `--context-sidebar-width`.
 *
 * Settings hold the preferred widths; what renders is
 * {@link effectiveSidebarWidths} of the current viewport. The design-system
 * tokens keep the fresh-install defaults, so removing the overrides on
 * unmount falls back cleanly.
 *
 * During a drag the resize handle writes the same variables per frame and
 * lists them in {@link activeSidebarWidthDrags}. This effect skips a variable
 * with a drag in flight, so a settings hydration mid-drag cannot move the rail
 * under the pointer.
 */
export function SidebarWidthEffect(): ReactElement | null {
  const sidebarWidth = useSidebarWidth()
  const contextSidebarWidth = useContextSidebarWidth()
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)

  useEffect(() => {
    const onResize = (): void => {
      setViewportWidth(window.innerWidth)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [])

  useEffect(() => {
    const { workspace, context } = effectiveSidebarWidths(
      viewportWidth,
      sidebarWidth,
      contextSidebarWidth,
    )
    const style = document.documentElement.style
    if (!activeSidebarWidthDrags.has('--sidebar-width')) {
      style.setProperty('--sidebar-width', `${workspace}px`)
    }
    if (!activeSidebarWidthDrags.has('--context-sidebar-width')) {
      style.setProperty('--context-sidebar-width', `${context}px`)
    }
  }, [viewportWidth, sidebarWidth, contextSidebarWidth])

  // Removal is unmount-only: a per-change cleanup would strip a variable the
  // guard above then declines to re-set, dropping a mid-drag rail back to the
  // token default.
  useEffect(() => {
    return () => {
      const style = document.documentElement.style
      style.removeProperty('--sidebar-width')
      style.removeProperty('--context-sidebar-width')
    }
  }, [])

  return null
}
