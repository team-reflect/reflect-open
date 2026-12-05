import { useStore } from '@/lib/use-store.ts'
import { useAppServices } from '@/services/services-provider.tsx'

/**
 * Whether the user prefers reduced motion, live.
 */
export function usePrefersReducedMotion(): boolean {
  return useStore(useAppServices().systemPreferences.reducedMotion)
}
