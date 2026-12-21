import type { NoteRow } from '@reflect/types'
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { applyNoteRowOverlay } from '@reflect/core'
import { useNoteRowOverlay } from '@/hooks/note-row-overlay.ts'
import { queryKeys } from '@/lib/query-client.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

export interface NoteRowState {
  /**
   * The overlay-bridged row, `null` while loading or when no row exists.
   */
  readonly row: NoteRow | null
  /**
   * True once the row query has settled, so a `null` row means "no row".
   */
  readonly settled: boolean
}

/**
 * One note's index row plus whether the query has settled, to tell "still
 * loading" from "no indexed row yet" (a visible note can predate its row).
 * Index invalidation keeps the row fresh. The optimistic
 * {@link useNoteRowOverlay} makes it consistent with an in-app write at once:
 * this hook merges the overlay over the row until the index agrees.
 */
export function useNoteRowState(path: string): NoteRowState {
  const graph = useGraphInfo()
  const { indexQuery, noteRows } = useCoreServices()
  const { data, isFetched } = useQuery({
    queryKey: queryKeys.index.note(graph?.root, path),
    queryFn: async () => (await indexQuery.getNote(path)) ?? null,
    enabled: graph !== null,
  })
  const row = data ?? null
  const overlay = useNoteRowOverlay(path)

  // An effect, not a render-time mutation: the store is shared, and writing
  // it during render would tear other subscribers.
  useEffect(() => {
    if (overlay !== null) {
      noteRows.reconcile(path, row)
    }
  }, [noteRows, path, overlay, row])

  return { row: applyNoteRowOverlay(row, overlay), settled: isFetched }
}

/**
 * {@link useNoteRowState}'s row alone, for the common callers that treat
 * loading and missing alike: `null` covers both.
 */
export function useNoteRow(path: string): NoteRow | null {
  return useNoteRowState(path).row
}
