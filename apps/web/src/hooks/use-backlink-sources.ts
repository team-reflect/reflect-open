import type { BacklinkSourceCursor } from '@reflect/types'
import { useCallback, useMemo } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import type { BacklinkContext, BacklinkContextPage } from '@reflect/core'
import { groupBacklinksBySource, type BacklinkSource } from '@/lib/group-backlinks.ts'
import { queryKeys } from '@/lib/query-client.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

const BACKLINK_SOURCES_PER_PAGE = 10
const CONTEXT_KEY_SEPARATOR = '\u{0}'

export interface BacklinkSources {
  /**
   * Inbound references grouped by source note, in the query's title order.
   */
  groups: BacklinkSource[]
  /**
   * Indexed inbound links before equal block contexts collapse for display.
   */
  count: number
  /**
   * True while the first load is in flight (`groups` is empty then).
   */
  isLoading: boolean
  /**
   * True when the index query failed. The index is the only backlinks source,
   * so render a failure as an error, never as an empty section.
   */
  isError: boolean
  hasNextPage: boolean
  isFetchingNextPage: boolean
  /**
   * True when loading another page failed. Loaded groups stay usable.
   */
  isFetchNextPageError: boolean
  /**
   * Loads the next source-note page when one is available and no load is active.
   */
  loadMore: () => void
}

function groupLoadedBacklinks(pages: readonly BacklinkContextPage[]): BacklinkSource[] {
  const contexts: BacklinkContext[] = []
  const seenContexts = new Set<string>()

  for (const page of pages) {
    for (const context of page.contexts) {
      if (context.snippet !== '') {
        const key = `${context.sourcePath}${CONTEXT_KEY_SEPARATOR}${context.snippet}`
        if (seenContexts.has(key)) {
          continue
        }
        seenContexts.add(key)
      }
      contexts.push(context)
    }
  }

  return groupBacklinksBySource(contexts)
}

/**
 * The incoming-backlinks data layer: one paginated indexed query per visible
 * note, kept fresh by the index invalidation hook, grouped across loaded
 * source-note pages. The graph root is part of the key, so a graph switch
 * never serves the previous graph's cached rows (the cache outlives the
 * workspace remount, and invalidation lags the reconcile).
 */
export function useBacklinkSources(path: string): BacklinkSources {
  const graph = useGraphInfo()
  const { backlinks } = useCoreServices()
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isPending,
    isError: queryIsError,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useInfiniteQuery({
    queryKey: queryKeys.index.backlinks(graph?.root, path),
    queryFn: ({ pageParam }) => {
      return backlinks.getBacklinksWithContext(path, {
        cursor: pageParam,
        limit: BACKLINK_SOURCES_PER_PAGE,
      })
    },
    initialPageParam: null as BacklinkSourceCursor | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: graph !== null,
  })
  const groups = useMemo(() => groupLoadedBacklinks(data?.pages ?? []), [data])
  const loadMore = useCallback(() => {
    if (!hasNextPage || isFetchingNextPage) {
      return
    }
    void fetchNextPage({ cancelRefetch: false })
  }, [fetchNextPage, hasNextPage, isFetchingNextPage])

  return {
    groups,
    count: data?.pages[0]?.indexedLinkCount ?? 0,
    isLoading: isPending,
    isError: queryIsError && data === undefined,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    loadMore,
  }
}
