import type { MaybePromise } from '@reflect/utils'
import type { IpcBridgeService, LoggerService, PlatformFacts, Unlisten } from '@reflect/core'
import { MAIN_WINDOW_LABEL, type WindowService } from '../app/window-service.ts'
import { bindingToAccelerator } from './accelerator.ts'
import { APP_COMMANDS, type AppCommandId } from './app-commands.ts'
import type { CommandService } from './command-service.ts'

/**
 * A menu item whose behavior the operating system implements.
 */
export type NativeMenuPredefinedItem =
  | 'Separator'
  | 'Copy'
  | 'Cut'
  | 'Paste'
  | 'SelectAll'
  | 'Undo'
  | 'Redo'
  | 'Minimize'
  | 'Maximize'
  | 'Fullscreen'
  | 'Hide'
  | 'HideOthers'
  | 'ShowAll'
  | 'CloseWindow'
  | 'Quit'
  | 'Services'
  | 'BringAllToFront'
  | { About: null }

export type AppMenuEntry =
  | { kind: 'command'; commandId: AppCommandId; text?: string | undefined }
  | { kind: 'predefined'; item: NativeMenuPredefinedItem; text?: string | undefined }

export interface AppSubmenuLayout {
  text: string
  /**
   * macOS NSApp role: `windows` gains the automatic window list,
   * `help` gains the Search field.
   */
  nsAppRole?: 'windows' | 'help' | undefined
  entries: AppMenuEntry[]
}

interface NativeMenuCommand {
  kind: 'command'
  id: string
  text: string
  accelerator?: string | undefined
  action: (id: string) => void
}

interface NativeMenuPredefined {
  kind: 'predefined'
  item: NativeMenuPredefinedItem
  text?: string | undefined
}

/**
 * One item of a submenu, as an {@link AppMenuHost} builds it.
 */
export type NativeMenuItem = NativeMenuCommand | NativeMenuPredefined

export interface NativeSubmenu {
  text: string
  nsAppRole?: 'windows' | 'help' | undefined
  items: NativeMenuItem[]
}

/**
 * An application menu that an {@link AppMenuHost} built but has not installed yet.
 */
export interface NativeAppMenu {
  /**
   * Install the menu as the application menu, replacing the current one.
   */
  setAsAppMenu(): MaybePromise<void>
  /**
   * Give each submenu its `nsAppRole`. Call it after {@link setAsAppMenu}.
   */
  assignNsAppRoles(): MaybePromise<void>
}

/**
 * The native operations behind an {@link AppMenuService}.
 */
export interface AppMenuHost {
  buildAppMenu(submenus: readonly NativeSubmenu[]): MaybePromise<NativeAppMenu>
}

/**
 * The window event that carries a command to the webview that runs it.
 */
const WINDOW_COMMAND_EVENT = 'reflect://window-command'

/**
 * The native macOS application menu and cross-window command dispatch. Command
 * items take their id, label, and accelerator from the command registry, so
 * the menu matches the bindings.
 *
 * The menu is built once at startup, before the UI mounts. A `main-window`
 * command runs in and focuses the main window; a `focused-window` command
 * runs in whichever webview has focus.
 */
export interface AppMenuService {
  /**
   * Build the application menu from `layout` and install it, replacing the
   * host's default. Call once at startup: the menu holds command ids, not
   * state, so it never needs rebuilding.
   *
   * macOS-only, and only in the main window: menu actions use channels owned
   * by the webview that created them, so a note window must not replace the
   * app-wide menu with an inert copy.
   */
  install(layout: readonly AppSubmenuLayout[]): Promise<void>
  isInstalled(): boolean
  /**
   * Run a native menu activation in the target webview. A function property:
   * menu items hold it as their detached action.
   */
  dispatchCommand: (commandId: string) => void
  /**
   * Forward a `main-window` command from a secondary window to the main
   * window, which focuses itself before running it.
   */
  handOffToMainWindow(commandId: AppCommandId): Promise<void>
  /**
   * Run the commands that other webviews send to this one. Call once per
   * webview at startup.
   */
  connect(): Unlisten
}

export interface AppMenuServiceDeps {
  readonly commands: CommandService
  readonly window: WindowService
  readonly platform: PlatformFacts
  readonly ipc: IpcBridgeService
  readonly logger: LoggerService
  readonly host?: AppMenuHost | undefined
}

class AppMenuServiceImpl implements AppMenuService {
  readonly #deps: AppMenuServiceDeps
  #installed = false
  readonly #mainWindow: boolean

  constructor(deps: AppMenuServiceDeps) {
    this.#deps = deps
    this.#mainWindow = deps.window.isMainWindow()
  }

