import { useEffect, type ReactElement } from 'react'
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

/**
 * The desktop surface tree: auto-update checks, the titlebar drag region, and
 * the graph chooser/workspace app, none of which exist on mobile.
 */
export function DesktopRoot(): ReactElement {
  const { noteMove, platform, logger, deepLinkIntake } = useCoreServices()
  useSuppressDefaultContextMenu()
  // Deep-link intake starts with the surface, not the workspace: a
  // `reflect://` URL that launched the app (or arrived on the graph chooser)
  // buffers in `intake.ts` until a graph opens. Browser dev has no plugin.
  // A note window's intake has no OS source: the plugin's event stream reaches
  // every webview, and only the main window navigates on OS-delivered URLs.
  // In-note `reflect://` clicks still navigate, because the intake and the
  // handler are per-webview state.
  useEffect(() => {
    if (!platform.isNativeShell) {
      return
    }
    deepLinkIntake.startListener().catch((cause: unknown) => {
      logger.error('deep link listener failed to start:', cause)
    })
  }, [deepLinkIntake, platform, logger])

  // Renames commit in whichever window drove them and broadcast on
  // `note:moved`. Every window follows, so its open sessions and router
  // history drop the dead path. The echo in the origin window is idempotent:
  // the session no longer matches `from`, and re-routing an absent entry is a
  // no-op.
  useEffect(() => noteMove.followNativeMoves(), [noteMove])

  return (
    <AppErrorBoundary>
      <UpdateProvider>
        <GraphProvider>
          <TooltipProvider>
            <SidebarWidthEffect />
            <WindowDragRegion />
            <App />
            <OutdatedWebEngineBanner />
            {/* Per window: each webview has its own operations store. */}
            <OperationToasts />
            <Toaster />
          </TooltipProvider>
        </GraphProvider>
      </UpdateProvider>
    </AppErrorBoundary>
  )
}
