import type { MaybePromise } from '@reflect/utils'
import type { UpdateState } from '@reflect/app'
import type { ReactElement } from 'react'
import { ArrowDownToLine, RefreshCw, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button.tsx'
import { useUpdate, useUpdateState } from '@/providers/update-provider.tsx'

interface UpdateAction {
  label: string
  icon: typeof RefreshCw
  run?: (() => MaybePromise<void>) | undefined
  spinning?: boolean | undefined
}

function describeUpdateAction(
  state: UpdateState,
  actions: ReturnType<typeof useUpdate>,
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
      if (state.during === 'install') {
        return { label: 'Retry', icon: ArrowDownToLine, run: actions.install }
      }
      return { label: 'Check for updates', icon: RefreshCw, run: actions.checkNow }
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

interface UpdateFieldProps {
  version: string
  onVersionClick: () => void
}

/**
 * The app version and, where the host updates itself, the update status and
 * one button whose label tracks the update lifecycle.
 */
export function UpdateField({ version, onVersionClick }: UpdateFieldProps): ReactElement {
  const state = useUpdateState()
  const update = useUpdate()
  const action = describeUpdateAction(state, update)
  const status = describeUpdateStatus(state)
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
        {state.phase === 'error' ? (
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
