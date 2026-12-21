import type { AppCommandId } from './app-commands.ts'
import type {
  AppMenuEntry,
  AppMenuService,
  AppSubmenuLayout,
  NativeMenuPredefinedItem,
} from './app-menu-service.ts'

/**
 * The native macOS application menu, ported from the Reflect Classic Electron
 * menu. Activations run through `CommandService.trigger`, the same path as
 * keydown bindings, so menu clicks respect the blocks of modal screens.
 */

function command(commandId: AppCommandId, text?: string): AppMenuEntry {
  return { kind: 'command', commandId, text }
}

function predefined(item: NativeMenuPredefinedItem, text?: string): AppMenuEntry {
  return { kind: 'predefined', item, text }
}

function separator(): AppMenuEntry {
  return predefined('Separator')
}

/**
 * The native menu structure. macOS replaces the first submenu's title with the
 * app name.
 */
export const APP_MENU_LAYOUT: readonly AppSubmenuLayout[] = [
  {
    text: 'Reflect',
    entries: [
      predefined({ About: null }, 'About Reflect'),
      command('whatsNew.show'),
      command('update.check'),
      separator(),
      command('settings.open', 'Settings…'),
      separator(),
      predefined('Services'),
      separator(),
      predefined('Hide', 'Hide Reflect'),
      predefined('HideOthers'),
      predefined('ShowAll'),
      separator(),
      predefined('Quit', 'Quit Reflect'),
    ],
  },
  {
    text: 'File',
    entries: [
      command('note.new'),
      command('note.attachFile'),
      separator(),
      command('note.copyPath'),
      command('note.copyDeepLink'),
      separator(),
      command('note.print'),
      separator(),
      predefined('CloseWindow'),
    ],
  },
  {
    text: 'Edit',
    entries: [
      predefined('Undo'),
      predefined('Redo'),
      separator(),
      predefined('Cut'),
      predefined('Copy'),
      predefined('Paste'),
      predefined('SelectAll'),
      separator(),
      command('note.find'),
      command('note.findNext'),
      command('note.findPrevious'),
    ],
  },
  {
    text: 'View',
    entries: [
      command('palette.open'),
      command('nav.today'),
      command('nav.allNotes'),
      command('nav.tasks'),
      command('chat.open'),
      separator(),
      command('history.back'),
      command('history.forward'),
      separator(),
      command('sidebar.toggle'),
      separator(),
      command('dev.toggleDevtools'),
    ],
  },
  {
    text: 'Window',
    nsAppRole: 'windows',
    entries: [
      command('note.openInNewWindow'),
      separator(),
      predefined('Minimize'),
      predefined('Maximize', 'Zoom'),
      separator(),
      predefined('BringAllToFront'),
    ],
  },
  {
    text: 'Help',
    nsAppRole: 'help',
    entries: [command('shortcuts.show')],
  },
]

/**
 * Call once at startup, before React mounts.
 *
 * macOS-only: other desktop platforms would render an in-window menubar, and
 * every shortcut already works there through the keydown path. `useCommandKeys`
 * prevents the default for most keys, so a focused webview never double-fires
 * a command. It exempts the sidebar toggle, so the menu owns that key.
 */
export async function installAppMenu(appMenu: AppMenuService): Promise<void> {
  await appMenu.install(APP_MENU_LAYOUT)
}
