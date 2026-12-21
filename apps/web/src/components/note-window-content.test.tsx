import { act } from '@/test-utils/act.ts'
import { isOstensiblyEmptyNoteSource } from '@reflect/core'
import {
  createTestCoreServices,
  createTestDatabaseService,
  createTestPlatformService,
  type TestOpenGraph,
} from '@reflect/core/testing'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { PaletteProvider } from '@/components/command-palette/palette-provider.tsx'
import { NoteWindowContent } from '@/components/note-window-content.tsx'
import { FocusedDailyProvider } from '@/providers/focused-daily-provider.tsx'
import { NoteFindProvider } from '@/providers/note-find-provider.tsx'
import { NoteTemplatesProvider } from '@/providers/note-templates-provider.tsx'
import { ShortcutsProvider } from '@/providers/shortcuts-provider.tsx'
import { SidebarProvider } from '@/providers/sidebar-provider.tsx'
import { useRouterActions, useRouterState } from '@/routing/router.tsx'
import { MOD_KEY } from '@/test-utils/mod-key.ts'
import { renderHookInApp } from '@/test-utils/render-in-app.tsx'

const GRAPH = { root: '/g', name: 'g', generation: 1 } satisfies TestOpenGraph

const NOTE_A = { kind: 'note', path: 'notes/a.md' } as const
const NOTE_B = { kind: 'note', path: 'notes/b.md' } as const

/**
 * The providers `GraphWorkspace` mounts around a note window's content.
 */
function noteWindow(children: ReactNode): ReactElement {
  return (
    <PaletteProvider>
      <ShortcutsProvider>
        <NoteTemplatesProvider>
          <SidebarProvider>
            <FocusedDailyProvider>
              <NoteFindProvider>
                <NoteWindowContent />
                {children}
              </NoteFindProvider>
            </FocusedDailyProvider>
          </SidebarProvider>
        </NoteTemplatesProvider>
      </ShortcutsProvider>
    </PaletteProvider>
  )
}

/**
 * Renders a desktop note window on `NOTE_A`, then navigates it to `NOTE_B`.
 */
async function renderNoteWindowWithHistory(options?: { isMacosDesktop?: boolean }) {
  const isMacosDesktop = options?.isMacosDesktop ?? true
  const readSource = (): Promise<string> => Promise.resolve('# A\n')
  const core = createTestCoreServices({
    role: 'note-window',
    database: createTestDatabaseService(),
    platform: createTestPlatformService({
      isNativeShell: true,
      isMacosDesktop,
      isApplePlatform: MOD_KEY.metaKey,
    }),
    noteDocuments: {
      readSource,
      readExisting: readSource,
      commitFrontmatter: () => Promise.resolve(),
      commitSourceEdit: () => Promise.reject(new Error('commitSourceEdit is not stubbed')),
      isOstensiblyEmpty: isOstensiblyEmptyNoteSource,
    },
  })
  const rendered = await renderHookInApp(
    () => {
      const state = useRouterState()
      const actions = useRouterActions()
      return { state, actions }
    },
    { core, graph: GRAPH, route: NOTE_A, wrapper: noteWindow },
  )
  expect(rendered.appServices.window.isMainWindow()).toBe(false)
  await act(() => rendered.result.current.actions.navigate(NOTE_B))
  expect(rendered.result.current.state.route).toEqual(NOTE_B)
  return rendered
}

/**
 * Dispatches a cancelable Mod+`key` keydown on the window and returns it.
 */
function press(key: string, options: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, ...MOD_KEY, cancelable: true, ...options })
  window.dispatchEvent(event)
  return event
}

describe('note window commands', () => {
  it('⌘[ and ⌘] traverse the note window’s own history', async () => {
    const { result } = await renderNoteWindowWithHistory()

    const back = await act(() => press('['))
    // A consumed key equivalent never reaches the macOS menu, whose actions
    // run in the main window.
    expect(back.defaultPrevented).toBe(true)
    expect(result.current.state.route).toEqual(NOTE_A)

    const forward = await act(() => press(']'))
    expect(forward.defaultPrevented).toBe(true)
    expect(result.current.state.route).toEqual(NOTE_B)
  })

  it('runs the history menu commands routed to the note window', async () => {
    const { result, appServices } = await renderNoteWindowWithHistory()
    const windowEvent = 'window:command' as const
    onTestFinished(appServices.appMenu.connect())

    await act(() => appServices.window.emitWindowEvent(windowEvent, 'history.back'))
    expect(result.current.state.route).toEqual(NOTE_A)

    await act(() => appServices.window.emitWindowEvent(windowEvent, 'history.forward'))
    expect(result.current.state.route).toEqual(NOTE_B)
  })

  it('hands off main-window shortcuts directly to the main window on every desktop platform', async () => {
    const { appServices } = await renderNoteWindowWithHistory()
    const windowEvent = 'window:command' as const
    expect(appServices.appMenu.isInstalled()).toBe(false)

    const today = await act(() => press('d'))
    const palette = await act(() => press('k'))
    const graph1 = await act(() => press('1', { code: 'Digit1' }))

    expect(today.defaultPrevented).toBe(true)
    expect(palette.defaultPrevented).toBe(true)
    expect(graph1.defaultPrevented).toBe(true)
    expect(appServices.window.emitted()).toEqual([
      { label: 'main', event: windowEvent, payload: 'nav.today' },
      { label: 'main', event: windowEvent, payload: 'palette.open' },
      { label: 'main', event: windowEvent, payload: 'graph.switch1' },
    ])
  })

  it('does not hand off main-window shortcuts while a block is active in the note window', async () => {
    const { appServices } = await renderNoteWindowWithHistory()
    const block = new AbortController()
    onTestFinished(() => block.abort())
    appServices.commands.block([], block.signal)

    const today = await act(() => press('d'))
    const sidebar = await act(() => press('\\'))

    expect(today.defaultPrevented).toBe(true)
    expect(sidebar.defaultPrevented).toBe(true)
    expect(appServices.window.emitted()).toEqual([])
  })

  it('leaves native macOS menu-owned chords to AppKit in a macOS note window', async () => {
    const { appServices } = await renderNoteWindowWithHistory()
    expect(appServices.appMenu.isInstalled()).toBe(false)

    const sidebar = await act(() => press('\\'))

    expect(sidebar.defaultPrevented).toBe(false)
    expect(appServices.window.emitted()).toEqual([])
  })

  it('hands off sidebar toggle to the main window on non-macOS desktop note windows', async () => {
    const { appServices } = await renderNoteWindowWithHistory({ isMacosDesktop: false })

    const sidebar = await act(() => press('\\'))

    expect(sidebar.defaultPrevented).toBe(true)
    expect(appServices.window.emitted()).toEqual([
      { label: 'main', event: 'window:command', payload: 'sidebar.toggle' },
    ])
  })

  it('toggles devtools on the note window itself', async () => {
    const { appServices } = await renderNoteWindowWithHistory()

    const devtools = await act(() => press('i', { shiftKey: true }))

    expect(devtools.defaultPrevented).toBe(true)
    expect(appServices.window.devtoolsToggles()).toBe(1)
    expect(appServices.window.emitted()).toEqual([])
  })
})
