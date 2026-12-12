import { AI_MENU_BINDING } from '@/editor/keymap.ts'
import { APP_SHORTCUTS, EDITOR_SHORTCUTS, type Shortcut } from './shortcuts.ts'

function appGroup(id: string) {
  if (/^(?:nav|history|palette|graph)\./.test(id)) return 'Navigation'
  if (/^(?:note|audioMemo)\./.test(id)) return 'Notes'
  return 'App & chat'
}

function editorGroup(binding: string) {
  if (/^Mod-(?:[bie]|Shift-[xhk]|Alt-[1-6])$/.test(binding)) return 'Formatting'
  if (
    /^(?:Mod-\.|(?:Shift|Mod|Mod-Shift)-Enter|Mod-Shift-[789]|Alt-Arrow(?:Up|Down))$/.test(binding)
  ) {
    return 'Blocks & lists'
  }
  if (
    binding === AI_MENU_BINDING ||
    binding === 'Escape' ||
    /^Mod-(?:Shift-)?Arrow(?:Up|Down)$/.test(binding)
  ) {
    return 'Cursor & selection'
  }
  return 'Other'
}

export type ShortcutGroup = ReturnType<typeof appGroup> | ReturnType<typeof editorGroup>
export type ShortcutRow = Shortcut & { rangeEnd?: number }

export function compactRange(
  items: Shortcut[],
  prefix: string,
  count: number,
  description: string,
): ShortcutRow[] {
  const keys = new Set<string>()
  for (let i = 1; i <= count; i++) {
    const key = prefix + i
    if (!items.some((item) => item.binding === key && item.description === description + ' ' + i)) {
      return items
    }
    keys.add(key)
  }
  return [
    ...items.filter((item) => !keys.has(item.binding)),
    { description, binding: prefix + '1', rangeEnd: count },
  ]
}

export function shortcutGroups(query: string, formatLabel: (binding: string) => string) {
  const term = query.trim().toLowerCase()
  const groups: Record<ShortcutGroup, Shortcut[]> = {
    Navigation: [],
    Notes: [],
    'App & chat': [],
    Formatting: [],
    'Blocks & lists': [],
    'Cursor & selection': [],
    Other: [],
  }
  function add(group: ShortcutGroup, item: Shortcut) {
    if (
      !term ||
      [group, item.description, item.binding, formatLabel(item.binding)].some((text) => {
        return text.toLowerCase().includes(term)
      })
    ) {
      groups[group].push(item)
    }
  }
  for (const item of APP_SHORTCUTS) add(appGroup(item.id), item)
  for (const item of EDITOR_SHORTCUTS) add(editorGroup(item.binding), item)
  return {
    ...groups,
    Navigation: compactRange(groups.Navigation, 'Mod-', 9, 'Switch to Graph'),
    Formatting: compactRange(groups.Formatting, 'Mod-Alt-', 6, 'Heading'),
  }
}
