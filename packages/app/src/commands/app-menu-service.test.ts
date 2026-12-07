import { describe, expect, it, vi } from 'vitest'
import {
  createTestIpcBridgeService,
  createTestLoggerService,
  createTestPlatformService,
  type TestPlatformOptions,
} from '@reflect/core/testing'
import { createTestAppMenuHost } from '../testing/app-menu.ts'
import { createTestWindowService } from '../testing/window.ts'
import type { AppCommandId } from './app-commands.ts'
import { createCommandService } from './command-service.ts'
import {
  createAppMenuService,
  type AppSubmenuLayout,
  type NativeMenuItem,
} from './app-menu-service.ts'
import { returnNull } from '@ocavue/utils'

const LAYOUT: AppSubmenuLayout[] = [
  {
    text: 'View',
    entries: [
      { kind: 'command', commandId: 'sidebar.toggle' },
      { kind: 'predefined', item: 'Separator' },
      { kind: 'command', commandId: 'theme.toggle', text: 'Switch theme' },
      { kind: 'predefined', item: 'Quit', text: 'Quit Reflect' },
    ],
  },
  { text: 'Window', nsAppRole: 'windows', entries: [{ kind: 'predefined', item: 'Minimize' }] },
]

function setup(options?: {
  // FIXME: label?: string|undefined
  label?: string
  platform?: TestPlatformOptions
  failPaste?: boolean
  handled?: readonly AppCommandId[]
  focusMainWindow?: () => Promise<void>
}) {
  const logger = createTestLoggerService()
  const commands = createCommandService({
    platform: createTestPlatformService(),
    logger: createTestLoggerService(),
  })
  // The commands that ran in this webview, in order.
  const ran: string[] = []
  const handlers = new AbortController()
  for (const id of options?.handled ?? ['sidebar.toggle', 'theme.toggle', 'note.find']) {
    commands.handle(id, () => void ran.push(id), handlers.signal)
  }
  const windows = createTestWindowService({
    // FIXME: why do we need ... here?
    ...(options?.label !== undefined ? { label: options.label } : {}),
    ...(options?.focusMainWindow !== undefined ? { focusMainWindow: options.focusMainWindow } : {}),
  })
  const ipc = createTestIpcBridgeService({
    commands: options?.failPaste ? {} : { menu_install_paste_and_match_style: returnNull },
    logger,
  })
  const host = createTestAppMenuHost()
  const menu = createAppMenuService({
    commands,
    window: windows,
    platform: createTestPlatformService(options?.platform),
    ipc,
    logger,
    host,
  })
  return { menu, host, commands, windows, ipc, logger, ran }
}

