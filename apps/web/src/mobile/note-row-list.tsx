import { WritableStore } from '@reflect/core'
import { useCallback, useRef, useState, type ReactElement } from 'react'
import { Virtualizer } from 'virtua'
import { leaveListItems } from '@/lib/leave-list-items.ts'
import { useFrozen } from '@/lib/use-frozen.ts'
import { useScrollRestoration } from '@/lib/use-scroll-restoration.ts'
import { useStore } from '@/lib/use-store.ts'
import { useToastController } from '@/lib/use-toasts.ts'
import { askMenuConfirm, toastActionError } from '@/mobile/chrome/chrome-action.ts'
import { NOTE_DELETE_CONFIRM } from '@/mobile/note-actions-menu.tsx'
import {
  NOTE_ROW_HEIGHT,
  SwipeableNoteRow,
  type NoteRowModel,
} from '@/mobile/swipeable-note-row.tsx'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

interface NoteRowListProps {
  rows: NoteRowModel[]
  onOpen: (path: string) => void
}

/**
 * The All tab's virtualized note list: fixed-height rows (title, first
 * content line, relative timestamp, a pin marker on pinned notes) shared by
 * the plain list, the filtered feed, and search results — V1's one row shape.
 * Its scroll position is kept per history entry and restored on an All tab
 * return.
 */
export function NoteRowList({ rows, onOpen }: NoteRowListProps): ReactElement {
  const { noteActions } = useCoreServices()
  const { dialog } = useAppServices()
  const toasts = useToastController()
  const [revealedRow] = useState(() => new WritableStore<string | null>(null))
  // A deleted row is animating out. A store, so the unfreeze renders before
  // the next paint, in the frame that clears the animation.
  const [leaving] = useState(() => new WritableStore(false))
  // The list keeps the rows it showed until the deleted row has animated out.
  const shownRows = useFrozen(useStore(leaving), rows)
  const scrollRef = useRef<HTMLDivElement>(null)
  const { onScroll } = useScrollRestoration(scrollRef, true)

  const togglePin = useCallback(
    (row: NoteRowModel): void => {
      void noteActions.togglePinned(row.path)
    },
    [noteActions],
  )
  // Animates the row out, then moves the note to the trash.
  const deleteNote = async (path: string): Promise<void> => {
    const scroller = scrollRef.current
    const item = scroller
      ?.querySelector(`[data-note-path="${CSS.escape(path)}"]`)
      ?.closest<HTMLElement>('li')
    if (!scroller || !item) {
      await noteActions.trashOne(path)
      return
    }
    leaving.set(true)
    await leaveListItems({
      scroller,
      items: [item],
      height: NOTE_ROW_HEIGHT,
      // The row leaves the shown rows, or stays when the delete failed.
      remove: () => noteActions.trashOne(path).finally(() => leaving.set(false)),
    })
  }

  const confirmDelete = async (path: string): Promise<void> => {
    if (!(await askMenuConfirm(dialog, NOTE_DELETE_CONFIRM))) {
      return
    }
    try {
      await deleteNote(path)
    } catch (error) {
      toastActionError(toasts, error)
    }
  }

  return (
    <div
      // `isolate` makes a stacking context, so WebKit composites the row surfaces
      // inside this scroller, below the iOS scroll indicator.
      className="isolate min-h-0 flex-1 overflow-y-auto px-safe"
      ref={scrollRef}
      onScroll={(event) => {
        revealedRow.set(null)
        onScroll(event)
      }}
    >
      <Virtualizer as="ul" item="li" data={shownRows} itemSize={NOTE_ROW_HEIGHT} bufferSize={640}>
        {(row) => (
          <SwipeableNoteRow
            key={row.path}
            row={row}
            revealedRow={revealedRow}
            onOpen={onOpen}
            onTogglePin={togglePin}
            onDelete={(note) => void confirmDelete(note.path)}
          />
        )}
      </Virtualizer>
      {/* Space under the list, clear of the chrome. It is not padding on the
            container: virtua sizes its viewport by the content box. */}
      <div aria-hidden className="pb-chrome-safe-offset-8" />
    </div>
  )
}