  async install(layout: readonly AppSubmenuLayout[]): Promise<void> {
    const { platform, ipc, logger, host } = this.#deps
    if (!host || !platform.isMacosDesktop || !this.#mainWindow) {
      return
    }
    const menu = await host.buildAppMenu(
      layout.map((submenu) => ({
        text: submenu.text,
        nsAppRole: submenu.nsAppRole,
        items: submenu.entries.map((entry) => this.#menuItem(entry)),
      })),
    )
    await menu.setAsAppMenu()
    this.#installed = true
    // Roles go after setAsAppMenu: attaching clones each NSMenu, and muda
    // resolves the role against the installed clone. Earlier, macOS adds no
    // automatic items (window list, tiling, Help search).
    await menu.assignNsAppRoles()
    // Adds Edit > "Paste and Match Style" to the installed menu. The menu API
    // cannot create it (it needs an AppKit selector); see `apps/tauri/src/menu.rs`.
    // Best-effort: the menu works without the item.
    try {
      await ipc.call('menu_install_paste_and_match_style', {})
    } catch (error) {
      logger.warn('failed to add the Paste and Match Style menu item:', error)
    }
  }

  isInstalled(): boolean {
    return this.#installed
  }

  readonly dispatchCommand = (commandId: string): void => {
    const id = this.#declaredId(commandId)
    if (id === null) {
      return
    }
    if (!this.#deps.platform.isNativeShell) {
      this.#deps.commands.trigger(id)
      return
    }
    void this.#routeMenuCommand(id)
  }

  connect(): Unlisten {
    return this.#deps.window.subscribeWindowEvent(WINDOW_COMMAND_EVENT, (payload) => {
      const id = typeof payload === 'string' ? this.#declaredId(payload) : null
      if (id === null) {
        return
      }
      if (this.#mainWindow) {
        if (APP_COMMANDS[id].target === 'main-window') {
          void this.#runMainCommandFromOtherWindow(id)
        }
        return
      }
      if (APP_COMMANDS[id].target === 'focused-window') {
        this.#deps.commands.trigger(id)
      }
    })
  }

  async handOffToMainWindow(commandId: AppCommandId): Promise<void> {
    try {
      await this.#deps.window.emitTo(MAIN_WINDOW_LABEL, WINDOW_COMMAND_EVENT, commandId)
    } catch (cause) {
      this.#deps.logger.error('command handoff to the main window failed:', cause)
    }
  }

  async #routeMenuCommand(commandId: AppCommandId): Promise<void> {
    const { window, logger } = this.#deps
    let focusedLabel: string | null = null
    try {
      focusedLabel = await window.focusedWindowLabel()
    } catch (cause) {
      logger.error('focused window lookup failed:', cause)
      return
    }

    if (focusedLabel === MAIN_WINDOW_LABEL) {
      this.#deps.commands.trigger(commandId)
      return
    }

    if (APP_COMMANDS[commandId].target === 'main-window') {
      await this.#runMainCommandFromOtherWindow(commandId)
      return
    }

    if (focusedLabel === null) {
      // A menu activation can briefly leave macOS without a focused webview.
      // Never guess `main` for a `focused-window` command: acting on the wrong
      // note is worse than leaving this one activation inert.
      return
    }

    try {
      await window.emitTo(focusedLabel, WINDOW_COMMAND_EVENT, commandId)
    } catch (cause) {
      // Never fall through to the main window: the command belongs to the
      // focused window, even if its event channel just disappeared.
      logger.error('focused window menu dispatch failed:', cause)
    }
  }

  async #runMainCommandFromOtherWindow(commandId: AppCommandId): Promise<void> {
    if (!this.#deps.commands.isHandled(commandId)) {
      return
    }
    // Surface the main window before running the command so navigation or
    // modal focus (e.g. `focusEditor` on Today) lands in a visible key window.
    // If a modal in `main` blocks `trigger`, surfacing still reveals the modal.
    await this.#deps.window.focusMainWindow()
    this.#deps.commands.trigger(commandId)
  }

  /**
   * The declared command id that `commandId` names, or `null`. The host
   * returns menu item ids as plain strings.
   */
  #declaredId(commandId: string): AppCommandId | null {
    return this.#deps.commands.list().find((command) => command.id === commandId)?.id ?? null
  }

  #menuItem(entry: AppMenuEntry): NativeMenuItem {
    if (entry.kind === 'predefined') {
      return {
        kind: 'predefined',
        item: entry.item,
        text: entry.text,
      }
    }
    const command = this.#deps.commands.list().find((candidate) => candidate.id === entry.commandId)
    if (!command) {
      throw new Error(`native menu references unknown command: ${entry.commandId}`)
    }
    const accelerator = command.keybinding ? bindingToAccelerator(command.keybinding) : undefined
    return {
      kind: 'command',
      id: command.id,
      text: entry.text ?? command.title,
      accelerator,
      action: this.dispatchCommand,
    }
  }
}

export function createAppMenuService(deps: AppMenuServiceDeps): AppMenuService {
  return new AppMenuServiceImpl(deps)
}
