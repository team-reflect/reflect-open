import { EDITOR_BINDING_DESCRIPTIONS } from '@/editor/keymap.ts'
import { isNotNullish } from '@ocavue/utils'
import { APP_COMMANDS, type AppCommand, type AppCommandId, type KeymapService } from '@reflect/app'

export interface Shortcut {
  // FIXME: let's just add an `id` field to this interface. this ensure that we don't need to write (Shortcut & { id: AppCommandId }) anymore
  binding: string
  description: string
}

/**
 * Both keymap scopes, straight from their registries, never hand-listed, so
 * the ⌘/ cheat-sheet and the Keyboard settings section can't drift from the
 * bindings that actually fire.
 */
export const APP_SHORTCUTS: (Shortcut & { id: AppCommandId })[] = Object.values(APP_COMMANDS)
  .map(({ id, keybinding, title }: AppCommand) => {
    return keybinding ? { id, binding: keybinding, description: title } : null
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
