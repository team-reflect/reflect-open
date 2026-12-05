export interface ContextMenuAction<Id extends string = string> {
  type: 'action'
  id: Id
  title: string
  disabled?: boolean | undefined
  /**
   * Any boolean makes a check item, so `false` shows an unchecked check item.
   */
  checked?: boolean | undefined
}

export interface ContextMenuSeparator {
  type: 'separator'
}

export interface ContextMenuSubmenu<Id extends string = string> {
  type: 'submenu'
  title: string
  items: readonly ContextMenuItem<Id>[]
}

export type ContextMenuItem<Id extends string = string> =
  | ContextMenuAction<Id>
  | ContextMenuSeparator
  | ContextMenuSubmenu<Id>

export interface ContextMenuOptions<Id extends string = string> {
  items: readonly ContextMenuItem<Id>[]
  onSelect: (id: Id) => void
}

export interface ContextMenuService {
  open<Id extends string>(options: ContextMenuOptions<Id>): Promise<void>
}

export function createUnsupportedContextMenuService(): ContextMenuService {
  return {
    open: async () => {
      return await Promise.reject(new Error('context menus are not supported on this host'))
    },
  }
}
