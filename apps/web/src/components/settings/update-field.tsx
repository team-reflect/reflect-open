import type { MaybePromise } from '@reflect/utils'
import type { UpdateState } from '@reflect/app'
import { useEffect, useState, type ReactElement } from 'react'
import { ArrowDownToLine, RefreshCw, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button.tsx'
import { useAutoInstallUpdates, useSettingsService } from '@/providers/settings-provider.tsx'
import { useUpdate, useUpdateState } from '@/providers/update-provider.tsx'
import { useAppServices } from '@/services/services-provider.tsx'
import { SettingsSwitchField } from './switch-field.tsx'

interface UpdateAction {
  label: string
  icon: typeof RefreshCw
  run?: (() => MaybePromise<void>) | undefined
  spinning?: boolean | undefined
}

function describeUpdateAction(
  state: UpdateState,
  actions: Pick<ReturnType<typeof useUpdate>, 'checkNow' | 'install' | 'restart' | 'retryAction'>,
): UpdateAction {
  switch (state.phase) {
    case 'checking':
      return { label: 'Checking…', icon: RefreshCw, spinning: true }
    case 'available':
      return { label: 'Update', icon: ArrowDownToLine, run: actions.install }
    case 'downloading':
      return { label: 'Downloading…', icon: ArrowDownToLine }
    case 'ready':
      return { label: 'Restart to update', icon: RotateCw, run: actions.restart }
    case 'error':
      // A failed install still has its found update; a failed check re-checks.
      return state.during === 'install'
        ? { label: 'Retry', icon: ArrowDownToLine, run: actions.retryAction }
        : { label: 'Check for updates', icon: RefreshCw, run: actions.retryAction }
    default:
      return { label: 'Check for updates', icon: RefreshCw, run: actions.checkNow }
  }
}

function describeUpdateStatus(state: UpdateState): string | null {
  switch (state.phase) {
    case 'upToDate':
      return 'You’re up to date.'
    case 'available':
      return `Version ${state.version} is available.`
    case 'downloading':
      return state.percent === null
        ? `Downloading ${state.version}…`
        : `Downloading ${state.version}… ${state.percent}%`
    case 'ready':
      return `Version ${state.version} is installed.`
    default:
      return null
  }
}

/**
 * The app version and, where the host updates itself, the update status and
 * one button whose label tracks the update lifecycle.
 */
export function UpdateField({
  version,
  onVersionClick,
}: {
  version: string
  onVersionClick: () => void
}): ReactElement {
  const state = useUpdateState()
  const update = useUpdate()
  const action = describeUpdateAction(state, update)
  const status = update.supported ? describeUpdateStatus(state) : null
  const run = action.run
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <div className="min-w-0">
        <div onClick={onVersionClick} className="text-sm font-medium text-text">
          Version {version}
        </div>
        {status === null ? null : (
          <p role="status" className="mt-0.5 text-xs text-text-muted">
            {status}
          </p>
        )}
        {update.supported && state.phase === 'error' ? (
          <p role="alert" className="mt-0.5 text-xs text-red-500">
            {state.message}
          </p>
        ) : null}
      </div>
      {update.supported ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={run === undefined}
          onClick={run ? () => void run() : undefined}
          className="shrink-0 text-text-secondary"
        >
          <action.icon
            aria-hidden
            strokeWidth={1.75}
            className={action.spinning ? 'animate-spin' : undefined}
          />
          {action.label}
        </Button>
      ) : null}
    </div>
  )
}

function useCanInstallSilently(): boolean {
  const { update } = useAppServices()
  const [canInstallSilently, setCanInstallSilently] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void update.canInstallSilently().then((value) => {
      if (!controller.signal.aborted) {
        setCanInstallSilently(value)
      }
    })
    return () => controller.abort()
  }, [update])
  return canInstallSilently
}

/**
 * Shown only where found updates can install in the background.
 */
export function AutoInstallUpdatesField(): ReactElement | null {
  const { supported } = useUpdate()
  const canInstallSilently = useCanInstallSilently()
  const autoInstallUpdates = useAutoInstallUpdates()
  const settingsService = useSettingsService()
  if (!supported || !canInstallSilently) {
    return null
  }
  return (
    <SettingsSwitchField
      legend="Install updates automatically"
      checked={autoInstallUpdates}
      onCheckedChange={(autoInstallUpdates) => settingsService.update({ autoInstallUpdates })}
    />
  )
}
