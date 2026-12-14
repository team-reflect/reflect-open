import { GraphChooser } from '@/components/graph-chooser.tsx'
import { GraphWorkspace } from '@/components/graph-workspace.tsx'
import { LoadingScreen } from '@/components/loading-screen.tsx'
import { useGraphInfo, useGraphStatus } from '@/providers/graph-provider.tsx'
import { useAppServices } from '@/services/services-provider.tsx'
import { useEffect, type ReactElement } from 'react'

/**
 * Root component. Routes between the graph chooser and the workspace based on
 * whether a graph is open.
 */
export function App(): ReactElement {
  const { quitPolicy } = useAppServices()
  const graph = useGraphInfo()
  const status = useGraphStatus()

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
    return <GraphChooser />
  }

  // 'loading' | 'opening'
  return <LoadingScreen className="h-screen w-screen" />
}
