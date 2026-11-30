import { useCallback } from 'react'
import type { LocalCliState, LocalCliStatus, Settings } from '@reflect/core'
import { useSelector } from '@/lib/use-store.ts'
import { useCoreServices } from '@/services/services-provider.tsx'

export interface UseLocalClisValue {
  /** Whether local AI CLI auto-detection is supported on this platform (macOS desktop). */
  supported: boolean
  /** Whether auto-detected local AI CLIs are enabled in settings. */
  enabled: boolean
  /** Persist whether local AI CLIs are enabled. */
  setEnabled: (enabled: boolean) => void
  /** Current CLI detection status. */
  status: LocalCliState['status']
  /** Latest detected CLI statuses. */
  clis: readonly LocalCliStatus[]
  /** Re-scan locally installed CLIs and their sign-in status. */
  refresh: () => Promise<readonly LocalCliStatus[]>
}

function selectLocalCliEnabled(settings: Settings): boolean {
  return settings.localCliEnabled
}

function selectLocalCliStatus(state: LocalCliState): LocalCliState['status'] {
  return state.status
}

function selectLocalClis(state: LocalCliState): readonly LocalCliStatus[] {
  return state.clis
}

/**
 * Local AI CLI detection state and settings toggle (macOS desktop only),
 * over `LocalCliService` and `SettingsService`.
 */
export function useLocalClis(): UseLocalClisValue {
  const { localCli, platform, settings } = useCoreServices()
  const enabled = useSelector(settings, selectLocalCliEnabled)
  const status = useSelector(localCli, selectLocalCliStatus)
  const clis = useSelector(localCli, selectLocalClis)

  const setEnabled = useCallback(
    (nextEnabled: boolean): void => {
      settings.update({ localCliEnabled: nextEnabled })
    },
    [settings],
  )

  const refresh = useCallback((): Promise<readonly LocalCliStatus[]> => {
    return localCli.refresh()
  }, [localCli])

  return {
    supported: platform.isMacosDesktop,
    enabled,
    setEnabled,
    status,
    clis,
    refresh,
  }
}
