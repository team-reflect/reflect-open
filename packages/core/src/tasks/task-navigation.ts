import { dailyPath } from '../graph/paths.ts'
import type { OpenTask } from './open-task.ts'
import type { InsertTaskTarget } from './task-insert-target.ts'

/**
 * Tasks-view navigation helpers (Plan 18, Reflect Classic parity), shared by
 * the editing and not-editing paths so they never drift.
 */

/**
 * Today's daily note as an insert target: Reflect Classic's "add to Today" bucket.
 */
export function todaysDailyTarget(today: string): InsertTaskTarget {
  return {
    notePath: dailyPath(today),
    noteTitle: today,
    dailyDate: today,
    isPinned: false,
    pinnedOrder: null,
  }
}

/**
 * The key to select after deleting `task` (Reflect Classic's `selectPreviousTask`):
 * the row just above it, or the row just below when it was the first. `null`
 * when it was the only row.
 */
export function previousTaskKey(ordered: readonly OpenTask[], task: OpenTask): string | null {
  const index = ordered.findIndex((row) => row.taskId === task.taskId)
  if (index === -1) {
    return null
  }
  const previous = ordered[index === 0 ? 1 : index - 1]
  return previous?.taskId ?? null
}
