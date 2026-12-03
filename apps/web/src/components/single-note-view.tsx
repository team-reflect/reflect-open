import { useState, type ReactElement, type ReactNode } from 'react'
import type { ScrollPosition } from '@reflect/app'
import { NotePane } from '@/components/note-pane.tsx'
import { useScreenEntry, useScreenScroll } from '@/routing/router.tsx'
import { ScrollRestored } from '@/routing/scroll-restore.tsx'

function hasSavedScrollOffset(saved: ScrollPosition | null): boolean {
  return typeof saved === 'number' && saved > 0
}

interface SingleNoteViewProps {
  /** Graph-relative path of the note filling this view. */
  path: string
  /**
   * The day this pane shows, when the note is a daily — forwarded to
   * {@link NotePane} so daily behavior (day-keyed handles) holds outside the
   * stream.
   */
  dailyDate?: string
  /**
   * Chrome rendered above the pane inside the scrolling column — the note
   * window's day label, standing in for the title a daily doesn't carry.
   */
  heading?: ReactNode
}

/**
 * One note filling the viewport: the note route's layout, shared with the
 * secondary note window (which renders dailies this way too). The vertical
 * padding lives on the inner column — not the scroll container — so
 * `min-h-full` fills the viewport exactly, and the flex chain stretches the
 * editor over any leftover space. The reading gutter is the editor's own
 * padding, so clicking anywhere in the note body (blank side margins
 * included) focuses it.
 */
export function SingleNoteView({ path, dailyDate, heading }: SingleNoteViewProps): ReactElement {
  const { entryId, arrivalSeq } = useScreenEntry()
  const { savedScroll } = useScreenScroll()
  // Read `savedScroll()` inside state initializers/updaters so the React
  // Compiler cannot freeze an earlier return value across history transitions.
  const [arrivalFocus, setArrivalFocus] = useState(() => ({
    entryId,
    arrivalSeq,
    autoFocus: !hasSavedScrollOffset(savedScroll()),
  }))
  if (arrivalFocus.entryId !== entryId || arrivalFocus.arrivalSeq !== arrivalSeq) {
    setArrivalFocus(() => ({
      entryId,
      arrivalSeq,
      autoFocus: !hasSavedScrollOffset(savedScroll()),
    }))
  }

  return (
    <ScrollRestored className="h-full overflow-auto px-0">
      <div
        className="mx-auto flex min-h-full w-full max-w-full flex-col py-8"
        data-print-path={path}
      >
        {heading}
        <NotePane
          path={path}
          dailyDate={dailyDate}
          autoFocus={arrivalFocus.autoFocus}
          autoFocusSelection={dailyDate === undefined ? 'titleEnd' : 'start'}
          className="flex grow flex-col"
          gutterClassName="reflect-content-gutter"
          editorClassName="grow"
        />
      </div>
    </ScrollRestored>
  )
}
