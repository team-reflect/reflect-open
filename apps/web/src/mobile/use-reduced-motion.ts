import { useStore } from '@/lib/use-store.ts'
import { useAppServices } from '@/services/services-provider.tsx'

/**
 * Whether the user prefers reduced motion, live.
 */
export function usePrefersReducedMotion(): boolean {
  const { systemPreferences } = useAppServices()
  return useStore(systemPreferences.reducedMotion)
}
