import { expect, it } from 'vitest'
import { APP_COMMANDS } from './app-commands.ts'

it('matches every command id to its registry key', () => {
  for (const [key, command] of Object.entries(APP_COMMANDS)) {
    expect(command.id).toBe(key)
  }
})
