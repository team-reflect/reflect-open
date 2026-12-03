import { useEffect, type ReactElement, type ReactNode } from 'react'
import type { UpdateState } from '@reflect/app'
import { UpdateToasts } from '@/components/update-toasts.ts'
import { useStore } from '@/lib/use-store.ts'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

interface UpdateProviderProps {
  children: ReactNode
  /**
   * Override the launch + periodic check. Defaults to on in the packaged app
   * and off in dev: `tauri dev` builds would otherwise prompt to "update" to
   * the released version.
   */
  autoCheck?: boolean
}

/**
 * Thin React shim over the app's `UpdateService`. Mounted above the graph gate so update checks run
 * from first launch, before any graph is open.
 */
export function UpdateProvider({ children, autoCheck }: UpdateProviderProps): ReactElement {
  const { update } = useAppServices()
  const { platform } = useCoreServices()
  const supported = update.supported
  const resolvedAutoCheck = autoCheck ?? !platform.isDev

  // One checker per app: `start` does nothing in a secondary note window.
  useEffect(() => {
    if (!supported) {
      return
    }
    if (resolvedAutoCheck) {
      update.start()
    }
    return () => {
      update.dispose()
    }
  }, [update, supported, resolvedAutoCheck])

  return (
    <>
      {supported ? <UpdateToasts /> : null}
      {children}
    </>
  )
}

/**
 * The update lifecycle state.
 */
export function useUpdateState(): UpdateState {
  return useStore(useAppServices().update)
}
