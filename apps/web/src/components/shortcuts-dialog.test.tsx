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

  it('filters individual bindings before compacting ranges and resets on close', async () => {
    await renderDialog()
    await openDialog()
    const search = page.getByRole('textbox', { name: 'Search shortcuts' })
    await expect.element(search).toHaveFocus()
    await expect.element(page.getByText('Switch to Graph 1–9')).toBeInTheDocument()
    await expect.element(page.getByText('Heading 1–6')).toBeInTheDocument()
    for (const [term, description] of [
      ['graph 7', 'Switch to Graph 7'],
      ['Heading 3', 'Heading 3'],
      ['Ctrl+Shift+J', 'Open the AI menu on the selection'],
    ] as const) {
      await search.fill(term)
      await expect.element(page.getByText(description)).toBeInTheDocument()
      expect(page.locate('li').elements()).toHaveLength(1)
    }
    await search.fill('no such command')
    await expect
      .element(page.getByText('No shortcuts match “no such command”.'))
      .toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    await openDialog()
    await expect.element(search).toHaveValue('')
    await expect.element(page.getByText('Bold')).toBeInTheDocument()
  })

  it('keeps search and short results stable across different groups', async () => {
    await renderDialog(true)
    const dialog = await openDialog()
    const search = page.getByRole('textbox')
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished))
    const top = search.element().getBoundingClientRect().top
    await search.fill('AI')
    expect(page.locate('li').elements()).toHaveLength(3)
    const height = dialog.getBoundingClientRect().height
    for (const term of [
      '⇧⌘J',
      '⌘⇧J',
      'Cmd Shift J',
      'Command+Shift+J',
      'Bold',
      'no such command',
    ]) {
      await search.fill(term)
      if (term.includes('J')) {
        await expect
          .element(page.getByText('Open the AI menu on the selection'))
          .toBeInTheDocument()
        expect(page.locate('li').elements()).toHaveLength(1)
      }
      expect(search.element().getBoundingClientRect().top).toBeCloseTo(top, 0)
      expect(dialog.getBoundingClientRect().height).toBeCloseTo(height, 0)
    }
  })

  it('wraps long descriptions and scrolls vertically in a narrow window', async () => {
    await page.viewport(390, 720)
    try {
      await renderDialog()
      const dialog = await openDialog()
      const list = page.getByRole('region', { name: 'Shortcut list' }).element()
      expect(dialog.getBoundingClientRect().height).toBeLessThanOrEqual(window.innerHeight)
      expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
      expect(list.scrollWidth).toBe(list.clientWidth)
      list.scrollTop = list.scrollHeight
      expect(list.scrollTop).toBeGreaterThan(0)
      await page.getByRole('textbox').fill('bold')
      expect(list.scrollTop).toBe(0)
    } finally {
      await page.viewport(900, 600)
    }
  })

  it('fits both columns on a large desktop without cutting off labels', async () => {
    await page.viewport(1440, 900)
    try {
      await renderDialog()
      const dialog = await openDialog()
      await document.fonts.ready
      await Promise.all(dialog.getAnimations().map((animation) => animation.finished))
      expect(dialog.getBoundingClientRect().top).toBeCloseTo(90, 0)
      expect(dialog.getBoundingClientRect().height).toBeCloseTo(720, 0)
      const list = page.getByRole('region', { name: 'Shortcut list' }).element()
      expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
      await page.viewport(1440, 1350)
      expect(list.scrollHeight).toBe(list.clientHeight)
      expect(list.scrollWidth).toBe(list.clientWidth)
      for (const label of dialog.querySelectorAll('li > span:first-child')) {
        expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth + 1)
      }
    } finally {
      await page.viewport(900, 600)
    }
  })

  it('closes on Escape', async () => {
    await renderDialog()
    await openDialog()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
  })
})
