import { describe, expect, it } from 'vitest'
import type { ReactElement } from 'react'
import { isModEvent } from '@meowdown/core'
import { createTestWindowsHost } from '@reflect/app/testing'
import { createTestDatabaseService, createTestCoreServices } from '@reflect/core/testing'
import { useRouterState } from '@/routing/router.tsx'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { useNoteLinkNavigation } from './use-note-link-navigation.ts'

const ALPHA_LINK = 'reflect://note/notes%2Falpha.md'

function Harness(): ReactElement {
  const openNoteLink = useNoteLinkNavigation()
  const { route } = useRouterState()
  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          openNoteLink({
            target: { kind: 'note', path: 'notes/alpha.md' },
            openInNewWindow: isModEvent(event),
          })
        }}
      >
        Alpha
      </button>
      <output data-testid="route">{JSON.stringify(route)}</output>
    </>
  )
}

/**
 * Render the harness on the All Notes route.
 */
async function mount(options?: { multiWindow?: boolean }) {
  const core = createTestCoreServices({ database: createTestDatabaseService() })
  return await renderInApp(<Harness />, {
    core,
    appServices: { windowsHost: createTestWindowsHost({ multiWindow: options?.multiWindow }) },
    route: { kind: 'allNotes', tag: null },
  })
}

function route(view: Awaited<ReturnType<typeof mount>>): unknown {
  return JSON.parse(view.getByTestId('route').element().textContent ?? 'null')
}

function openedWindows(view: Awaited<ReturnType<typeof mount>>): readonly string[] {
  return view.appServices.noteWindows.get().map((window) => window.deepLink)
}

describe('useNoteLinkNavigation', () => {
  it('navigates a plain click in the current window', async () => {
    const view = await mount()

    await view.getByRole('button', { name: 'Alpha' }).click()

    await expect.poll(() => route(view)).toEqual({ kind: 'note', path: 'notes/alpha.md' })
    expect(openedWindows(view)).toEqual([])
  })

  it('opens a modifier-click in a note window without navigating', async () => {
    const view = await mount()

    await view.getByRole('button', { name: 'Alpha' }).click({ modifiers: ['ControlOrMeta'] })

    expect(openedWindows(view)).toEqual([ALPHA_LINK])
    expect(route(view)).toEqual({ kind: 'allNotes', tag: null })
  })

  it('navigates a modifier-click in place where note windows do not open', async () => {
    const view = await mount({ multiWindow: false })

    await view.getByRole('button', { name: 'Alpha' }).click({ modifiers: ['ControlOrMeta'] })

    await expect.poll(() => route(view)).toEqual({ kind: 'note', path: 'notes/alpha.md' })
  })
})
