import type { ReactElement } from 'react'
import { ArrowRight, Circle, CircleCheck, Trash2 } from 'lucide-react'
import { getIsComposing } from '@meowdown/core'
import { TaskText } from '@/components/tasks/task-text.tsx'
import { type OpenTask, formatShortDate, type WritableStore } from '@reflect/core'
import { cn } from '@/lib/utils.ts'
import { hapticImpactLight } from '@/mobile/haptics.ts'
import { useMobileServices } from '@/mobile/mobile-services.ts'
import { SwipeRow } from '@/mobile/swipe-row.tsx'
import { useSetting } from '@/providers/settings-provider.tsx'

/**
 * Minimum height (px) of a row with its bottom border: a single-line row.
 */
export const MOBILE_TASK_ROW_HEIGHT = 49

const NOTE_ICON = <ArrowRight className="size-4" />
const DELETE_ICON = <Trash2 className="size-4" />

interface MobileTaskRowProps {
  task: OpenTask
  /**
   * Date buckets aggregate tasks from many notes, so their rows show the
   * source-note date.
   */
  showSource: boolean
  onToggle: (task: OpenTask) => void
  /**
   * Opens the quick-edit sheet (Reflect Classic mobile: tap edits in place).
   */
  onEdit: (task: OpenTask) => void
  /**
   * The list's one revealed row, keyed by `taskId`.
   */
  revealedRow: WritableStore<string | null>
  onOpenNote: (notePath: string) => void
  /**
   * Runs without confirmation, matching the sheet's Delete.
   */
  onDelete: (task: OpenTask) => void
}

/**
 * One task row on the mobile Tasks tab. A completed (struck) row stays visible
 * until archived. Tapping the row body opens the quick-edit sheet instead of
 * desktop's multi-select; there is no inline editor on touch.
 */
export function MobileTaskRow({
  task,
  showSource,
  onToggle,
  onEdit,
  revealedRow,
  onOpenNote,
  onDelete,
}: MobileTaskRowProps): ReactElement {
  const { haptics } = useMobileServices()
  const dateFormat = useSetting('dateFormat')
  const key = task.taskId
  const label = task.text || 'Empty task'
  const edit = (): void => onEdit(task)
  const remove = (): void => {
    hapticImpactLight(haptics)
    onDelete(task)
  }

  return (
    <div
      data-task-key={key}
      className="border-b border-border"
      style={{ minHeight: MOBILE_TASK_ROW_HEIGHT }}
    >
      <SwipeRow
        openRowKeyStore={revealedRow}
        rowKey={key}
        fullSwipe
        actions={[
          {
            icon: NOTE_ICON,
            label: 'Note',
            destructive: false,
            ariaLabel: `Open note: ${label}`,
            onSelect: () => {
              hapticImpactLight(haptics)
              onOpenNote(task.notePath)
            },
          },
          {
            icon: DELETE_ICON,
            label: 'Delete',
            ariaLabel: `Delete: ${label}`,
            destructive: true,
            onSelect: remove,
          },
        ]}
      >
        <div className="flex items-start">
          <button
            type="button"
            aria-label={task.checked ? `Reopen: ${label}` : `Complete: ${label}`}
            onClick={() => {
              hapticImpactLight(haptics)
              onToggle(task)
            }}
            // A generous touch target around the small glyph; self-stretch keeps
            // the circle vertically centered in the row as task text wraps.
            className="flex shrink-0 self-stretch items-center pl-4 pr-3 text-text-muted"
          >
            {task.checked ? (
              <CircleCheck aria-hidden className="size-5 text-accent" strokeWidth={2} />
            ) : (
              <Circle aria-hidden className="size-5" strokeWidth={2} />
            )}
          </button>
          {/* A div with the button role, not a real <button>: the markdown inside
            can contain links, and interactive content can't nest in a button
            (desktop's row body makes the same trade). TaskText itself is
            pointer-events-none, so taps land here. */}
          <div
            role="button"
            tabIndex={0}
            aria-label={`Edit: ${label}`}
            onClick={edit}
            onKeyDown={(event) => {
              if (getIsComposing()) {
                return
              }
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                edit()
              }
            }}
            className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 py-3 pr-4 text-left focus-visible:outline-none"
          >
            <span
              className={cn(
                'min-w-0 flex-1 wrap-break-word text-sm leading-6 text-text',
                task.checked && 'text-text-muted line-through',
              )}
            >
              <TaskText task={task} />
            </span>
            {showSource && task.dailyDate !== null ? (
              // The compact date, not desktop's long day label, to fit a phone row.
              <span className="mt-0.5 shrink-0 whitespace-nowrap text-xs text-text-muted">
                {formatShortDate(task.dailyDate, dateFormat)}
              </span>
            ) : null}
          </div>
        </div>
      </SwipeRow>
    </div>
  )
}
