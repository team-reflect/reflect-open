import { BundleType, getBundleType } from '@tauri-apps/api/app'
import { relaunch } from '@tauri-apps/plugin-process'
import { check } from '@tauri-apps/plugin-updater'
import type { AvailableUpdate, UpdaterAdapter } from '@reflect/app'
import type { PlatformFacts } from '@reflect/core'

/**
 * The Tauri updater and process plugins. Both are registered only under
 * `#[cfg(desktop)]`, so use this adapter only in the desktop native shell.
 * macOS and AppImage installs replace the app on disk; NSIS hands over to its
 * installer and exits; `.deb` asks for a password through `pkexec`.
 */
export function createTauriUpdaterAdapter(platform: PlatformFacts): UpdaterAdapter {
  return {
    check: (): Promise<AvailableUpdate | null> => check(),
    relaunch: () => relaunch(),
    canInstallSilently: async () => {
      switch (platform.buildPlatform) {
        case 'darwin':
          return true
        case 'linux':
          return (await getBundleType()) === BundleType.AppImage
        default:
          return false
      }
    },
    installQuitsApp: platform.buildPlatform === 'windows',
  }
}
