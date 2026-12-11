import { setTheme } from '@tauri-apps/api/app'
import type { ThemeService } from '@reflect/app'
import type { LoggerService, ThemePreference } from '@reflect/core'

/**
 * Mirrors the theme preference into the Tauri app theme, so native chrome (the
 * Windows title bar, the macOS appearance) follows the in-app theme. `system`
 * maps to `null`: a pinned theme also pins the webview's
 * `prefers-color-scheme`, so passing the resolved theme would lock the system
 * color scheme to it.
 */
export function syncTauriNativeTheme(theme: ThemeService, logger: LoggerService): void {
  let applied: ThemePreference | undefined
  const apply = async (): Promise<void> => {
    const { preference, settled } = theme.get()
    if (!settled || preference === applied) {
      return
    }
    applied = preference
    try {
      await setTheme(preference === 'system' ? null : preference)
    } catch (cause) {
      logger.error('failed to set the native theme', cause)
    }
  }
  theme.subscribe(() => void apply())
  void apply()
}
