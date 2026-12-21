/**
 * Converts a keymap-registry binding (`Mod-d`) into a muda accelerator
 * (`CmdOrCtrl+D`). The binding grammar matches `keybindings.ts`: a trailing
 * `-` means the literal `-` key. muda accepts the key part verbatim, so only
 * the modifiers need translating.
 */

const ACCELERATOR_MODIFIERS: Record<string, string> = {
  mod: 'CmdOrCtrl',
  meta: 'Cmd',
  shift: 'Shift',
  alt: 'Alt',
  ctrl: 'Ctrl',
}

export function bindingToAccelerator(binding: string): string {
  const parts = binding.endsWith('-')
    ? [...binding.slice(0, -1).split('-').filter(Boolean), '-']
    : binding.split('-')

  return parts
    .map((part, index) => {
      const lower = part.toLowerCase()
      if (index < parts.length - 1 && Object.hasOwn(ACCELERATOR_MODIFIERS, lower)) {
        return ACCELERATOR_MODIFIERS[lower]
      }
      return part.length === 1 ? part.toUpperCase() : part
    })
    .join('+')
}
