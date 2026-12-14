import { describe, expect, it, vi } from 'vitest'
import {
  createTestIpcBridgeService,
  createTestLoggerService,
  createTestPlatformService,
  type TestPlatformOptions,
} from '@reflect/core/testing'
import { createTestAppMenuHost } from '../testing/app-menu.ts'
import type { NoteWindowsService, WindowScopedServices } from '../app/note-windows-service.ts'
import { createWindowService } from '../app/window-service.ts'
import { createTestWindowsHost } from '../testing/window.ts'
import type { AppCommandId } from './app-commands.ts'
import { createCommandService, type CommandService } from './command-service.ts'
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
  platform?: TestPlatformOptions | undefined
  failPaste?: boolean | undefined
  handled?: readonly AppCommandId[] | undefined
  noteHandled?: readonly AppCommandId[] | undefined
  focus?: ((label: string) => Promise<void>) | undefined
}) {
  const logger = createTestLoggerService()
  // The commands that ran, as `label:id`, in order.
  const ran: string[] = []
  const handlers = new AbortController()
  const windows = createTestWindowsHost({ focus: options?.focus })
  const scoped = (label: string, handled: readonly AppCommandId[]) => {
    const commands = createCommandService({
      platform: createTestPlatformService(),
      logger: createTestLoggerService(),
    })
    for (const id of handled) {
      commands.handle(id, () => void ran.push(`${label}:${id}`), handlers.signal)
    }
    return {
      commands,
      window: createWindowService({ windows, label, logger }),
    } as Pick<WindowScopedServices, 'commands' | 'window'> as WindowScopedServices
  }
  const main = scoped('main', options?.handled ?? ['sidebar.toggle', 'theme.toggle', 'note.find'])
  const note = scoped('note-1', options?.noteHandled ?? ['note.find', 'history.back'])
  const noteWindows: Pick<NoteWindowsService, 'main' | 'servicesFor'> = {
    main,
    servicesFor: (label) => (label === 'main' ? main : label === 'note-1' ? note : null),
  }
  const ipc = createTestIpcBridgeService({
    commands: options?.failPaste ? {} : { menu_install_paste_and_match_style: returnNull },
    logger,
  })
  const host = createTestAppMenuHost()
  const menu = createAppMenuService({
    noteWindows,
    windows,
    platform: createTestPlatformService(options?.platform),
    ipc,
    logger,
    host,
  })
  const commands: CommandService = main.commands
  return { menu, host, commands, noteCommands: note.commands, windows, ipc, logger, ran }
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
    expect(ran).toEqual(['main:sidebar.toggle'])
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
  it('runs a focused-window menu action in the focused note window', async () => {
    const { menu, windows, ran } = setup()
    windows.setFocusedWindowLabel('note-1')

    menu.dispatchCommand('note.find')

    await vi.waitFor(() => expect(ran).toEqual(['note-1:note.find']))
    expect(windows.record('main').focuses).toBe(0)
  })

  it('focuses the main window before running a main-window menu action from a note window', async () => {
    const focus = Promise.withResolvers<void>()
    const { menu, windows, ran } = setup({
      handled: ['nav.today'],
      focus: () => focus.promise,
    })
    windows.setFocusedWindowLabel('note-1')

    menu.dispatchCommand('nav.today')

    await vi.waitFor(() => expect(windows.record('main').focuses).toBe(1))
    expect(ran).toEqual([])

    focus.resolve()
    await vi.waitFor(() => expect(ran).toEqual(['main:nav.today']))
  })

  it('skips focusing the main window when a main-window menu action has no handler', async () => {
    const { menu, windows, ran } = setup({ handled: [] })
    windows.setFocusedWindowLabel('note-1')
    const focusedWindowLabel = vi.spyOn(windows, 'focusedWindowLabel')

    menu.dispatchCommand('chat.new')

    await vi.waitFor(() => expect(focusedWindowLabel).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(windows.record('main').focuses).toBe(0)
    expect(ran).toEqual([])
  })

  it('runs a menu action in the main window when it has focus without refocusing', async () => {
    const { menu, windows, ran } = setup({ handled: ['note.find', 'nav.today'] })

    menu.dispatchCommand('note.find')
    menu.dispatchCommand('nav.today')

    await vi.waitFor(() => expect(ran).toEqual(['main:note.find', 'main:nav.today']))
    expect(windows.record('main').focuses).toBe(0)
  })

  it('does not guess the main window for focused-window commands when no window is focused, but surfaces main for main-window commands', async () => {
    const { menu, windows, ran } = setup({ handled: ['note.find', 'nav.today'] })
    windows.setFocusedWindowLabel(null)
    const focusedWindowLabel = vi.spyOn(windows, 'focusedWindowLabel')

    menu.dispatchCommand('note.find')

    await vi.waitFor(() => expect(focusedWindowLabel).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(ran).toEqual([])

    menu.dispatchCommand('nav.today')

    await vi.waitFor(() => expect(ran).toEqual(['main:nav.today']))
    expect(windows.record('main').focuses).toBe(1)
  })

  it('runs in place outside a native shell, and ignores undeclared ids', () => {
    const { menu, ran } = setup({ platform: { isNativeShell: false } })
    menu.dispatchCommand('note.find')
    menu.dispatchCommand('no.such.command')
    expect(ran).toEqual(['main:note.find'])
  })

  it('keeps a focused-window command that the note window cannot run out of the main window', async () => {
    const { menu, windows, noteCommands, ran } = setup({ noteHandled: ['history.back'] })
    windows.setFocusedWindowLabel('note-1')
    noteCommands.block([], new AbortController().signal)
    const focusedWindowLabel = vi.spyOn(windows, 'focusedWindowLabel')

    menu.dispatchCommand('history.back')
    menu.dispatchCommand('note.find')
    await vi.waitFor(() => expect(focusedWindowLabel).toHaveBeenCalledTimes(2))
    await Promise.resolve()

    expect(ran).toEqual([])
  })

  it('surfaces the main window to reveal a blocking modal when the command is blocked', async () => {
    const { menu, commands, windows, ran } = setup({ handled: ['nav.today'] })
    commands.block([], new AbortController().signal)

    await menu.runInMainWindow('nav.today')

    expect(windows.record('main').focuses).toBe(1)
    expect(ran).toEqual([])
  })

  it('drops a command that the main window has no handler for', async () => {
    const { menu, windows, ran } = setup({ handled: [] })

    await menu.runInMainWindow('note.new')

    expect(windows.record('main').focuses).toBe(0)
    expect(ran).toEqual([])
  })
})
