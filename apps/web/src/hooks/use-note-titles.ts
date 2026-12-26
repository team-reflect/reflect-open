import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-client.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

const NO_TITLES: ReadonlyMap<string, string> = new Map()

/**
 * The indexed titles of `paths`, read in one query. A path without an entry
 * has no indexed row (yet).
 */
export function useNoteTitles(paths: readonly string[]): ReadonlyMap<string, string> {
  const graph = useGraphInfo()
  const { indexQuery } = useCoreServices()
  const { data } = useQuery({
    queryKey: queryKeys.index.noteTitles(graph?.root, paths),
    queryFn: () => indexQuery.getNoteTitlesByPath(paths),
    enabled: graph !== null,
    placeholderData: keepPreviousData,
  })
  return data ?? NO_TITLES
}
