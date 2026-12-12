import { EDITOR_BINDING_DESCRIPTIONS } from '@/editor/keymap.ts'
import { isNotNullish } from '@ocavue/utils'
import { APP_COMMANDS, type CommandDeclaration, type KeymapService } from '@reflect/app'

export interface Shortcut {
  binding: string
  description: string
}

/**
 * Both keymap scopes, straight from their registries, never hand-listed, so
 * the ⌘/ cheat-sheet and the Keyboard settings section can't drift from the
 * bindings that actually fire.
 */
export const APP_SHORTCUTS: Shortcut[] = Object.values(APP_COMMANDS)
  .map((command: CommandDeclaration) => {
    return command.keybinding ? { binding: command.keybinding, description: command.title } : null
  })
  .filter(isNotNullish)

export const EDITOR_SHORTCUTS: Shortcut[] = Object.entries(EDITOR_BINDING_DESCRIPTIONS).map(
  ([binding, description]) => ({ binding, description }),
)

const registeredIn = new WeakSet<object>()

/**
 * Register both keymap scopes in `keymap`, the collision ledger: a keystroke
 * bound twice, in one scope or across them, throws. Idempotent per registry.
 */
export function registerAppKeymaps(keymap: KeymapService): void {
  if (registeredIn.has(keymap)) {
    return
  }
  registeredIn.add(keymap)
  keymap.register('editor', EDITOR_BINDING_DESCRIPTIONS)
  keymap.register(
    'app',
    Object.fromEntries(APP_SHORTCUTS.map(({ binding, description }) => [binding, description])),
  )
}

export interface ShortcutRow {
  /**
   * The binding of the first shortcut in the row.
   */
  binding: string
  /**
   * The last key of a collapsed run (`9` for ⌘1 to ⌘9).
   */
  lastKey?: string | undefined
  description: string
}

export interface ShortcutGroup {
  title: string
  rows: ShortcutRow[]
}

const GROUP_BINDINGS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['General', ['Mod-k', 'Mod-/', 'Mod-,', 'Mod-\\', 'Mod-Shift-i']],
  [
    'Navigation',
    [
      'Mod-d',
      'Mod-Shift-a',
      'Mod-t',
      'Mod-[',
      'Mod-]',
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `Mod-${n}`),
    ],
  ],
  ['Note', ['Mod-n', 'Mod-Shift-o', 'Mod-o', 'Alt-Mod-l', 'Alt-Mod-c', 'Mod-p', 'Mod-Shift-r']],
  ['Find', ['Mod-f', 'Mod-g', 'Mod-Shift-g']],
  ['AI', ['Mod-j', 'Mod-Shift-n', 'Mod-Shift-j']],
  ['Formatting', ['Mod-b', 'Mod-i', 'Mod-e', 'Mod-Shift-x', 'Mod-Shift-h', 'Mod-Shift-k']],
  [
    'Blocks',
    [
      ...[1, 2, 3, 4, 5, 6].map((level) => `Mod-Alt-${level}`),
      'Mod-Shift-8',
      'Mod-Shift-7',
      'Mod-Shift-9',
      'Mod-Enter',
      'Mod-Shift-Enter',
      'Mod-.',
      'Alt-ArrowUp',
      'Alt-ArrowDown',
      'Shift-Enter',
    ],
  ],
  [
    'Caret and selection',
    ['Mod-ArrowUp', 'Mod-ArrowDown', 'Mod-Shift-ArrowUp', 'Mod-Shift-ArrowDown', 'Escape'],
  ],
]

const NUMBERED = /^(.*\D)(\d)$/

function collapseRuns(shortcuts: Shortcut[]): ShortcutRow[] {
  const rows: ShortcutRow[] = []
  let run: { prefix: string; modifiers: string; first: Shortcut; last: number } | undefined
  const flush = () => {
    if (!run) {
      return
    }
    const firstKey = run.first.binding.slice(-1)
    rows.push(
      String(run.last) === firstKey
        ? { binding: run.first.binding, description: run.first.description }
        : {
            binding: run.first.binding,
            lastKey: String(run.last),
            description: `${run.prefix}${firstKey}–${run.last}`,
          },
    )
    run = undefined
  }
  for (const shortcut of shortcuts) {
    const match = NUMBERED.exec(shortcut.description)
    const modifiers = shortcut.binding.slice(0, -1)
    if (
      run &&
      match &&
      match[1] === run.prefix &&
      modifiers === run.modifiers &&
      shortcut.binding.slice(-1) === String(run.last + 1) &&
      match[2] === String(run.last + 1)
    ) {
      run.last += 1
      continue
    }
    flush()
    if (match && /\d$/.test(shortcut.binding) && match[2] === shortcut.binding.slice(-1)) {
      run = { prefix: match[1]!, modifiers, first: shortcut, last: Number(match[2]) }
    } else {
      rows.push({ binding: shortcut.binding, description: shortcut.description })
    }
  }
  flush()
  return rows
}

/**
 * Every shortcut from both registries, sorted into the cheat-sheet groups.
 * A binding that no group lists lands in "More", so none is ever hidden.
 */
export function groupShortcuts(shortcuts: Shortcut[]): ShortcutGroup[] {
  const byBinding = new Map(
    shortcuts.map((shortcut) => [
      shortcut.binding,
      { ...shortcut, description: shortcut.description.replace(/…$/, '') },
    ]),
  )
  const groups = GROUP_BINDINGS.map(([title, bindings]) => {
    const listed = bindings.map((binding) => byBinding.get(binding)).filter(isNotNullish)
    for (const shortcut of listed) {
      byBinding.delete(shortcut.binding)
    }
    return { title, rows: collapseRuns(listed) }
  })
  groups.push({ title: 'More', rows: collapseRuns([...byBinding.values()]) })
  return groups.filter((group) => group.rows.length > 0)
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = groupShortcuts([
  ...APP_SHORTCUTS,
  ...EDITOR_SHORTCUTS,
])
