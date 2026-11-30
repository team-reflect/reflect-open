import { Fragment, type ReactElement } from 'react'
import { useFailedAudioMemos } from '@/hooks/use-failed-audio-memos.ts'
import { SettingsActionRow, SettingsGroup, SettingsValueRow } from './settings-list.tsx'

/**
 * The audio memos that failed to transcribe, each with a retry. Hidden when there are none.
 */
export function FailedTranscriptionsGroup(): ReactElement | null {
  const { memos, retryingBase, retry } = useFailedAudioMemos()

  if (memos.length === 0) {
    return null
  }

  return (
    <SettingsGroup
      header="Failed transcriptions"
      footer="Audio memos that could not be transcribed. The recordings are kept."
    >
      {memos.map((memo) => (
        <Fragment key={memo.base}>
          <SettingsValueRow
            label={memo.title}
            value={memo.message === null ? 'Retrying automatically' : 'Failed'}
          />
          <SettingsActionRow
            label="Retry"
            pending={retryingBase === memo.base}
            disabled={retryingBase !== null}
            onPress={() => retry(memo.base)}
          />
        </Fragment>
      ))}
    </SettingsGroup>
  )
}
