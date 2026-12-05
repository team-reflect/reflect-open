import { useCallback } from 'react'
import { useCoreServices } from '@/services/services-provider.tsx'

export interface NoteTrash {
  /**
   * Resolves `true` when every note went to the trash and `false` when any
   * could not. Failures (a per-note error or a missing graph) are reported
   * through the operations toast (`OperationsService.start`), not thrown.
   * The caller can close its confirm either way.
   */
  trash: (paths: readonly string[]) => Promise<boolean>
}

/**
 * Bulk-trash for the All Notes screen.
 *
 * - **Each row leaves the list as its delete lands.** `trashMany` marks each
 *   trashed note in the note-row overlay, so the row goes before the watcher's
 *   reindex. A failed note stays in the list, and so in the selection (which
 *   prunes only vanished rows), and the user can retry it.
 * - **`NoteActionsService.trashMany`, not raw `deleteNote`.** It discards any
 *   open editor session for the note after the file is gone, so a teardown
 *   flush cannot recreate the file. It also guards daily notes as defense in
 *   depth; All Notes filters them out before calling.
 * - **A failure does not strand the rest.** Deletes run sequentially and record
 *   failures instead of rethrowing mid-batch; the toast reports the count via
 *   the last error.
 */
export function useNoteTrash(): NoteTrash {
  const { noteActions } = useCoreServices()

  const trash = useCallback(
    async (paths: readonly string[]): Promise<boolean> => {
      if (paths.length === 0) {
        return true
      }
      const { failed } = await noteActions.trashMany(paths)
      return failed.length === 0
    },
    [noteActions],
  )

  return { trash }
}
