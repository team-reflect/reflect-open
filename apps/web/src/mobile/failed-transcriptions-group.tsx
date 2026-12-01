import type { ReactElement } from 'react'
import { useFailedAudioMemos } from '@/hooks/use-failed-audio-memos.ts'
import { SettingsButtonRow, SettingsGroup } from './settings-list.tsx'

/**
 * The audio memos that failed to transcribe, each with a retry. Hidden when there are none.
 */
export function FailedTranscriptionsGroup(): ReactElement | null {
  const { memos, retryingMemo, retry } = useFailedAudioMemos()

  if (memos.length === 0) {
    return null
  }

  return (
    <SettingsGroup
      header="Failed transcriptions"
      footer="Audio memos that could not be transcribed. The recordings are kept."
    >
      {memos.map((memo) => (
        <SettingsButtonRow
          key={memo.base}
          label={memo.title}
          description={memo.message ?? 'Retrying automatically'}
          buttonLabel="Retry"
          pending={retryingMemo?.base === memo.base}
          disabled={retryingMemo !== null}
          onPress={() => retry(memo)}
        />
      ))}
    </SettingsGroup>
  )
}
