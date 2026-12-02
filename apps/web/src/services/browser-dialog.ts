import type { ConfirmOptions, DialogService } from '@reflect/app'
import { buttonVariants } from '@/components/ui/button.tsx'

class BrowserDialogServiceImpl implements DialogService {
  pickFiles(): readonly string[] | null {
    return null
  }

  pickFolder(): string | null {
    return null
  }

  confirm({ title, message, confirm, cancel, destructive }: ConfirmOptions): Promise<boolean> {
    const dialog = document.createElement('dialog')
    dialog.setAttribute('closedby', 'any')
    dialog.className =
      'm-auto w-72 rounded-2xl bg-surface-canvas p-5 text-text shadow-xl backdrop:bg-black/40'
    const heading = document.createElement('h2')
    heading.className = 'text-base font-semibold'
    heading.textContent = title
    heading.id = crypto.randomUUID()
    dialog.setAttribute('aria-labelledby', heading.id)
    const text = document.createElement('p')
    text.className = 'mt-1 text-sm text-text-muted'
    text.textContent = message
    const form = document.createElement('form')
    form.method = 'dialog'
    form.className = 'mt-4 flex flex-col gap-2'
    const cancelButton = createButton(cancel, 'cancel', 'outline')
    // Enter never confirms a destructive action, as on iOS.
    cancelButton.autofocus = destructive
    form.append(
      createButton(confirm, 'confirm', destructive ? 'destructive' : 'default'),
      cancelButton,
    )
    dialog.append(heading, text, form)
    document.body.append(dialog)
    const { promise, resolve } = Promise.withResolvers<boolean>()
    dialog.addEventListener(
      'close',
      () => {
        dialog.remove()
        resolve(dialog.returnValue === 'confirm')
      },
      { once: true },
    )
    dialog.showModal()
    return promise
  }
}

function createButton(
  label: string,
  value: string,
  variant: 'default' | 'destructive' | 'outline',
): HTMLButtonElement {
  const button = document.createElement('button')
  button.value = value
  button.textContent = label
  button.className = buttonVariants({ variant, size: 'lg', className: 'w-full' })
  return button
}

/**
 * Plain-browser dev has no native open panel, so every picker reads as a
 * cancel. Alerts are modal `<dialog>` elements.
 */
export function createBrowserDialogService(): DialogService {
  return new BrowserDialogServiceImpl()
}
