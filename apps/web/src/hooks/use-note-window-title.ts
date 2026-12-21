import { useEffect } from 'react'
import { useAppServices } from '@/services/services-provider.tsx'

/**
 * Keep a note window's OS title on its current note across route changes and
 * renames, so the Window menu and ⌘-backtick cycling can tell windows apart.
 * `null` falls back to the app name.
 */
export function useNoteWindowTitle(title: string | null): void {
  const { window: appWindow } = useAppServices()
  useEffect(() => {
    void appWindow.setTitle(title ?? 'Reflect')
  }, [appWindow, title])
}
