import type { ReactElement } from 'react'
import { useNoteWindowCommands } from '@/commands/use-note-window-commands.ts'
import { NoteFindBar } from '@/components/note-find-bar.tsx'
import { RouteContent } from '@/components/route-content.tsx'
import { SingleNoteView } from '@/components/single-note-view.tsx'
import { WindowDragRegion } from '@/components/window-drag-region.tsx'
import { useNoteRowState } from '@/hooks/use-note-row.ts'
import { useFlushOnBlur } from '@/hooks/use-flush-on-blur.ts'
import { useNoteWindowTitle } from '@/hooks/use-note-window-title.ts'
import { useSuppressDefaultContextMenu } from '@/hooks/use-suppress-default-context-menu.ts'
import { useFrozen } from '@/lib/use-frozen.ts'
import { useToday } from '@/lib/use-today.ts'
import { dailyPath, displayNoteTitle, formatDayLabel } from '@reflect/core'
import { useSetting } from '@/providers/settings-provider.tsx'
import { useRouterState } from '@/routing/router.tsx'

/**
 * A secondary note window's whole surface: the routed view, full-bleed, no
 * workspace sidebar, context panel, palette, or dialogs. A note window is an
 * editing surface; every other affordance lives in the main window.
 *
 * Daily targets render as a **single note pane**, not the daily stream: this
 * window shows the one requested note, so a daily source is treated like any
 * other note (`lazy` covers a not-yet-created day, same as the stream's
 * placeholder behavior).
 */
export function NoteWindowContent(): ReactElement {
  useNoteWindowCommands()
  useSuppressDefaultContextMenu()
  useFlushOnBlur()
  const { route } = useRouterState()
  const dateFormat = useSetting('dateFormat')
  const today = useToday()
  const dailyDate = route.kind === 'daily' ? route.date : route.kind === 'today' ? today : null

  // The OS window title follows the shown note, the day label for dailies,
  // the indexed title otherwise (it tracks renames because the row rides the
  // same query cache the pane invalidates on index writes).
  const { row: noteRow, settled } = useNoteRowState(route.kind === 'note' ? route.path : '')
  const title =
    dailyDate !== null
      ? formatDayLabel(dailyDate, dateFormat)
      : route.kind === 'note'
        ? noteRow
          ? displayNoteTitle(noteRow.title)
          : null
        : null
  // The last known title while the next note's row loads.
  const shownTitle = useFrozen(route.kind === 'note' && !settled && noteRow === null, title)
  useNoteWindowTitle(shownTitle)

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-surface-canvas text-text">
      <WindowDragRegion />
      {dailyDate !== null ? (
        <SingleNoteView
          path={dailyPath(dailyDate)}
          dailyDate={dailyDate}
          heading={
            // The stream's day label, standing in for the title a daily
            // note doesn't carry.
            <h2 className="reflect-daily-subject reflect-content-gutter mb-3">
              {formatDayLabel(dailyDate, dateFormat)}
            </h2>
          }
        />
      ) : (
        <RouteContent />
      )}
      <NoteFindBar />
    </div>
  )
}
