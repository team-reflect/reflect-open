import { setTheme } from '@tauri-apps/api/app'
import type { ThemeService } from '@reflect/app'
import type { LoggerService, ThemePreference, Unlisten } from '@reflect/core'

/**
 * Mirrors the theme preference into the Tauri app theme.
 */
export function syncTauriNativeTheme(theme: ThemeService, logger: LoggerService): Unlisten {
  let applied: ThemePreference | undefined

  const update = async (value: ThemePreference): Promise<void> => {
    if (applied == value) {
      return
    }

    applied = value
    try {
      await setTheme(value === 'system' ? null : value)
    } catch (cause: unknown) {
      if (applied === value) {
        applied = undefined
      }
      logger.error('failed to set the native theme', cause)
    }
  }

  const apply = (): void => {
    const { preference, settled } = theme.get()
    if (!settled) {
      return
    }
    void update(preference)
  }
  const unlisten = theme.subscribe(apply)
  apply()
  return unlisten
}
