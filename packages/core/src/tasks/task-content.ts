export type TaskDraftResolution =
  | { type: 'commit'; content: string }
  | { type: 'cancel' }
  | { type: 'delete' }

/**
 * The outcome of finishing an inline task edit (Plan 18). Leading and
 * trailing whitespace does not count, so tabbing away never rewrites the
 * file. Clearing the content deletes the task (Reflect Classic's behavior).
 * Any other change commits the trimmed content.
 */
export function resolveTaskEdit(initial: string, current: string): TaskDraftResolution {
  const content = current.trim()
  if (content === initial.trim()) {
    return { type: 'cancel' }
  }
  if (content === '') {
    return { type: 'delete' }
  }
  return { type: 'commit', content }
}