describe('install', () => {
  it('builds each submenu from the layout and the command registry', async () => {
    const { menu, host, ran } = setup({ platform: { isNativeShell: false } })

    await menu.install(LAYOUT)

    const [view, windowMenu] = host.appMenu() ?? []
    expect(view?.items).toEqual<NativeMenuItem[]>([
      {
        kind: 'command',
        id: 'sidebar.toggle',
        text: 'Toggle Sidebar',
        accelerator: 'CmdOrCtrl+\\',
        action: menu.dispatchCommand,
      },
      { kind: 'predefined', item: 'Separator' },
      { kind: 'command', id: 'theme.toggle', text: 'Switch theme', action: menu.dispatchCommand },
      { kind: 'predefined', item: 'Quit', text: 'Quit Reflect' },
    ])
    expect(view?.nsAppRole).toBeUndefined()
    expect(windowMenu).toMatchObject({ text: 'Window', nsAppRole: 'windows' })

    const sidebarToggle = view?.items[0]
    if (sidebarToggle?.kind !== 'command') {
      throw new Error('expected a command item')
    }
    sidebarToggle.action('sidebar.toggle')
    expect(ran).toEqual(['sidebar.toggle'])
    expect(menu.isInstalled()).toBe(true)
  })

  it('adds Paste and Match Style after the menu is installed and its roles are assigned', async () => {
    const { menu, host, ipc } = setup()
    let hostCallsAtPaste: readonly string[] = []
    ipc.onCommand('menu_install_paste_and_match_style', () => {
      hostCallsAtPaste = [...host.calls]
      return null
    })

    await menu.install(LAYOUT)

    expect(hostCallsAtPaste).toEqual(['buildAppMenu', 'setAsAppMenu', 'assignNsAppRoles'])
    expect(ipc.calls()).toEqual([{ command: 'menu_install_paste_and_match_style', args: {} }])
  })

  it('stays installed when Paste and Match Style cannot be added', async () => {
    const { menu, logger } = setup({ failPaste: true })

    await expect(menu.install(LAYOUT)).resolves.toBeUndefined()

    expect(menu.isInstalled()).toBe(true)
    expect(logger.getWarnings().map((entry) => entry.message)).toEqual([
      'failed to add the Paste and Match Style menu item:',
    ])
  })

  it('leaves the main window’s app-wide menu intact when a note window boots', async () => {
    const { menu, host, ipc } = setup({ label: 'note-1' })

    await menu.install(LAYOUT)

    expect(host.calls).toEqual([])
    expect(ipc.calls()).toEqual([])
    expect(menu.isInstalled()).toBe(false)
  })

  it('installs nothing off the macOS desktop', async () => {
    const { menu, host } = setup({ platform: { isMacosDesktop: false } })

    await menu.install(LAYOUT)

    expect(host.calls).toEqual([])
    expect(menu.isInstalled()).toBe(false)
  })

  it('rejects a layout that references an unknown command', async () => {
    const { menu } = setup()

    await expect(
      menu.install([
        {
          text: 'File',
          entries: [{ kind: 'command', commandId: 'no.such' as AppCommandId }],
        },
      ]),
    ).rejects.toThrow('native menu references unknown command: no.such')
    expect(menu.isInstalled()).toBe(false)
  })
})

