import { useSessionFlag } from '@/lib/use-session-flag.ts'

/**
 * Session-wide (all notes) expanded state, like Reflect Classic's `backlinks-expanded`.
 */
const EXPANDED_STORAGE_KEY = 'reflect.backlinks-expanded'

/**
 * The incoming-backlinks section's expanded state: one flag for the whole
 * session, shared by every mounted surface. The daily stream shows one panel
 * per day, and the header toggle moves them all together.
 */
export function useBacklinksExpanded(): [boolean, (next: boolean) => void] {
  return useSessionFlag(EXPANDED_STORAGE_KEY, true)
}
