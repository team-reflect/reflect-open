import { GraphChooser } from '@/components/graph-chooser.tsx'
import { GraphWorkspace } from '@/components/graph-workspace.tsx'
import { LoadingScreen } from '@/components/loading-screen.tsx'
import { useGraphError, useGraphInfo, useGraphStatus } from '@/providers/graph-provider.tsx'
import { useAppServices } from '@/services/services-provider.tsx'
import { useEffect, type ReactElement } from 'react'

/**
 * Root component. Routes between the graph chooser and the workspace based on
 * whether a graph is open.
 */
export function App(): ReactElement {
  const { quitPolicy, window } = useAppServices()
  const graph = useGraphInfo()
  const status = useGraphStatus()
  const error = useGraphError()

  // Quit-time persistence: flush dirty note buffers when exiting, awaiting
  // persistence before destruction but hiding the macOS main window first.
  // Unmount effects don't run on those paths.
  useEffect(() => {
    return quitPolicy.installDesktopQuitPolicy()
  }, [quitPolicy])

  if (status === 'ready' && graph) {
    return <GraphWorkspace graph={graph} />
  }

  if (status === 'choosing') {
    // A secondary note window never chooses: opening a graph from here would
    // re-root every other window. This state means its bootstrap failed (for
    // example, it raced a graph switch), so show that and stop.
    if (!window.isMainWindow()) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center gap-1 px-8 text-center text-sm text-text-muted">
          <p>This window couldn’t open the graph. Close it and reopen from the main window.</p>
          {error !== null ? <p className="text-xs">{error}</p> : null}
        </div>
      )
    }
    return <GraphChooser />
  }

  // 'loading' | 'opening'
  return <LoadingScreen className="h-screen w-screen" />
}
