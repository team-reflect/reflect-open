import { resolveAllNotesPinnedFirst } from '@reflect/core'
import { useGraphActions } from '@/providers/graph-provider.tsx'
import { useSetting } from '@/providers/settings-provider.tsx'

/**
 * Whether All Notes lists pinned notes first on this platform.
 */
export function useAllNotesPinnedFirst(): boolean {
  const { platform } = useGraphActions()
  return resolveAllNotesPinnedFirst(useSetting('allNotesPinnedFirst'), platform)
}
