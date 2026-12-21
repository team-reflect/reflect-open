import { WritableStore } from '@reflect/core'
import type { ColorScheme, SystemPreferencesService } from '../app/system-preferences-service.ts'

export interface TestSystemPreferencesOptions {
  reducedMotion?: boolean
  colorScheme?: ColorScheme
}

export interface TestSystemPreferencesService extends SystemPreferencesService {
  readonly reducedMotion: WritableStore<boolean>
  readonly colorScheme: WritableStore<ColorScheme>
}

export function createTestSystemPreferencesService(
  options?: TestSystemPreferencesOptions,
): TestSystemPreferencesService {
  return {
    reducedMotion: new WritableStore(options?.reducedMotion ?? false),
    colorScheme: new WritableStore<ColorScheme>(options?.colorScheme ?? 'light'),
  }
}
