import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { FailedAudioMemo } from '@reflect/core'
import { queryKeys } from '@/lib/query-client.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

interface FailedAudioMemos {
  memos: FailedAudioMemo[]
  /**
   * The memo that is transcribed again right now.
   */
  retryingMemo: FailedAudioMemo | null
  retry: (memo: FailedAudioMemo) => void
}

/**
 * The open graph's audio memos that failed to transcribe, and the manual retry.
 */
export function useFailedAudioMemos(): FailedAudioMemos {
  const { audioMemo } = useCoreServices()
  const graph = useGraphInfo()
  const [retryingMemo, setRetryingMemo] = useState<FailedAudioMemo | null>(null)
  const { data, refetch } = useQuery({
    queryKey: queryKeys.audioMemo.failed(graph?.root),
    queryFn: () => audioMemo.listFailedTranscriptions(),
    enabled: graph !== null,
    refetchOnWindowFocus: true,
  })

  const retry = async (memo: FailedAudioMemo): Promise<void> => {
    setRetryingMemo(memo)
    await audioMemo.retryTranscription(memo.base)
    await refetch()
    setRetryingMemo(null)
  }

  return {
    memos: data ?? [],
    retryingMemo,
    retry: (memo) => {
      void retry(memo)
    },
  }
}
