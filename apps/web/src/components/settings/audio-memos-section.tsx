import type { ReactElement } from 'react'
import { TRANSCRIPTION_PROMPT_MAX_LENGTH, normalizeTranscriptionPrompt } from '@reflect/core'
import {
  useSettingsService,
  useTranscriptionFormat,
  useTranscriptionPrompt,
} from '@/providers/settings-provider.tsx'
import { FailedTranscriptionsField } from './failed-transcriptions-field.tsx'
import { SettingsSection } from './section.tsx'
import { SettingsSwitchField } from './switch-field.tsx'
import { SettingsTextareaField } from './textarea-field.tsx'

/**
 * Preferences for recording enrichment after the raw audio is safely stored.
 */
export function AudioMemosSection(): ReactElement {
  const transcriptionFormat = useTranscriptionFormat()
  const transcriptionPrompt = useTranscriptionPrompt()
  const settingsService = useSettingsService()

  return (
    <SettingsSection id="audio-memos">
      <SettingsSwitchField
        legend="Transcription auto-format"
        description="Use AI to add punctuation, paragraphs, and light Markdown while preserving the original meaning."
        checked={transcriptionFormat}
        onCheckedChange={(transcriptionFormat) => settingsService.update({ transcriptionFormat })}
      />
      <SettingsTextareaField
        legend="Transcription helper text"
        description="Context sent to your transcription provider with every audio memo, such as names it tends to misspell."
        ariaLabel="Transcription helper text"
        value={transcriptionPrompt}
        placeholder="This transcription mentions the following names:"
        maxLength={TRANSCRIPTION_PROMPT_MAX_LENGTH}
        rows={2}
        normalize={normalizeTranscriptionPrompt}
        onSave={(transcriptionPrompt) => settingsService.update({ transcriptionPrompt })}
      />
      <FailedTranscriptionsField />
    </SettingsSection>
  )
}
