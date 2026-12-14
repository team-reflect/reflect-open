import { useEffect, type ReactElement } from 'react'
import { PortalContainerProvider } from '@base-ui/react/portal-container'
import { App } from '@/app.tsx'
import { AppErrorBoundary } from '@/components/app-error-boundary.tsx'
import { OperationToasts } from '@/components/operation-toasts.ts'
import { OutdatedWebEngineBanner } from '@/components/outdated-web-engine-banner.tsx'
import { Toaster } from '@/components/ui/toast.tsx'
import { WindowDragRegion } from '@/components/window-drag-region.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import { useSuppressDefaultContextMenu } from '@/hooks/use-suppress-default-context-menu.ts'
import { GraphProvider } from '@/providers/graph-provider.tsx'
import { SidebarWidthEffect } from '@/providers/sidebar-width.tsx'
import { UpdateProvider } from '@/providers/update-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'
import { useActiveWindow } from '@/windows/active-window.ts'

/**
 * The desktop surface tree: auto-update checks, the titlebar drag region, and
 * the graph chooser/workspace app, none of which exist on mobile.
 */
export function DesktopRoot(): ReactElement {
  const { platform, logger, deepLinkIntake } = useCoreServices()
  useSuppressDefaultContextMenu()
  // Deep-link intake starts with the surface, not the workspace: a
  // `reflect://` URL that launched the app (or arrived on the graph chooser)
  // buffers in `intake.ts` until a graph opens. Browser dev has no plugin.
  useEffect(() => {
    if (!platform.isNativeShell) {
      return
    }
    deepLinkIntake.startListener().catch((cause: unknown) => {
      logger.error('deep link listener failed to start:', cause)
    })
  }, [deepLinkIntake, platform, logger])

  return (
    <AppErrorBoundary>
      <UpdateProvider>
        <GraphProvider>
          <TooltipProvider>
            <SidebarWidthEffect />
            <WindowDragRegion />
            <App />
            <OutdatedWebEngineBanner />
            <OperationToasts />
            <ActiveWindowToaster />
          </TooltipProvider>
        </GraphProvider>
      </UpdateProvider>
    </AppErrorBoundary>
  )
}

/**
 * Toasts show in the window that last took focus, so a note window's action
 * reports where the user is.
 */
function ActiveWindowToaster(): ReactElement {
  const activeWindow = useActiveWindow()
  return (
    <PortalContainerProvider value={activeWindow.document.body}>
      <Toaster />
    </PortalContainerProvider>
  )
}
