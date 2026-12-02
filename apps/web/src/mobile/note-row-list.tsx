import { WritableStore } from '@reflect/core'
import { useCallback, useRef, useState, type ReactElement } from 'react'
import { Virtualizer } from 'virtua'
import { leaveListItems } from '@/lib/leave-list-items.ts'
import { useFrozen } from '@/lib/use-frozen.ts'
import { useScrollRestoration } from '@/lib/use-scroll-restoration.ts'
import { useStore } from '@/lib/use-store.ts'
import { ConfirmDrawer } from '@/mobile/confirm-drawer.tsx'
import { NOTE_DELETE_CONFIRM } from '@/mobile/note-actions-menu.tsx'
import {
  NOTE_ROW_HEIGHT,
  SwipeableNoteRow,
  type NoteRowModel,
} from '@/mobile/swipeable-note-row.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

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
  const [revealedRow] = useState(() => new WritableStore<string | null>(null))
  const [deletePath, setDeletePath] = useState<string | null>(null)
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
  const requestDelete = useCallback((row: NoteRowModel): void => {
    setDeletePath(row.path)
  }, [])

  // The modal confirm drawer stays open until this resolves, so the list
  // does not scroll during the animation.
  const confirmDelete = async (path: string): Promise<void> => {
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
      remove: async () => {
        try {
          await noteActions.trashOne(path)
        } finally {
          // The row leaves the shown rows, or stays when the delete failed.
          leaving.set(false)
        }
      },
    })
  }

  return (
    <>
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
              onDelete={requestDelete}
            />
          )}
        </Virtualizer>
        {/* Space under the list, clear of the chrome. It is not padding on the
            container: virtua sizes its viewport by the content box. */}
        <div aria-hidden className="pb-chrome-safe-offset-8" />
      </div>
      {deletePath !== null ? (
        <ConfirmDrawer
          key={deletePath}
          confirm={NOTE_DELETE_CONFIRM}
          open
          onOpenChange={(open) => {
            if (!open) {
              setDeletePath(null)
            }
          }}
          onConfirm={() => confirmDelete(deletePath)}
        />
      ) : null}
    </>
  )
}
