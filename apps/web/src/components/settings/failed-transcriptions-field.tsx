import type { ReactElement } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { useFailedAudioMemos } from '@/hooks/use-failed-audio-memos.ts'
import { SettingsField } from './field.tsx'

/**
 * The audio memos that failed to transcribe, each with a retry. Renders nothing
 * when there are none.
 */
export function FailedTranscriptionsField(): ReactElement | null {
  const { memos, retryingMemo, retry } = useFailedAudioMemos()

  if (memos.length === 0) {
    return null
  }

  return (
    <SettingsField
      legend="Failed transcriptions"
      description="Audio memos that could not be transcribed. The recordings are kept."
    >
      <ul className="mt-3 flex flex-col gap-2">
        {memos.map((memo) => (
          <li key={memo.base} className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm text-text">{memo.title}</div>
              <p
                className="mt-0.5 truncate text-xs text-text-muted"
                title={memo.message ?? undefined}
              >
                {memo.message ?? 'Retrying automatically'}
              </p>
            </div>
            <Button
              size="xs"
              variant="secondary"
              aria-label={`Retry ${memo.title}`}
              disabled={retryingMemo !== null}
              onClick={() => retry(memo)}
            >
              {retryingMemo?.base === memo.base ? 'Retrying…' : 'Retry'}
            </Button>
          </li>
        ))}
      </ul>
    </SettingsField>
  )
}
