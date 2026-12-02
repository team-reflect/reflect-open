import type { ReactElement, ReactNode } from 'react'
import { createTestNativeChromeHost } from '@reflect/app/testing'
import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { ScreenProvider, useScreenEntry } from '@/routing/router.tsx'
import { ChromeTopBar } from '@/mobile/chrome/chrome-top-bar.tsx'
import type { NativeBarButton } from '@/mobile/chrome/native/protocol.ts'
import { lastChromeState, nativeChromeOptions } from '@/test-utils/native-chrome.tsx'
import { renderInApp } from '@/test-utils/render-in-app.tsx'

function bar(handlers: { back?: () => void; onAction?: (id: string) => void } = {}): ReactElement {
  return (
    <ChromeTopBar
      back={handlers.back ?? vi.fn()}
      trailing={[{ id: 'more', title: 'More actions', icon: 'ellipsis' }]}
      onAction={handlers.onAction ?? vi.fn()}
      title="Roadmap"
    />
  )
}

function rectOf(element: Element | null): DOMRect {
  if (element === null) {
    throw new Error('expected an element')
  }
  return element.getBoundingClientRect()
}

describe('ChromeTopBar with the web renderer', () => {
  it('centers the title between balanced corners', async () => {
    const view = await renderInApp(bar())

    const header = rectOf(view.container.querySelector('header'))
    const title = rectOf(view.container.querySelector('h1'))
    expect(title.left + title.width / 2).toBeCloseTo(header.left + header.width / 2, 1)

    const back = rectOf(view.container.querySelector('[aria-label="Back"]'))
    const more = rectOf(view.container.querySelector('[aria-label="More actions"]'))
    expect(back.left + back.width / 2 - header.left).toBeCloseTo(
      header.right - (more.left + more.width / 2),
      1,
    )
  })

  it('keeps the corners clear of an uneven side inset', async () => {
    document.documentElement.style.setProperty('--twsa-inset-right', '84px')
    try {
      const view = await renderInApp(bar())
      const header = rectOf(view.container.querySelector('header'))
      const more = rectOf(view.container.querySelector('[aria-label="More actions"]'))
      expect(more.right).toBeLessThanOrEqual(header.right - 84)
    } finally {
      document.documentElement.style.removeProperty('--twsa-inset-right')
    }
  })
})

function BelowScreen({ children }: { children: ReactNode }): ReactElement {
  const entry = useScreenEntry()
  return (
    <ScreenProvider entry={entry} focused={false}>
      {children}
    </ScreenProvider>
  )
}

describe('ChromeTopBar', () => {
  it('draws the corner buttons with the web renderer', async () => {
    const back = vi.fn()
    const onAction = vi.fn()
    const view = await renderInApp(bar({ back, onAction }))

    await view.getByRole('button', { name: 'Back' }).click()
    await view.getByRole('button', { name: 'More actions' }).click()
    expect(back).toHaveBeenCalledOnce()
    expect(onAction).toHaveBeenCalledWith('more')
  })

  it('hides a hidden menu button and opens the menu of a text button', async () => {
    const view = await renderInApp(
      <ChromeTopBar
        trailing={[
          {
            id: 'gone',
            title: 'Gone',
            icon: 'ellipsis',
            hidden: true,
            menu: [{ type: 'action', id: 'a', title: 'A', destructive: false }],
          },
          {
            id: 'sort',
            title: 'Sort',
            menu: [{ type: 'action', id: 'newest', title: 'Newest', destructive: false }],
          },
        ]}
        title="Notes"
      />,
    )

    expect(view.getByRole('button', { name: 'Gone' }).query()).toBeNull()
    await view.getByRole('button', { name: 'Sort' }).click()
    await expect.element(view.getByRole('menuitem', { name: 'Newest' })).toBeVisible()
  })

  it('draws the search field and the month title with the web renderer', async () => {
    const onChange = vi.fn()
    const searchView = await renderInApp(
      <ChromeTopBar
        search={{ value: '', placeholder: 'Search tasks…', label: 'Search tasks', onChange }}
      />,
    )
    await userEvent.fill(searchView.getByRole('searchbox', { name: 'Search tasks' }), 'a')
    expect(onChange).toHaveBeenCalledWith('a')
    await searchView.unmount()

    const monthView = await renderInApp(
      <ChromeTopBar
        title={{
          kind: 'month',
          month: '2026-11',
          selected: '2026-11',
          today: '2026-11',
          onPick: vi.fn(),
        }}
      />,
    )
    await expect.element(monthView.getByLabelText('Change month')).toBeInTheDocument()
    await expect.element(monthView.getByText('November 2026')).toBeVisible()
  })

  it('leaves the corner buttons to the shell with the native renderer', async () => {
    const host = createTestNativeChromeHost()
    const back = vi.fn()
    const onAction = vi.fn()
    const view = await renderInApp(bar({ back, onAction }), nativeChromeOptions(host))

    await vi.waitFor(() => {
      expect(lastChromeState(host)).toMatchObject({
        canBack: true,
        trailing: [{ id: 'more', title: 'More actions', icon: 'ellipsis' }],
      })
    })
    expect(view.getByRole('button', { name: 'Back' }).query()).toBeNull()
    const entryId = lastChromeState(host)?.entryId
    host.sendIntent({ type: 'back', entryId })
    host.sendIntent({ type: 'action', entryId, id: 'more' })
    expect(back).toHaveBeenCalledOnce()
    expect(onAction).toHaveBeenCalledWith('more')
  })

  it('registers no bar from a hidden stack layer and keeps a bar it does not own', async () => {
    // Three screens of one history entry: the later one owns its bar.
    const host = createTestNativeChromeHost()
    const header = (id: string): ReactElement => (
      <ChromeTopBar back={vi.fn()} trailing={[{ id, title: id }]} title={id} />
    )
    const screens = (withOlder: boolean): ReactElement => (
      <>
        {withOlder && header('older')}
        {header('top')}
        <BelowScreen>{header('below')}</BelowScreen>
      </>
    )
    const view = await renderInApp(screens(true), nativeChromeOptions(host))
    await vi.waitFor(() => {
      expect(lastChromeState(host)?.trailing.map((button: NativeBarButton) => button.id)).toEqual([
        'top',
      ])
    })
    await view.rerender(screens(false))
    expect(lastChromeState(host)?.trailing.map((button: NativeBarButton) => button.id)).toEqual([
      'top',
    ])
  })
})
