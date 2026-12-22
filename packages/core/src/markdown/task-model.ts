import type { MarkdownAstPath } from '@meowdown/markdown'

/**
 * A round task as it stands in a note body.
 */
export interface TaskSnapshot {
  astPath: MarkdownAstPath
  markdown: string
  checked: boolean
  /**
   * The headings above the task, then its ancestor list items' first
   * paragraphs, outermost first.
   */
  breadcrumbs: readonly string[]
}

/**
 * The address of a checkbox item for a write: its place and content in the
 * note text whose hash is `revision`. It names a round task unless `square`
 * is set.
 */
export interface TaskLocator extends Pick<TaskSnapshot, 'astPath' | 'markdown' | 'checked'> {
  revision: string
  /**
   * The item is a square (`-`, `*`) checkbox, not a round task.
   */
  square?: true | undefined
}

/**
 * A round task as the projection stores it: its snapshot plus its explicit due
 * date.
 */
export interface ParsedTask extends TaskSnapshot {
  /**
   * `YYYY-MM-DD`, or null when the task has no due date.
   */
  dueDate: string | null
}

export function hasSameTaskContent(
  left: Pick<TaskSnapshot, 'markdown' | 'checked'>,
  right: Pick<TaskSnapshot, 'markdown' | 'checked'>,
): boolean {
  return left.checked === right.checked && left.markdown === right.markdown
}

/**
 * The address fields of `task`, without the other fields it carries.
 */
export function toTaskLocator(task: TaskLocator): TaskLocator {
  const { revision, astPath, markdown, checked, square } = task
  // FIXME (reviewed by Claude Opus 5.6 2026-12-22 21:48): Return `{ revision, astPath, markdown, checked, square }`. The type already allows `undefined`, so the two-branch return adds nothing.
  return square === true
    ? { revision, astPath, markdown, checked, square }
    : { revision, astPath, markdown, checked }
}
