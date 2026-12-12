import { formatBinding, type AppCommandId } from '@reflect/app'
import { AI_MENU_BINDING } from '@/editor/keymap.ts'
import { APP_SHORTCUTS, EDITOR_SHORTCUTS, type Shortcut } from './shortcuts.ts'

export type ShortcutRow = Shortcut & { rangeEnd?: number }

function groupShortcuts() {
  const app = new Map(APP_SHORTCUTS.map((item) => [item.id, item]))
  const editor = new Map(EDITOR_SHORTCUTS.map((item) => [item.binding, item]))
  function take<Key extends string>(map: Map<Key, Shortcut>, keys: Key[]) {
    const items: Shortcut[] = []
    for (const key of keys) {
      const item = map.get(key)
      if (item) {
        items.push({ ...item, description: item.description.replace(/…$/, '') })
        map.delete(key)
      }
    }
    return items
  }
  const commands = (...ids: AppCommandId[]) => take(app, ids)
  const editing = (...bindings: string[]) => take(editor, bindings)
  return {
    General: commands(
      'palette.open',
      'shortcuts.show',
      'settings.open',
      'sidebar.toggle',
      'dev.toggleDevtools',
    ),
    Navigation: [
      ...commands('nav.today', 'nav.allNotes', 'nav.tasks', 'history.back', 'history.forward'),
      ...take(app, [...app.keys()].filter((id) => id.startsWith('graph.switch')).sort()),
    ],
    Notes: commands(
      'note.new',
      'note.openInNewWindow',
      'note.togglePin',
      'note.copyDeepLink',
      'note.copyPath',
      'note.print',
      'audioMemo.toggle',
    ),
    Find: commands('note.find', 'note.findNext', 'note.findPrevious'),
    AI: [...commands('chat.open', 'chat.new'), ...editing(AI_MENU_BINDING)],
    Formatting: editing('Mod-b', 'Mod-i', 'Mod-e', 'Mod-Shift-x', 'Mod-Shift-h', 'Mod-Shift-k'),
    Blocks: editing(
      ...[...editor.keys()].filter((key) => /^Mod-Alt-\d$/.test(key)).sort(),
      'Mod-Shift-8',
      'Mod-Shift-7',
      'Mod-Shift-9',
      'Mod-Enter',
      'Mod-Shift-Enter',
      'Mod-.',
      'Alt-ArrowUp',
      'Alt-ArrowDown',
      'Shift-Enter',
    ),
    'Caret and selection': editing(
      'Mod-ArrowUp',
      'Mod-ArrowDown',
      'Mod-Shift-ArrowUp',
      'Mod-Shift-ArrowDown',
      'Escape',
    ),
    More: [...app.values(), ...editor.values()],
  }
}

const groups = groupShortcuts()
export const SHORTCUT_COLUMNS = [
  ['General', 'Navigation', 'Notes', 'Find'],
  ['AI', 'Formatting', 'Blocks', 'Caret and selection', 'More'],
] as const
export type ShortcutGroup = (typeof SHORTCUT_COLUMNS)[number][number]
const titles = SHORTCUT_COLUMNS.flat()

export function collapseRuns(items: Shortcut[]): ShortcutRow[] {
  const rows: ShortcutRow[] = []
  for (const item of items) {
    const previous = rows.at(-1)
    const digit = item.binding.slice(-1)
    if (previous && /^\d$/.test(digit) && item.description.endsWith(digit)) {
      const first = previous.binding.slice(-1)
      const prefix = item.description.slice(0, -1)
      if (
        previous.binding.slice(0, -1) === item.binding.slice(0, -1) &&
        previous.description === prefix + first &&
        Number(digit) === (previous.rangeEnd ?? Number(first)) + 1
      ) {
        previous.rangeEnd = Number(digit)
        continue
      }
    }
    rows.push({ ...item })
  }
  return rows.map((row) => {
    return row.rangeEnd ? { ...row, description: row.description + '–' + row.rangeEnd } : row
  })
}

const aliases = new Map([
  ['cmd', '⌘'],
  ['command', '⌘'],
  ['option', '⌥'],
  ['opt', '⌥'],
  ['control', 'ctrl'],
])

function chord(text: string, apple: boolean) {
  const tokens = text
    .toLowerCase()
    .replaceAll(/([⌘⇧⌥⌃])/g, ' $1 ')
    .split(/[+\s-]+/)
    .filter(Boolean)
  return tokens.map((token) => {
    if (token === 'mod') return apple ? '⌘' : 'ctrl'
    if (token === 'enter') return '↩'
    if (token === 'arrowup') return '↑'
    if (token === 'arrowdown') return '↓'
    const name = aliases.get(token) ?? token
    if (apple) {
      if (name === 'ctrl') return '⌃'
      if (name === 'shift') return '⇧'
      if (name === 'alt') return '⌥'
    }
    return name
  })
}

const modifiers = new Set(['⌘', '⇧', '⌥', '⌃', 'ctrl', 'shift', 'alt', 'win'])

export function shortcutGroups(query: string, apple: boolean) {
  const term = query.trim().toLowerCase()
  const keys = chord(term, apple)
  const fullChord = keys.length > 1 && keys.some((key) => !modifiers.has(key))
  const result = new Map<ShortcutGroup, ShortcutRow[]>()
  for (const title of titles) {
    const items = groups[title].filter(({ binding, description }) => {
      if (
        !term ||
        title.toLowerCase().includes(term) ||
        description.toLowerCase().includes(term) ||
        (!fullChord && binding.toLowerCase().includes(term))
      ) {
        return true
      }
      const label = formatBinding(binding, apple).join(apple ? '' : '+')
      if (!fullChord && label.toLowerCase().includes(term)) return true
      const tokens = chord(label, apple)
      if (fullChord && tokens.length !== keys.length) return false
      return keys.length > 0 && keys.every((key) => tokens.includes(key))
    })
    if (items.length > 0) result.set(title, collapseRuns(items))
  }
  return result
}
