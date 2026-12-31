import {
  createContext,
  use,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'
import { createV1ImportService, type V1ImportService } from '@reflect/core'
import { V1ImportDialog } from '@/components/v1-import-dialog.tsx'
import { useStore } from '@/lib/use-store.ts'
import { useCoreServices } from '@/services/services-provider.tsx'

interface V1ImportContextValue {
  service: V1ImportService
  startImport: V1ImportService['start']
}

const V1ImportContext = createContext<V1ImportContextValue | null>(null)

interface V1ImportProviderProps {
  children: ReactNode
}

/**
 * Owns the Reflect Classic import for the workspace, so navigating away from
 * settings does not orphan it. Renders the modal progress dialog above the
 * routed views: the import is the only activity until it finishes, errors, or
 * is cancelled.
 */
export function V1ImportProvider({ children }: V1ImportProviderProps): ReactElement {
  const { ipc, fileChanges, graphSession, noteMove, clock, logger } = useCoreServices()
  const [service] = useState(() => {
    return createV1ImportService({ ipc, fileChanges, graphSession, noteMove, clock, logger })
  })
  const state = useStore(service)

  // Unmounting mid-import (graph switch, app teardown) cancels the import.
  useEffect(() => service.attach(), [service])

  const value = useMemo<V1ImportContextValue>(
    () => ({
      service,
      startImport: (exportPath) => service.start(exportPath),
    }),
    [service],
  )

  return (
    <V1ImportContext value={value}>
      {children}
      <V1ImportDialog
        state={state}
        onCancel={() => service.cancel()}
        onDismiss={() => service.dismiss()}
        onRetry={() => service.retry()}
      />
    </V1ImportContext>
  )
}

export function useV1Import(): V1ImportContextValue {
  const context = use(V1ImportContext)
  if (context === null) {
    throw new Error('useV1Import must be used within V1ImportProvider')
  }
  return context
}
