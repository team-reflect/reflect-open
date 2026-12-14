import { useEffect } from 'react'
import { useCoreServices } from '@/services/services-provider.tsx'
import { useOwnerWindow } from '@/windows/owner-window.ts'

/**
 * Losing this window's focus is a settle point: every open note flushes,
 * then its pending title rename fires.
 */
export function useFlushOnBlur(): void {
  const { noteSessions } = useCoreServices()
  const ownerWindow = useOwnerWindow()
  useEffect(() => {
    const controller = new AbortController()
    ownerWindow.addEventListener('blur', () => void noteSessions.flushAll(), {
      signal: controller.signal,
    })
    return () => controller.abort()
  }, [noteSessions, ownerWindow])
}
