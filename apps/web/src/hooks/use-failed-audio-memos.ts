import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { FailedAudioMemo } from '@reflect/core'
import { queryKeys } from '@/lib/query-client.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

interface FailedAudioMemos {
  memos: FailedAudioMemo[]
  /**
   * The base of the memo that is transcribed again right now.
   */
  retryingBase: string | null
  retry: (base: string) => void
}

/**
 * The open graph's audio memos that failed to transcribe, and the manual retry.
 */
export function useFailedAudioMemos(): FailedAudioMemos {
  const { audioMemo } = useCoreServices()
  const graph = useGraphInfo()
  const [retryingBase, setRetryingBase] = useState<string | null>(null)
  const { data, refetch } = useQuery({
    queryKey: queryKeys.audioMemo.failed(graph?.root),
    queryFn: () => audioMemo.listFailedTranscriptions(),
    enabled: graph !== null,
  })

  const retry = async (base: string): Promise<void> => {
    setRetryingBase(base)
    try {
      await audioMemo.retryTranscription(base)
      await refetch()
    } catch {
      // The list keeps its last state.
    }
    setRetryingBase(null)
  }

  return {
    memos: data ?? [],
    retryingBase,
    retry: (base) => {
      void retry(base)
    },
  }
}
