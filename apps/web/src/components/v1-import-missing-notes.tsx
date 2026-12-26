import { useMemo, type ReactElement } from 'react'
import { isModEvent } from '@meowdown/core'
import { routeForPath, type LinkNavigationHost } from '@reflect/app'
import type { NoteMissingAssets } from '@reflect/core'
import { useLinkNavigationHost } from '@/hooks/use-link-navigation-host.ts'
import { useNoteLabel } from '@/hooks/use-note-label.ts'
import { useNoteTitles } from '@/hooks/use-note-titles.ts'
import { useAppServices } from '@/services/services-provider.tsx'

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
  const { linkNavigation } = useAppServices()
  const linkHost = useLinkNavigationHost()
  // A new window that cannot open falls back to this one, so the navigation
  // itself reports the open, not the click.
  const host = useMemo<LinkNavigationHost>(
    () => ({
      ...linkHost,
      navigate: (route) => {
        linkHost.navigate(route)
        onOpened()
      },
    }),
    [linkHost, onOpened],
  )
  const noteLabel = useNoteLabel()
  const paths = useMemo(() => notes.map((note) => note.path), [notes])
  const titles = useNoteTitles(paths)

  return (
    <ul
      aria-label="Notes with missing attachments"
      className="max-h-54 divide-y divide-border overflow-y-auto overscroll-contain rounded-lg border border-border"
    >
      {notes.map(({ path, assets }) => (
        <li key={path}>
          <button
            type="button"
            className="flex h-9 w-full items-center gap-3 px-3 text-left outline-none hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
            onClick={(event) => {
              linkNavigation.openNoteLink(
                { target: routeForPath(path), openInNewWindow: isModEvent(event) },
                host,
              )
            }}
          >
            <span className="min-w-0 flex-1 truncate">
              {noteLabel({ path, title: titles.get(path) ?? fileTitle(path) })}
            </span>
            <span className="shrink-0 text-xs text-text-secondary">
              {assets.length === 1
                ? '1 attachment'
                : `${assets.length.toLocaleString()} attachments`}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
