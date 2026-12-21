import type {
  ContextMenuAction,
  ContextMenuItem,
  ContextMenuOptions,
  ContextMenuService,
} from '../commands/context-menu-service.ts'

export interface TestContextMenuService extends ContextMenuService {
  /**
   * The items of every context menu opened, in order.
   */
  popups(): readonly (readonly ContextMenuItem[])[]
  /**
   * Picks the enabled action `id` in the latest popup, and throws when there is none.
   */
  select(id: string): void
}

function findAction<Id extends string>(
  items: readonly ContextMenuItem<Id>[],
  id: string,
): ContextMenuAction<Id> | undefined {
  for (const item of items) {
    if (item.type === 'action' && item.id === id) {
      return item
    }
    if (item.type === 'submenu') {
      const found = findAction(item.items, id)
      if (found) {
        return found
      }
    }
  }
  return undefined
}

interface Popup {
  items: readonly ContextMenuItem[]
  select: (id: string) => void
}

class TestContextMenuServiceImpl implements TestContextMenuService {
  readonly #popups: Popup[] = []

  open<Id extends string>({ items, onSelect }: ContextMenuOptions<Id>): Promise<void> {
    this.#popups.push({
      items,
      select: (id) => {
        const item = findAction(items, id)
        if (!item || (item.disabled ?? false)) {
          throw new Error(`no enabled context menu action: ${id}`)
        }
        onSelect(item.id)
      },
    })
    return Promise.resolve()
  }

  popups(): readonly (readonly ContextMenuItem[])[] {
    return this.#popups.map((popup) => popup.items)
  }

  select(id: string): void {
    const latest = this.#popups.at(-1)
    if (!latest) {
      throw new Error(`no enabled context menu action: ${id}`)
    }
    latest.select(id)
  }
}

export function createTestContextMenuService(): TestContextMenuService {
  return new TestContextMenuServiceImpl()
}
