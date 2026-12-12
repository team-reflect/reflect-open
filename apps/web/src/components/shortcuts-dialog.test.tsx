import { page, userEvent } from 'vitest/browser'
import { describe, expect, it } from 'vitest'
import '@/test-utils/locator.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { ShortcutsDialog } from './shortcuts-dialog.tsx'
import { ShortcutsProvider, useShortcuts } from '@/providers/shortcuts-provider.tsx'

function OpenButton() {
  const { openShortcuts } = useShortcuts()
  return (
    <button type="button" onClick={openShortcuts}>
      open
    </button>
  )
}

function renderDialog(isApplePlatform = false) {
  return renderInApp(
    <ShortcutsProvider>
      <OpenButton />
      <ShortcutsDialog />
    </ShortcutsProvider>,
    { platform: { isApplePlatform } },
  )
}

async function openDialog(): Promise<HTMLElement | SVGElement> {
  await userEvent.click(page.getByRole('button', { name: 'open' }))
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect.element(dialog).toBeInTheDocument()
  return dialog.element()
}

describe('ShortcutsDialog', () => {
  it('renders nothing until opened', async () => {
    await renderDialog()
    expect(page.getByRole('dialog').query()).toBeNull()
  })

  it('lists both keymap scopes from the registries', async () => {
    await renderDialog()
    await openDialog()
    // One row from each scope, derived data, so any registered binding works.
    await expect.element(page.getByText('Go to Today')).toBeInTheDocument()
    await expect.element(page.getByText('Bold')).toBeInTheDocument()
    // The cheat-sheet lists itself; a user who forgot ⌘/ can re-learn it here.
    await expect
      .element(page.locate('li').filter({ hasText: 'Keyboard Shortcuts' }))
      .toBeInTheDocument()
  })

  it('lists the AI menu shortcut with the Apple command chord', async () => {
    await renderDialog(true)
    await openDialog()

    const row = page.getByText('Open the AI menu on the selection').element().closest('li')

    if (row === null) {
      throw new Error('AI menu shortcut row was not rendered')
    }
    expect([...row.querySelectorAll('kbd')].map((keycap) => keycap.textContent)).toEqual([
      '⇧',
      '⌘',
      'J',
    ])
  })

  it('keeps the sheet within the viewport and scrolls the shortcut rows', async () => {
    await renderDialog()
    const dialog = await openDialog()
    expect(dialog.className).toContain('max-h-[calc(100dvh-2rem)]')
    expect(dialog.className).toContain('overflow-hidden')
    expect(dialog.querySelector('.overflow-y-auto')).toBeTruthy()
  })

  it('collapses numbered runs into one row', async () => {
    await renderDialog(true)
    await openDialog()
    const row = page.getByText('Switch to Graph 1–9').element().closest('li')
    expect([...row!.querySelectorAll('kbd')].map((keycap) => keycap.textContent)).toEqual([
      '⌘',
      '1–9',
    ])
    expect(page.getByText('Switch to Graph 2').query()).toBeNull()
  })

  it('filters rows and groups by the query', async () => {
    await renderDialog()
    await openDialog()
    await userEvent.fill(page.getByRole('textbox', { name: 'Filter shortcuts' }), 'heading')
    await expect.element(page.getByText('Heading 1–6')).toBeInTheDocument()
    expect(page.getByText('Bold').query()).toBeNull()

    await userEvent.fill(page.getByRole('textbox', { name: 'Filter shortcuts' }), 'zzz')
    await expect.element(page.getByText('No shortcuts match “zzz”.')).toBeInTheDocument()
  })

  it('closes on Escape', async () => {
    await renderDialog()
    await openDialog()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
  })
})
