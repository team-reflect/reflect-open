import type { DialogService } from '@reflect/app'
import { errorMessage } from '@reflect/core'
import type { MenuConfirm } from '@reflect/types'
import type { ToastController } from '@/lib/use-toasts.ts'
import type { ScreenChrome } from '@/mobile/chrome/screen-chrome.ts'

/**
 * The words of a failed action: the error's message, and its cause's.
 */
export function describeActionError(error: unknown): {
  title: string
  description: string | undefined
} {
  return {
    title: errorMessage(error),
    description:
      error instanceof Error && error.cause !== undefined ? errorMessage(error.cause) : undefined,
  }
}

/**
 * Shows a failed action as an error toast.
 */
export function toastActionError(toasts: ToastController, error: unknown): void {
  const { title, description } = describeActionError(error)
  toasts.add({ type: 'error', title, ...(description === undefined ? {} : { description }) })
}

/**
 * Run the action `id` of `chrome`. A rejection shows as an error toast.
 */
export async function runChromeAction(
  chrome: ScreenChrome | undefined,
  id: string,
  toasts: ToastController,
): Promise<void> {
  try {
    await chrome?.onAction?.(id)
  } catch (error) {
    toastActionError(toasts, error)
  }
}

/**
 * Asks `confirm` in an alert, as the iOS shell asks before a destructive menu
 * item. Resolves whether the user chose the action.
 */
export function askMenuConfirm(dialog: DialogService, confirm: MenuConfirm): Promise<boolean> {
  return dialog.confirm({
    title: confirm.title,
    message: confirm.message ?? '',
    confirm: confirm.action,
    cancel: 'Cancel',
    destructive: true,
  })
}
