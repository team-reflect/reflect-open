import { useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isDaily, type RetrievalHit } from '@reflect/core'
import { queryKeys } from '@/lib/query-client.ts'
import { useEmbedStatus } from '@/lib/use-embed-status.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useSemanticSearchEnabled } from '@/providers/settings-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

const SIMILAR_NOTES_LIMIT = 6

/**
 * The note's semantic neighbors ("Similar notes"), one query shared by every
 * surface that shows them. The graph root is part of the key because cached
 * rows must never outlive a graph switch.
 *
 * Neighbors are computed **once per note per session**, not on the index
 * invalidation scope: the lookup runs several vector KNN queries and would
 * re-run through any burst of graph activity for a panel that barely moves.
 * `onApplied` also fires *before* the embedding sync has written the save's new
 * vectors, so those refetches read the previous generation anyway. Neighbors
 * reflect the note as it was embedded when you opened it, and a reopen picks up
 * anything later.
 *
 * The daily-note emptiness gate below stays index-scoped: it must reopen when
 * a blank daily gets its first line. An empty *result* is left stale so a note
 * whose vectors land later fills in on its next mount. A daily observed empty
 * has had its content *wiped*, so its cached neighbors are dropped and the
 * refill recomputes.
 *
 * Gated on `semanticSearchEnabled`: disabling it empties every surface
 * immediately. The query stops fetching and the cached rows are masked too,
 * because a disabled query still reports its last data.
 */
export function useSimilarNotes(path: string): RetrievalHit[] {
  const graph = useGraphInfo()
  const semanticSearchSetting = useSemanticSearchEnabled()
  const queryClient = useQueryClient()
  const { semanticSearch, noteDocuments } = useCoreServices()
  const dailyNote = isDaily(path)
  const embedStatus = useEmbedStatus()
  const semanticSearchEnabled = semanticSearchSetting && embedStatus.status !== 'unsupported'
  const { data: dailyNoteIsEmpty } = useQuery({
    queryKey: queryKeys.index.dailyEmpty(graph?.root, path),
    queryFn: async () => noteDocuments.isOstensiblyEmpty(await noteDocuments.readSource(path)),
    enabled: graph !== null && dailyNote && semanticSearchEnabled,
  })
  const graphRoot = graph?.root
  // A daily observed empty was cleared: its cached neighbors (frozen at
  // `staleTime: Infinity` below) describe the deleted content. Dropping the
  // entry makes the refill compute fresh. Safe to run repeatedly because the
  // query is disabled while the gate is closed.
  useEffect(() => {
    if (dailyNoteIsEmpty === true) {
      queryClient.removeQueries({
        queryKey: queryKeys.similar.note(graphRoot, path),
        exact: true,
      })
    }
  }, [dailyNoteIsEmpty, queryClient, graphRoot, path])
  const enabled =
    graph !== null && semanticSearchEnabled && (!dailyNote || dailyNoteIsEmpty === false)
  const { data } = useQuery({
    queryKey: queryKeys.similar.note(graph?.root, path),
    queryFn: () => semanticSearch.similarNotes(path),
    enabled,
    staleTime: (query) => ((query.state.data?.length ?? 0) > 0 ? Infinity : 0),
    // Held for the session so revisiting a note is free; dropped wholesale on
    // a graph switch (dropSimilarNotesQueries).
    gcTime: Infinity,
  })
  // Slice off the query result (reference-stable via structural sharing) only
  // when it or the gate changes, so consumers get a stable array across the
  // sidebar's frequent re-renders instead of a fresh one every call.
  return useMemo(() => (enabled ? (data ?? []).slice(0, SIMILAR_NOTES_LIMIT) : []), [data, enabled])
}
