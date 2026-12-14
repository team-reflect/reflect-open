import type { ContextMenuItem, ContextMenuOptions, ContextMenuService } from '@reflect/app'
import type { Resource } from '@tauri-apps/api/core'
import {
  CheckMenuItem,
  Menu,
  MenuItem,
  Submenu,
  type PredefinedMenuItemOptions,
} from '@tauri-apps/api/menu'
import { Window } from '@tauri-apps/api/window'
import { MAIN_WINDOW_LABEL } from '@reflect/app'

type MenuEntry = MenuItem | CheckMenuItem | Submenu | PredefinedMenuItemOptions

async function buildContextMenuEntries<Id extends string>(
  items: readonly ContextMenuItem<Id>[],
  onSelect: (id: Id) => void,
  onBuilt: (resource: Resource) => void,
): Promise<MenuEntry[]> {
  return await Promise.all(items.map((item) => buildContextMenuEntry(item, onSelect, onBuilt)))
}

async function buildContextMenuEntry<Id extends string>(
  item: ContextMenuItem<Id>,
  onSelect: (id: Id) => void,
  onBuilt: (resource: Resource) => void,
): Promise<MenuEntry> {
  if (item.type === 'separator') {
    return { item: 'Separator' }
  }
  let entry: MenuItem | CheckMenuItem | Submenu
  if (item.type === 'submenu') {
    entry = await Submenu.new({
      text: item.title,
      items: await buildContextMenuEntries(item.items, onSelect, onBuilt),
    })
  } else {
    // No id: Tauri keys click channels by id, so a shared id would replace an app menu item's channel.
    const options = {
      text: item.title,
      enabled: !(item.disabled ?? false),
      action: () => onSelect(item.id),
    }
    entry =
      item.checked === undefined
        ? await MenuItem.new(options)
        : await CheckMenuItem.new({ ...options, checked: item.checked })
  }
  onBuilt(entry)
  return entry
}

/**
 * Context menus through Tauri's menu API, for the native shell only. They
 * open at the cursor in the window `windowLabel`.
 */
export function createTauriContextMenuService(windowLabel: string): ContextMenuService {
  // The pick arrives after `popup()` resolves, so the previous menu is closed when the next one opens.
  let resources: Resource[] = []
  let latestPopup: Promise<void> = Promise.resolve()

  async function popupNow<Id extends string>({
    items,
    onSelect,
  }: ContextMenuOptions<Id>): Promise<void> {
    await Promise.allSettled(resources.map((resource) => resource.close()))
    const built: Resource[] = []
    resources = built
    const menu = await Menu.new({
      items: await buildContextMenuEntries(
        items,
        onSelect,
        (resource) => void built.push(resource),
      ),
    })
    built.push(menu)
    const target = windowLabel === MAIN_WINDOW_LABEL ? null : await Window.getByLabel(windowLabel)
    await menu.popup(undefined, target ?? undefined)
  }

  return {
    async open(options) {
      const open = (): Promise<void> => popupNow(options)
      latestPopup = latestPopup.then(open, open)
      await latestPopup
    },
  }
}
