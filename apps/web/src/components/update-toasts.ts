import { useEffect } from 'react'
import type { MaybePromise } from '@reflect/utils'
import type { UpdateService, UpdateState } from '@reflect/app'
import type { LoggerService } from '@reflect/core'
import { useToastController, type ToastController } from '@/lib/use-toasts.ts'
import { useStore } from '@/lib/use-store.ts'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

const UPDATE_TOAST_ID = 'reflect-update'
const UPDATE_CHECK_TOAST_ID = 'reflect-update-check'

async function runToastAction(
  action: () => MaybePromise<void>,
  logger: LoggerService,
): Promise<void> {
  try {
    await action()
  } catch (error: unknown) {
    logger.error('update toast action failed:', error)
  }
}

function showUpdateToast(
  toastController: ToastController,
  state: UpdateState,
  update: UpdateService,
  logger: LoggerService,
): void {
  switch (state.phase) {
    case 'available':
    case 'ready': {
      if (state.dismissed) {
        toastController.close(UPDATE_TOAST_ID)
        return
      }
      const ready = state.phase === 'ready'
      // `add()` with an existing id merges into the current toast, so every
      // phase sets each field it does not use to `undefined`.
      toastController.add({
        id: UPDATE_TOAST_ID,
        title: `Reflect ${state.version} is ${ready ? 'ready' : 'available'}`,
        description: undefined,
        type: undefined,
        // `timeout: 0` disables Base UI's auto-dismiss.
        timeout: 0,
        data: {
          dismissible: false,
          secondaryActionProps: { children: 'Later', onClick: () => update.dismiss() },
        },
        actionProps: {
          children: ready ? 'Restart' : 'Update',
          onClick: () => {
            return void runToastAction(() => (ready ? update.restart() : update.install()), logger)
          },
        },
      })
      return
    }
    case 'downloading':
      if (state.silent) {
        toastController.close(UPDATE_TOAST_ID)
        return
      }
      toastController.add({
        id: UPDATE_TOAST_ID,
        title: `Downloading ${state.version}`,
        description: state.percent !== null ? `${state.percent}%` : undefined,
        type: 'loading',
        timeout: 0,
        data: { dismissible: false },
        actionProps: undefined,
      })
      return
    case 'error':
      if (state.during === 'install') {
        toastController.add({
          id: UPDATE_TOAST_ID,
          title: 'Update failed',
          description: state.message,
          type: 'error',
          timeout: 0,
          data: { dismissible: true },
          actionProps: {
            children: 'Retry',
            onClick: () => void runToastAction(() => update.retryAction(), logger),
          },
        })
      } else {
        toastController.close(UPDATE_TOAST_ID)
      }
      return
    default:
      toastController.close(UPDATE_TOAST_ID)
  }
}

/**
 * Runs the user's own check and reports an outcome that has no prompt of its
 * own: "up to date" or a failed check.
 */
export async function checkForUpdates(
  update: UpdateService,
  toastController: ToastController,
): Promise<void> {
  await update.checkNow()
  const state = update.get()
  if (state.phase === 'upToDate') {
    toastController.add({ id: UPDATE_CHECK_TOAST_ID, title: 'You’re up to date.' })
  } else if (state.phase === 'error' && state.during === 'check') {
    toastController.add({
      id: UPDATE_CHECK_TOAST_ID,
      title: 'Couldn’t check for updates',
      description: state.message,
      type: 'error',
    })
  }
}

/**
 * Mirrors the auto-update lifecycle into the global toast surface (Plan 15).
 */
export function UpdateToasts(): null {
  const { update } = useAppServices()
  const { logger } = useCoreServices()
  const toastController = useToastController()
  const state = useStore(update)
  useEffect(() => {
    showUpdateToast(toastController, state, update, logger)
  }, [toastController, state, update, logger])
  return null
}
