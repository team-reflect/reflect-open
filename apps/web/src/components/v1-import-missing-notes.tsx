import { useMemo, type ReactElement } from 'react'
import { isModEvent } from '@meowdown/core'
import { routeForPath } from '@reflect/app'
import type { NoteMissingAssets } from '@reflect/core'
import { useNoteLabel } from '@/hooks/use-note-label.ts'
import { useNoteLinkNavigation } from '@/hooks/use-note-link-navigation.ts'
import { useNoteTitles } from '@/hooks/use-note-titles.ts'

interface V1ImportMissingNotesProps {
  notes: readonly NoteMissingAssets[]
  /**
   * A note opened in this window, under the dialog.
   */
  onOpened: () => void
}

/**
 * The file name, for a note the index has not reached yet.
 */
function fileTitle(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
}

/**
 * The notes an import left with missing attachments. Clicking one opens it;
 * a ⌘/Ctrl click opens it in its own window and keeps the list up.
 */
export function V1ImportMissingNotes({ notes, onOpened }: V1ImportMissingNotesProps): ReactElement {
  const navigateNoteLink = useNoteLinkNavigation()
  const noteLabel = useNoteLabel()
  const paths = useMemo(() => notes.map((note) => note.path), [notes])
  const titles = useNoteTitles(paths)

  return (
    <ul
      aria-label="Notes with missing attachments"
      className="max-h-54 divide-y divide-border overflow-y-auto overscroll-contain rounded-lg border border-border"
    >
      {notes.map(({ path, count }) => (
        <li key={path}>
          <button
            type="button"
            className="flex h-9 w-full items-center gap-3 px-3 text-left outline-none hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
            onClick={(event) => {
              const openInNewWindow = isModEvent(event)
              navigateNoteLink({ target: routeForPath(path), openInNewWindow })
              if (!openInNewWindow) {
                onOpened()
              }
            }}
          >
            <span className="min-w-0 flex-1 truncate">
              {noteLabel({ path, title: titles.get(path) ?? fileTitle(path) })}
            </span>
            <span className="shrink-0 text-xs text-text-secondary">
              {count === 1 ? '1 attachment' : `${count.toLocaleString()} attachments`}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
