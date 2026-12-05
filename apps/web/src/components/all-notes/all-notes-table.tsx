import type { NoteListEntry } from '@reflect/types'
import { useCallback, useEffect, useRef, type MouseEvent, type ReactElement } from 'react'
import { Virtualizer, type VirtualizerHandle } from 'virtua'
import type { ListSelection } from '@/lib/selection/use-list-selection.ts'
import { cn } from '@/lib/utils.ts'
import type { ModClickEvent } from '@/hooks/use-note-link-navigation.ts'
import { ALL_NOTES_GRID, ALL_NOTES_ROW_HEIGHT_PX, AllNotesRow } from './all-notes-row.tsx'

/**
 * The sticky header row, border included.
 */
const HEADER_HEIGHT_PX = 38

interface AllNotesTableProps {
  /**
   * `undefined` while the index query settles (renders nothing, not "empty").
   */
  notes: readonly NoteListEntry[] | undefined
  /**
   * The active tag filter; words the empty state.
   */
  tag: string | null
  /**
   * The shared row selection (click/keyboard); rows read their selected state from it.
   */
  selection: ListSelection
  onOpen: (path: string, event?: ModClickEvent) => void
  /**
   * Hand the screen a way to scroll a row index into view, a virtualized
   * off-screen row isn't in the DOM, so the keyboard nav can't `scrollIntoView`
   * it; only the virtualizer's own `scrollToIndex` reaches an unmounted row.
   */
  registerScrollToIndex: (scrollToIndex: (index: number) => void) => void
}

/**
 * The All Notes table: a sticky header row over virtualized note rows. The
 * list is uncapped: virtualization keeps a many-thousand-note graph as cheap as
 * a ten-note one, so there is no silent "first N" truncation.
 *
 * Returns a fragment so the list virtualizes against the screen's scroll
 * container (its parent) directly. The header is a leading sibling, so its
 * height is the list's `startMargin`.
 */
export function AllNotesTable({
  notes,
  tag,
  selection,
  onOpen,
  registerScrollToIndex,
}: AllNotesTableProps): ReactElement | null {
  const rows = notes ?? []
  const { clickSelect, isSelected } = selection
  const virtualizerRef = useRef<VirtualizerHandle>(null)
  const handleToggle = useCallback(
    (path: string, event: Pick<MouseEvent, 'shiftKey'>) => {
      clickSelect(
        path,
        event.shiftKey
          ? { metaKey: false, ctrlKey: false, shiftKey: true }
          : { metaKey: true, ctrlKey: true, shiftKey: false },
      )
    },
    [clickSelect],
  )

  useEffect(() => {
    registerScrollToIndex((index) => {
      const virtualizer = virtualizerRef.current
      if (virtualizer === null || index < 0) {
        return
      }
      // Item offsets exclude the header, and the sticky header covers the top
      // of the viewport.
      const top = virtualizer.getItemOffset(index)
      const bottom = HEADER_HEIGHT_PX + top + virtualizer.getItemSize(index)
      if (top < virtualizer.scrollOffset) {
        virtualizer.scrollToIndex(index, { align: 'start', offset: -HEADER_HEIGHT_PX })
      } else if (bottom > virtualizer.scrollOffset + virtualizer.viewportSize) {
        virtualizer.scrollToIndex(index, { align: 'end' })
      }
    })
  }, [registerScrollToIndex])

  if (notes === undefined) {
    return null
  }
  return (
    <>
      <div
        className={cn(
          ALL_NOTES_GRID,
          'sticky top-0 z-10 border-b border-border bg-surface-canvas text-[13px] font-medium leading-none text-text-secondary shadow-sm',
        )}
        style={{ height: HEADER_HEIGHT_PX }}
      >
        <span>Subject</span>
        <span>Snippet</span>
        <span className="text-right">Tags</span>
        <span className="text-right">Updated</span>
      </div>
      {notes.length === 0 ? (
        <p className="py-8 pl-12 pr-7 text-sm text-text-muted">
          {tag === null ? 'No notes yet.' : `No notes tagged #${tag}.`}
        </p>
      ) : (
        <Virtualizer
          ref={virtualizerRef}
          as="ul"
          item="li"
          data={rows}
          itemSize={ALL_NOTES_ROW_HEIGHT_PX}
          bufferSize={10 * ALL_NOTES_ROW_HEIGHT_PX}
          startMargin={HEADER_HEIGHT_PX}
        >
          {(note) => (
            <AllNotesRow
              key={note.path}
              note={note}
              selected={isSelected(note.path)}
              onSelect={clickSelect}
              onToggle={handleToggle}
              onOpen={onOpen}
            />
          )}
        </Virtualizer>
      )}
    </>
  )
}
