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

const APPLE_ORDER = ['ctrl', 'alt', 'shift', 'mod', 'meta']
const GENERIC_ORDER = ['mod', 'ctrl', 'meta', 'alt', 'shift']

/**
 * Split a binding into display labels, one per key, modifiers first.
 * A trailing `-` is the literal `-` key (`Mod--`), not a separator.
 */
export function formatBinding(binding: string, apple: boolean): string[] {
  const modifiers = apple ? APPLE_MODIFIERS : GENERIC_MODIFIERS
  const parts = binding.endsWith('-')
    ? [...binding.slice(0, -1).split('-').filter(Boolean), '-']
    : binding.split('-')

  const order = apple ? APPLE_ORDER : GENERIC_ORDER
  const key = parts.pop()!
  parts.sort((a, b) => order.indexOf(a.toLowerCase()) - order.indexOf(b.toLowerCase()))
  parts.push(key)
  return parts.map((part, index) => {
    const lower = part.toLowerCase()
    if (index < parts.length - 1 && Object.hasOwn(modifiers, lower)) {
      return modifiers[lower]!
    }
    if (Object.hasOwn(KEY_SYMBOLS, lower)) {
      return KEY_SYMBOLS[lower]!
    }
    return part.length === 1 ? part.toUpperCase() : part
  })
}
