import type { PinnedNoteRow } from '@reflect/types'
import { useCoreServices } from '@/services/services-provider.tsx'
import { arrayMove } from '@dnd-kit/sortable'
import { updatePinOrder } from '@reflect/core'
import { useCallback } from 'react'
import { noop } from '@ocavue/utils'

export function useReorderPinnedNotes(
  pinned: readonly PinnedNoteRow[],
): (activePath: string, overPath: string) => void {
  const { noteActions } = useCoreServices()

  return useCallback(
    (activePath: string, overPath: string): void => {
      const activeIndex = pinned.findIndex((note) => note.path === activePath)
      const overIndex = pinned.findIndex((note) => note.path === overPath)
      if (activeIndex === -1 || overIndex === -1 || activeIndex === overIndex) {
        return
      }

      const moved: PinnedNoteRow[] = arrayMove([...pinned], activeIndex, overIndex)

      const renumbered: PinnedNoteRow[] = updatePinOrder(moved, activePath)

      const updated = renumbered.filter((a, index) => {
        const b = moved[index]
        return a && b && a.pinnedOrder !== b.pinnedOrder
      })

      // A failed write drops its overlay, so the shelf shows the index again.
      noteActions.reorderPinned(updated).catch(noop)
    },
    [noteActions, pinned],
  )
}