describe('menu command dispatch', () => {
  const event = 'window:command' as const

  it('sends a focused-window menu action to the focused note window', async () => {
    const { menu, windows, ran } = setup()
    windows.setFocusedWindowLabel('note-1')

    menu.dispatchCommand('note.find')

    await vi.waitFor(() => {
      expect(windows.emitted()).toEqual([{ label: 'note-1', event, payload: 'note.find' }])
    })
    expect(windows.focusMainWindowCalls()).toBe(0)
    expect(ran).toEqual([])
  })

  it('focuses the main window before running a main-window menu action from a note window', async () => {
    const focus = Promise.withResolvers<void>()
    const { menu, windows, ran } = setup({
      handled: ['nav.today'],
      focusMainWindow: () => focus.promise,
    })
    windows.setFocusedWindowLabel('note-1')

    menu.dispatchCommand('nav.today')

    await vi.waitFor(() => expect(windows.focusMainWindowCalls()).toBe(1))
    expect(ran).toEqual([])
    expect(windows.emitted()).toEqual([])

    focus.resolve()
    await vi.waitFor(() => expect(ran).toEqual(['nav.today']))
  })

  it('skips focusing the main window when a main-window menu action has no handler', async () => {
    const { menu, windows, ran } = setup({ handled: [] })
    windows.setFocusedWindowLabel('note-1')
    const focusedWindowLabel = vi.spyOn(windows, 'focusedWindowLabel')

    menu.dispatchCommand('chat.new')

    await vi.waitFor(() => expect(focusedWindowLabel).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(windows.focusMainWindowCalls()).toBe(0)
    expect(windows.emitted()).toEqual([])
    expect(ran).toEqual([])
  })

  it('runs a menu action in the main window when it has focus without refocusing', async () => {
    const { menu, windows, ran } = setup({ handled: ['note.find', 'nav.today'] })

    menu.dispatchCommand('note.find')
    menu.dispatchCommand('nav.today')

    await vi.waitFor(() => expect(ran).toEqual(['note.find', 'nav.today']))
    expect(windows.focusMainWindowCalls()).toBe(0)
    expect(windows.emitted()).toEqual([])
  })

  it('does not guess the main window for focused-window commands when no webview is focused, but surfaces main for main-window commands', async () => {
    const { menu, windows, ran } = setup({ handled: ['note.find', 'nav.today'] })
    windows.setFocusedWindowLabel(null)
    const focusedWindowLabel = vi.spyOn(windows, 'focusedWindowLabel')

    menu.dispatchCommand('note.find')

    await vi.waitFor(() => expect(focusedWindowLabel).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(windows.focusMainWindowCalls()).toBe(0)
    expect(windows.emitted()).toEqual([])
    expect(ran).toEqual([])

    menu.dispatchCommand('nav.today')

    await vi.waitFor(() => expect(ran).toEqual(['nav.today']))
    expect(windows.focusMainWindowCalls()).toBe(1)
    expect(windows.emitted()).toEqual([])
  })

  it('runs in place outside a native shell, and ignores undeclared ids', () => {
    const { menu, ran } = setup({ platform: { isNativeShell: false } })
    menu.dispatchCommand('note.find')
    menu.dispatchCommand('no.such.command')
    expect(ran).toEqual(['note.find'])
  })

  it('runs focused-window commands that arrive in a note webview and ignores main-window ones', () => {
    const { menu, windows, ran } = setup({ label: 'note-1', handled: ['note.find', 'nav.today'] })
    const unlisten = menu.connect()

    windows.emitWindowEvent(event, 'note.find')
    windows.emitWindowEvent(event, 'nav.today')
    windows.emitWindowEvent(event, { command: 'note.find' } as unknown as string)
    unlisten()
    windows.emitWindowEvent(event, 'note.find')

    expect(ran).toEqual(['note.find'])
    expect(windows.emitted()).toEqual([])
  })

  it('ignores focused-window commands emitted to the main window', async () => {
    const { menu, windows, ran } = setup({ handled: ['note.find', 'nav.today'] })
    menu.connect()

    windows.emitWindowEvent(event, 'note.find')
    await Promise.resolve()

    expect(windows.focusMainWindowCalls()).toBe(0)
    expect(ran).toEqual([])
  })

  it('surfaces the main window to reveal a blocking modal when a handed-off command is blocked', async () => {
    const { menu, commands, windows, ran } = setup({ handled: ['nav.today'] })
    menu.connect()
    commands.block([], new AbortController().signal)

    windows.emitWindowEvent(event, 'nav.today')

    await vi.waitFor(() => expect(windows.focusMainWindowCalls()).toBe(1))
    expect(ran).toEqual([])
  })

  it('does not hand an unhandled focused-window command back to the main window', () => {
    const { menu, windows, ran } = setup({ label: 'note-1', handled: ['history.back'] })
    menu.connect()

    windows.emitWindowEvent(event, 'history.back')
    windows.emitWindowEvent(event, 'note.find')

    expect(ran).toEqual(['history.back'])
    expect(windows.emitted()).toEqual([])
  })

  it('focuses the main window before running a handed-off command', async () => {
    const focus = Promise.withResolvers<void>()
    const { menu, windows, ran } = setup({
      handled: ['nav.today'],
      focusMainWindow: () => focus.promise,
    })
    menu.connect()

    windows.emitWindowEvent(event, 'nav.today')

    await vi.waitFor(() => expect(windows.focusMainWindowCalls()).toBe(1))
    expect(ran).toEqual([])

    focus.resolve()
    await vi.waitFor(() => expect(ran).toEqual(['nav.today']))
  })

  it('forwards main-window commands directly to the main window on handoff', async () => {
    const { menu, windows } = setup({ label: 'note-1' })

    await menu.handOffToMainWindow('nav.today')

    expect(windows.emitted()).toEqual([{ label: 'main', event, payload: 'nav.today' }])
  })

  it('keeps a blocked command in the note window', () => {
    const { menu, commands, windows, ran } = setup({ label: 'note-1', handled: ['history.back'] })
    menu.connect()
    commands.block([], new AbortController().signal)

    windows.emitWindowEvent(event, 'history.back')

    expect(ran).toEqual([])
    expect(windows.emitted()).toEqual([])
  })

  it('drops a command that the main window has no handler for', async () => {
    const { menu, windows, ran } = setup({ handled: [] })
    menu.connect()

    windows.emitWindowEvent(event, 'note.new')
    await Promise.resolve()

    expect(windows.focusMainWindowCalls()).toBe(0)
    expect(ran).toEqual([])
    expect(windows.emitted()).toEqual([])
  })
})
