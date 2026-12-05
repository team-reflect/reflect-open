import { memo, type ReactElement, type ReactNode } from 'react'
import { Pin, PinOff, Trash2 } from 'lucide-react'
import { type HighlightSegment, formatRecencyLabel, type WritableStore } from '@reflect/core'
import { SwipeRow, type SwipeAction } from '@/mobile/swipe-row.tsx'
import { useDateFormat, useTimeFormat } from '@/providers/settings-provider.tsx'

/** Reflect Classic's fixed row height (px) — placeholder resolution never causes jumps. */
export const NOTE_ROW_HEIGHT = 64

const PIN_ICON = <Pin className="size-4" />
const UNPIN_ICON = <PinOff className="size-4" />
const DELETE_ICON = <Trash2 className="size-4" />

/** One rendered row with query-aware title and snippet segments. */
export interface NoteRowModel {
  path: string
  /** Title split into plain and highlighted free-text search matches. */
  titleSegments: HighlightSegment[]
  /** File modification time (epoch ms) — the relative timestamp. */
  mtime: number
  isPinned: boolean
  /** Daily notes are part of the chronological spine and cannot be deleted. */
  canDelete: boolean
  /** First content line; search hits carry highlighted match segments. */
  snippet: HighlightSegment[]
}

interface SwipeableNoteRowProps {
  row: NoteRowModel
  /**
   * The list's one revealed row, keyed by note path.
   */
  revealedRow: WritableStore<string | null>
  onOpen: (path: string) => void
  onTogglePin: (row: NoteRowModel) => void
  onDelete: (row: NoteRowModel) => void
}

function renderHighlightedSegments(segments: HighlightSegment[]): ReactNode {
  return segments.map((segment, index) => {
    return segment.highlighted ? (
      <mark key={index} className="rounded-sm bg-primary/15 text-text">
        {segment.text}
      </mark>
    ) : (
      <span key={index}>{segment.text}</span>
    )
  })
}

/**
 * One note row over its iOS-style reveal actions, on a native-scroll
 * {@link SwipeRow}. This component owns the note-specific content and
 * accessible action controls.
 */
export const SwipeableNoteRow = memo(function SwipeableNoteRow({
  row,
  revealedRow,
  onOpen,
  onTogglePin,
  onDelete,
}: SwipeableNoteRowProps): ReactElement {
  const dateFormat = useDateFormat()
  const timeFormat = useTimeFormat()
  const title = row.titleSegments.map((segment) => segment.text).join('')
  const pinLabel = row.isPinned ? 'Unpin' : 'Pin'
  const actions: SwipeAction[] = [
    {
      icon: row.isPinned ? UNPIN_ICON : PIN_ICON,
      label: pinLabel,
      destructive: false,
      ariaLabel: `${pinLabel} ${title}`,
      onSelect: () => onTogglePin(row),
    },
  ]
  if (row.canDelete) {
    actions.push({
      icon: DELETE_ICON,
      label: 'Delete',
      ariaLabel: `Delete ${title}`,
      destructive: true,
      onSelect: () => onDelete(row),
    })
  }

  return (
    <div
      data-note-path={row.path}
      className="border-b border-border"
      style={{ height: NOTE_ROW_HEIGHT }}
    >
      <SwipeRow
        openRowKeyStore={revealedRow}
        rowKey={row.path}
        fullSwipe={row.canDelete}
        actions={actions}
      >
        <button
          type="button"
          onClick={() => onOpen(row.path)}
          className="flex h-full w-full flex-col justify-center gap-0.5 overflow-hidden px-4 text-left"
        >
          <span className="flex w-full items-baseline gap-2">
            {row.isPinned ? (
              <>
                <Pin aria-hidden className="size-3 shrink-0 self-center text-text-muted" />
                <span className="sr-only">Pinned</span>
              </>
            ) : null}
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
              {renderHighlightedSegments(row.titleSegments)}
            </span>
            <span className="shrink-0 text-xs text-text-muted">
              {formatRecencyLabel(row.mtime, { dateFormat, timeFormat })}
            </span>
          </span>
          {row.snippet.length > 0 ? (
            <span className="w-full truncate text-xs text-text-muted">
              {renderHighlightedSegments(row.snippet)}
            </span>
          ) : null}
        </button>
      </SwipeRow>
    </div>
  )
})
