import { useState, type ReactElement } from 'react'
import { foldTag, isTagName } from '@reflect/core'
import { X } from 'lucide-react'
import { useAllNotesPinnedFirst } from '@/hooks/use-all-notes-pinned-first.ts'
import { useSetting, useSettingsService } from '@/providers/settings-provider.tsx'
import { SettingsField } from './field.tsx'
import { SettingsSection } from './section.tsx'
import { SettingsSwitchField } from './switch-field.tsx'

/**
 * Normalize a typed tag to its stored form: `#`-prefix stripped, trimmed,
 * folded (tag matching is case-insensitive everywhere, so storing the folded
 * form keeps the settings document canonical).
 */
function normalizeTagInput(value: string): string {
  return foldTag(value.trim().replace(/^#+/, '').trim())
}

/**
 * How the All Notes screen orders its rows, and which tags it shows as
 * one-click filter tabs. Tags beyond this list stay reachable through the
 * screen's Custom menu, so removing one here hides the tab, never the notes.
 */
export function AllNotesSection(): ReactElement {
  const settingsService = useSettingsService()
  const [draft, setDraft] = useState('')
  const [draftError, setDraftError] = useState<string | null>(null)
  const tags = useSetting('allNotesFilterTags')
  const pinnedFirst = useAllNotesPinnedFirst()

  const addTag = (): void => {
    const tag = normalizeTagInput(draft)
    if (tag === '') {
      return
    }
    // The indexer never produces a name outside the `#tag` grammar, so a pin
    // that fails it would be a forever-empty filter. Keep the draft so the user
    // can fix it.
    if (!isTagName(tag)) {
      setDraftError(
        `"${tag}" can't be a tag — tags start with a letter and use letters, numbers, /, _ or -.`,
      )
      return
    }
    setDraft('')
    settingsService.updateWith((current) => {
      if (current.allNotesFilterTags.some((existing) => foldTag(existing) === tag)) {
        return {}
      }
      return { allNotesFilterTags: [...current.allNotesFilterTags, tag] }
    })
  }

  const removeTag = (tag: string): void => {
    settingsService.updateWith((current) => ({
      allNotesFilterTags: current.allNotesFilterTags.filter((existing) => existing !== tag),
    }))
  }

  return (
    <SettingsSection id="all-notes">
      <SettingsSwitchField
        legend="List pinned notes first"
        checked={pinnedFirst}
        onCheckedChange={(checked) => {
          settingsService.update({ allNotesPinnedFirst: checked ? 'on' : 'off' })
        }}
      />
      <SettingsField
        legend="Filter tags"
        description="Tags shown as one-click filters at the top of the All Notes screen."
      >
        <ul className="mt-3 flex flex-wrap items-center gap-1.5">
          {tags.map((tag) => (
            <li
              key={tag}
              className="flex items-center gap-1 rounded-full bg-surface-hover py-0.5 pl-2.5 pr-1 text-[13px] text-text-secondary"
            >
              #{tag}
              <button
                type="button"
                aria-label={`Remove ${tag}`}
                onClick={() => removeTag(tag)}
                className="rounded-full p-0.5 text-text-muted transition-colors duration-100 hover:bg-border hover:text-text"
              >
                <X aria-hidden strokeWidth={2} className="size-3" />
              </button>
            </li>
          ))}
          {tags.length === 0 ? (
            <li className="text-[13px] text-text-muted">No filter tags.</li>
          ) : null}
        </ul>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            addTag()
          }}
          className="mt-3 flex gap-2"
        >
          <input
            type="text"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value)
              setDraftError(null)
            }}
            aria-label="Add filter tag"
            aria-invalid={draftError !== null}
            placeholder="Add a tag (e.g. book)"
            className="w-full max-w-60 rounded-[7px] border border-border-strong bg-input-bg px-2.5 py-1.5 text-sm text-text shadow-input placeholder:text-text-muted"
          />
          <button
            type="submit"
            className="rounded-[7px] border border-border-strong bg-surface px-3 py-1.5 text-sm font-medium text-text-secondary shadow-input transition-colors duration-100 hover:bg-surface-hover hover:text-text"
          >
            Add
          </button>
        </form>
        {draftError !== null ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {draftError}
          </p>
        ) : null}
      </SettingsField>
    </SettingsSection>
  )
}
