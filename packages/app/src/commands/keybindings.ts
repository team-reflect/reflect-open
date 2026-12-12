/**
 * Helpers for keymap-registry bindings. A binding is ProseMirror-style:
 * modifiers and a final key joined by `-` (`Mod-d`).
 */

const APPLE_MODIFIERS: Record<string, string> = {
  mod: '⌘',
  meta: '⌘',
  shift: '⇧',
  alt: '⌥',
  ctrl: '⌃',
}

const GENERIC_MODIFIERS: Record<string, string> = {
  mod: 'Ctrl',
  meta: 'Win',
  shift: 'Shift',
  alt: 'Alt',
  ctrl: 'Ctrl',
}

const KEY_SYMBOLS: Record<string, string> = {
  enter: '↩',
  backspace: '⌫',
  escape: 'esc',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  space: '␣',
  tab: '⇥',
}

const MODIFIER_ORDER = ['Mod', 'Ctrl', 'Meta', 'Alt', 'Shift']

/**
 * The canonical spelling of a binding, so bindings that mean the same
 * keystroke compare equal as strings. `Mod` is ⌘ on Apple and Ctrl elsewhere,
 * so the platform's command key is spelled `Mod`; modifiers take one fixed
 * order and a letter key is lowercase. `Alt-Mod-L` becomes `Mod-Alt-l`, and on
 * Apple a ⌘1 keydown (`Meta-1`) becomes `Mod-1`.
 */
export function normalizeBinding(binding: string, apple: boolean): string {
  const separator = binding.lastIndexOf('-', binding.length - 2)
  const key = binding.slice(separator + 1)
  const modifiers = new Set(separator < 0 ? [] : binding.slice(0, separator).split('-'))
  for (const modifier of modifiers) {
    if (!MODIFIER_ORDER.includes(modifier)) {
      throw new Error(`unknown modifier "${modifier}" in keybinding "${binding}"`)
    }
  }
  if (modifiers.delete(apple ? 'Meta' : 'Ctrl')) {
    modifiers.add('Mod')
  }
  return [
    ...MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)),
    key.length === 1 ? key.toLowerCase() : key,
  ].join('-')
}

/**
 * Display order of modifiers: ⌃⌥⇧⌘ on Apple (as in macOS menus), Ctrl Alt
 * Shift elsewhere (as in Windows menus).
 */
const APPLE_MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'mod', 'meta']
const GENERIC_MODIFIER_ORDER = ['mod', 'ctrl', 'meta', 'alt', 'shift']

/**
 * Split a binding into display labels, one per key, modifiers first in the
 * platform's order. A trailing `-` is the literal `-` key (`Mod--`), not a
 * separator.
 */
export function formatBinding(binding: string, apple: boolean): string[] {
  const modifiers = apple ? APPLE_MODIFIERS : GENERIC_MODIFIERS
  const order = apple ? APPLE_MODIFIER_ORDER : GENERIC_MODIFIER_ORDER
  const parts = binding.endsWith('-')
    ? [...binding.slice(0, -1).split('-').filter(Boolean), '-']
    : binding.split('-')
  const key = parts.pop()!
  const lower = key.toLowerCase()
  const rank = (part: string) => order.indexOf(part.toLowerCase())
  const labels = parts
    .toSorted((a, b) => rank(a) - rank(b))
    .map((part) => {
      const lowerPart = part.toLowerCase()
      return Object.hasOwn(modifiers, lowerPart) ? modifiers[lowerPart]! : part
    })

  if (Object.hasOwn(KEY_SYMBOLS, lower)) {
    return [...labels, KEY_SYMBOLS[lower]!]
  }
  return [...labels, key.length === 1 ? key.toUpperCase() : key]
}
