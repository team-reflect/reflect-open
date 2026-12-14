import { act } from '@/test-utils/act.ts'
import { isOstensiblyEmptyNoteSource } from '@reflect/core'
import {
  createTestCoreServices,
  createTestDatabaseService,
  createTestPlatformService,
  type TestOpenGraph,
} from '@reflect/core/testing'
import { createTestAppServices } from '@reflect/app/testing'
import { deepLinkForRoute, installAppMenu, type AppCommandId, type Route } from '@reflect/app'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { PaletteProvider } from '@/components/command-palette/palette-provider.tsx'
import { NoteTemplatesProvider } from '@/providers/note-templates-provider.tsx'
import { ShortcutsProvider } from '@/providers/shortcuts-provider.tsx'
import { SidebarProvider } from '@/providers/sidebar-provider.tsx'
import { MOD_KEY } from '@/test-utils/mod-key.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { NoteWindowView } from '@/windows/note-window-view.tsx'

const GRAPH = { root: '/g', name: 'g', generation: 1 } satisfies TestOpenGraph

const NOTE_A = { kind: 'note', path: 'notes/a.md' } as const
const NOTE_B = { kind: 'note', path: 'notes/b.md' } as const

const MAIN_COMMANDS: readonly AppCommandId[] = [
  'nav.today',
  'palette.open',
  'graph.switch1',
  'sidebar.toggle',
]

/**
 * The providers `GraphWorkspace` mounts around the note windows.
 */
function workspace(children: ReactNode): ReactElement {
  return (
    <PaletteProvider>
      <ShortcutsProvider>
        <NoteTemplatesProvider>
          <SidebarProvider>{children}</SidebarProvider>
        </NoteTemplatesProvider>
      </ShortcutsProvider>
    </PaletteProvider>
  )
}

/**
 * Renders a desktop note window on `NOTE_A`, then navigates it to `NOTE_B`.
 * The main window handles {@link MAIN_COMMANDS} into `ran`.
 */
async function renderNoteWindowWithHistory(options?: { isMacosDesktop?: boolean }) {
  const isMacosDesktop = options?.isMacosDesktop ?? true
  const readSource = (): Promise<string> => Promise.resolve('# A\n')
  const core = createTestCoreServices({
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
  const appServices = createTestAppServices(core)
  const ran: AppCommandId[] = []
  const handlers = new AbortController()
  onTestFinished(() => handlers.abort())
  for (const id of MAIN_COMMANDS) {
    appServices.commands.handle(id, () => void ran.push(id), handlers.signal)
  }
  expect(appServices.noteWindows.open(deepLinkForRoute(NOTE_A) ?? '', 'main')).toBe(true)
  const [noteWindow] = appServices.noteWindows.get()
  if (noteWindow === undefined) {
    throw new Error('the note window did not open')
  }
  const { navigation } = noteWindow.services
  await renderInApp(<NoteWindowView noteWindow={noteWindow} />, {
    core,
    appServices,
    graph: GRAPH,
    wrapper: workspace,
  })
  const route = (): Route => navigation.get().route
  expect(route()).toEqual(NOTE_A)
  await act(() => navigation.navigate(NOTE_B))
  expect(route()).toEqual(NOTE_B)
  return { appServices, noteWindow, route, ran }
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
    const { route } = await renderNoteWindowWithHistory()

    const back = await act(() => press('['))
    // A consumed key equivalent never reaches the macOS menu.
    expect(back.defaultPrevented).toBe(true)
    expect(route()).toEqual(NOTE_A)

    const forward = await act(() => press(']'))
    expect(forward.defaultPrevented).toBe(true)
    expect(route()).toEqual(NOTE_B)
  })

  it('runs the history menu commands in the focused note window', async () => {
    const { appServices, noteWindow, route } = await renderNoteWindowWithHistory()
    appServices.windowsHost.setFocusedWindowLabel(noteWindow.label)

    appServices.appMenu.dispatchCommand('history.back')
    await expect.poll(route).toEqual(NOTE_A)

    appServices.appMenu.dispatchCommand('history.forward')
    await expect.poll(route).toEqual(NOTE_B)
  })

  it('runs main-window shortcuts in the main window after focusing it', async () => {
    const { appServices, ran } = await renderNoteWindowWithHistory()

    const today = await act(() => press('d'))
    const palette = await act(() => press('k'))
    const graph1 = await act(() => press('1', { code: 'Digit1' }))

    expect(today.defaultPrevented).toBe(true)
    expect(palette.defaultPrevented).toBe(true)
    expect(graph1.defaultPrevented).toBe(true)
    await expect.poll(() => ran).toEqual(['nav.today', 'palette.open', 'graph.switch1'])
    expect(appServices.windowsHost.record('main').focuses).toBe(3)
  })

  it('keeps main-window shortcuts in the note window while a block is active in it', async () => {
    const { noteWindow, ran } = await renderNoteWindowWithHistory()
    const block = new AbortController()
    onTestFinished(() => block.abort())
    noteWindow.services.commands.block([], block.signal)

    const today = await act(() => press('d'))
    const sidebar = await act(() => press('\\'))

    expect(today.defaultPrevented).toBe(true)
    expect(sidebar.defaultPrevented).toBe(true)
    expect(ran).toEqual([])
  })

  it('leaves native macOS menu-owned chords to AppKit while the menu is installed', async () => {
    const { appServices, ran } = await renderNoteWindowWithHistory()
    await installAppMenu(appServices.appMenu)

    const sidebar = await act(() => press('\\'))

    expect(sidebar.defaultPrevented).toBe(false)
    expect(ran).toEqual([])
  })

  it('runs the sidebar toggle in the main window off macOS', async () => {
    const { ran } = await renderNoteWindowWithHistory({ isMacosDesktop: false })

    const sidebar = await act(() => press('\\'))

    expect(sidebar.defaultPrevented).toBe(true)
    await expect.poll(() => ran).toEqual(['sidebar.toggle'])
  })

  it('toggles devtools on the note window itself', async () => {
    const { appServices, noteWindow } = await renderNoteWindowWithHistory()

    const devtools = await act(() => press('i', { shiftKey: true }))

    expect(devtools.defaultPrevented).toBe(true)
    expect(appServices.windowsHost.record(noteWindow.label).devtoolsToggles).toBe(1)
    expect(appServices.windowsHost.record('main').devtoolsToggles).toBe(0)
  })
})
