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
  it('focuses search and clears the query when reopened', async () => {
    await renderDialog()
    await openDialog()
    const search = page.getByRole('textbox', { name: 'Search shortcuts' })
    await expect.element(search).toHaveFocus()
    await expect.element(page.getByText('Switch to Graph 1–9')).toBeInTheDocument()
    await search.fill('graph 7')
    await expect.element(page.getByText('Switch to Graph 7')).toBeInTheDocument()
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

  it('keeps search in place when filtering by an Apple shortcut', async () => {
    await renderDialog(true)
    const dialog = await openDialog()
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished))
    const search = page.getByRole('textbox')
    const bounds = dialog.getBoundingClientRect()
    expect(bounds.top).toBeCloseTo(window.innerHeight / 10, 0)
    expect(bounds.left).toBeGreaterThan(0)
    expect(bounds.left).toBeCloseTo(window.innerWidth - bounds.right, 0)
    const top = search.element().getBoundingClientRect().top
    await search.fill('Cmd Shift J')
    await expect.element(page.getByText('Open the AI menu on the selection')).toBeInTheDocument()
    expect([...dialog.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual([
      '⇧',
      '⌘',
      'J',
    ])
    expect(search.element().getBoundingClientRect().top).toBeCloseTo(top, 0)
  })

  it('scrolls vertically and resets the list on search in a narrow window', async () => {
    await page.viewport(390, 720)
    try {
      await renderDialog()
      await openDialog()
      const list = page.getByRole('region', { name: 'Shortcut list' }).element()
      expect(list.scrollWidth).toBe(list.clientWidth)
      list.scrollTop = list.scrollHeight
      expect(list.scrollTop).toBeGreaterThan(0)
      await page.getByRole('textbox').fill('e')
      expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
      expect(list.scrollTop).toBe(0)
    } finally {
      await page.viewport(900, 600)
    }
  })
})
