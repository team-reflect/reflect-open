import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'
import { useCommandHandler } from './use-commands.ts'

/**
 * Register the web inspector shortcut for the current native window.
 * Plain-browser dev has no native shell, and keeps its own DevTools shortcut.
 */
export function useDevtoolsCommand(): void {
  const { platform } = useCoreServices()
  const app = useAppServices()

  useCommandHandler(
    'dev.toggleDevtools',
    platform.isNativeShell ? () => app.window.toggleDevtools() : undefined,
  )
}
