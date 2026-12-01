import type { ReactElement } from 'react'
import { ArrowRight, Circle, CircleCheck, Trash2 } from 'lucide-react'
import { getIsComposing } from '@meowdown/core'
import { TaskText } from '@/components/tasks/task-text.tsx'
import { type OpenTask, formatShortDate, type WritableStore } from '@reflect/core'
import { cn } from '@/lib/utils.ts'
import { hapticImpactLight } from '@/mobile/haptics.ts'
import { useMobileServices } from '@/mobile/mobile-services.ts'
import { SwipeActionButton } from '@/mobile/swipe-action-button.tsx'
import { useRevealedRow } from '@/mobile/revealed-row.ts'
import { SwipeRow } from '@/mobile/swipe-row.tsx'
import { useDateFormat } from '@/providers/settings-provider.tsx'

/**
 * Minimum height (px) of a row with its bottom border: a single-line row.
 */
export const MOBILE_TASK_ROW_HEIGHT = 49

interface MobileTaskRowProps {
  task: OpenTask
  /**
   * Show the source-note date — date buckets aggregate tasks from many notes.
   */
  showSource: boolean
  /**
   * Toggle the task's checkbox through the guarded write-back.
   */
  onToggle: (task: OpenTask) => void
  /**
   * Open the quick-edit sheet for this task (V1 mobile: tap edits in place).
   */
  onEdit: (task: OpenTask) => void
  /**
   * The list's one revealed row, keyed by `taskId`.
   */
  revealedRow: WritableStore<string | null>
  /**
   * Navigate to the task's source note (the revealed Note action).
   */
  onOpenNote: (notePath: string) => void
  /**
   * Delete the task outright; no confirmation, matching the sheet's Delete.
   * The row stays as it is until the list removes it.
   */
  onDelete: (task: OpenTask) => void
}

/**
 * One task row on the mobile Tasks tab (V1 mobile design over Plan 18 data): a
 * round checkbox that toggles the task through the same guarded write-back as
 * desktop — with a light haptic, V1's check feedback — and the task content
 * rendered as markdown. A completed (struck) row stays visible until archived.
 * Tapping the row body gives the same light confirmation and opens the
 * quick-edit sheet instead of desktop's multi-select; there is no inline editor
 * on touch. Swiping the row left reveals the note list's gesture on tasks: an
 * open-note action and a delete action on a native-scroll {@link SwipeRow}.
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
  const dateFormat = useDateFormat()
  const key = task.taskId
  const { revealed, reveal, close, beginInteraction } = useRevealedRow(revealedRow, key)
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
        revealed={revealed}
        onReveal={reveal}
        onClose={close}
        onBeginInteraction={beginInteraction}
        surfaceClassName="bg-surface-canvas"
        onFullSwipe={remove}
        onFullSwipeArmChange={() => hapticImpactLight(haptics)}
        fullSwipeClassName="bg-destructive"
        actions={
          <>
            <SwipeActionButton
              icon={<ArrowRight className="size-4" />}
              label="Note"
              ariaLabel={`Open note: ${label}`}
              className="bg-accent"
              onClick={() => {
                hapticImpactLight(haptics)
                close()
                onOpenNote(task.notePath)
              }}
            />
            <SwipeActionButton
              icon={<Trash2 className="size-4" />}
              label="Delete"
              ariaLabel={`Delete: ${label}`}
              className="bg-destructive"
              fullSwipe
              onClick={remove}
            />
          </>
        }
      >
        <div
          // One capture handler covers both interactive children: a tap on a
          // revealed row only closes it (iOS list behavior).
          onClickCapture={(event) => {
            if (revealed) {
              event.preventDefault()
              event.stopPropagation()
              close()
            }
          }}
          className="flex items-start"
        >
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
                // Like a tap, a key press on a revealed row only closes it.
                if (revealed) {
                  close()
                } else {
                  edit()
                }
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
              // The compact date, not desktop's long day label — a phone row can't
              // spare "Mon, June 1st, 2026" (V1 mobile's small gray source label).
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
