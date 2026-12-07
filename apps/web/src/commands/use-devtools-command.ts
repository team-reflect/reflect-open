import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'
import { useCommandHandler } from './use-commands.ts'

/**
 * Register the web inspector shortcut for the current native window.
 * Plain-browser dev has no native shell, and its own DevTools.
 */
export function useDevtoolsCommand(): void {
  const { platform } = useCoreServices()
  const app = useAppServices()

  useCommandHandler('dev.toggleDevtools', async () => {
    if (!platform.isNativeShell) {
      return
    }
    try {
      await app.window.toggleDevtools()
    } catch {
      // FIXME: print log
      // Best effort: a debug affordance never interrupts the user.
    }
  })
}
