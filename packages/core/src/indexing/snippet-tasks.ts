import { parseMarkdownAst, type SyntaxNode } from '@meowdown/markdown'
import { parseBody } from '../markdown/grammar.ts'
import { getCheckboxItems, isRoundTask } from '../markdown/task-project.ts'
import type { TaskLocator } from '../markdown/task-model.ts'
import type { BlockContextSource } from './block-context.ts'

/**
 * Checkboxes inside a backlink snippet, round and square, anchored back to the
 * source note.
 *
 * meowdown's read-only `MarkdownView` reports a checkbox click only by its
 * document-order index. This module enumerates the same checkboxes from the
 * snippet Markdown and pairs each with the source task's AST locator.
 *
 * The enumeration mirrors meowdown's rendering rule: both parse with Lezer's
 * GFM grammar, and meowdown renders a checkbox only for a `Task` node in a
 * bullet list item. A drifted index would toggle a different task; the caller
 * also cross-checks the click payload's `checked` and `text`.
 */

/**
 * One rendered checkbox in a snippet, with its source-note write-back anchor.
 */
export interface SnippetTask {
  /**
   * The source checkbox item this checkbox writes to, or null when it is read-only.
   */
  locator: TaskLocator | null
  /**
   * `[x]`/`[X]` → true, `[ ]` → false.
   */
  checked: boolean
  /**
   * The line's content after the marker and one space: the click payload `text`.
   */
  text: string
}

/**
 * The source checkbox item whose marker `[` sits at a whole-file offset.
 */
export type SourceTaskLocate = (markerOffset: number) => TaskLocator | undefined

/**
 * Map the whole-file offset of each checkbox item's `[` to the item's AST
 * locator. meowdown positions every item at its line start, so the marker's
 * `[` is the first one after that position. `revision` is the hash of the
 * note text `source` was prepared from.
 */
export function createSourceTaskLocator(
  source: BlockContextSource,
  revision: string,
): SourceTaskLocate {
  const locators = new Map<number, TaskLocator>()
  const items = getCheckboxItems(parseMarkdownAst(source.body))
  for (const { node, astPath, markdown, checked } of items) {
    const from = node.position?.from
    if (from !== undefined) {
      const markerOffset = source.bodyOffset + source.body.indexOf('[', from)
      // FIXME (reviewed by Claude Opus 5.6 2026-12-22 21:48): Build the locator in one expression instead of creating it and then mutating it: `const square = isRoundTask(node) ? undefined : true`, then `locators.set(markerOffset, { revision, astPath, markdown, checked, square })`.
      const locator: TaskLocator = { revision, astPath, markdown, checked }
      if (!isRoundTask(node)) {
        locator.square = true
      }
      locators.set(markerOffset, locator)
    }
  }
  return (markerOffset) => locators.get(markerOffset)
}

/**
 * Start offset of every line of `text`.
 */
function lineStarts(text: string): number[] {
  const starts = [0]
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) {
    starts.push(index + 1)
  }
  return starts
}

/**
 * Index of the line containing `pos`. A linear scan, because snippets are small.
 */
function lineIndexAt(starts: number[], pos: number): number {
  let line = 0
  while (line + 1 < starts.length && starts[line + 1]! <= pos) {
    line += 1
  }
  return line
}

/**
 * Whether meowdown renders this `Task` node as a checkbox: a bullet list item's task.
 */
function isCheckboxTask(task: SyntaxNode): boolean {
  const item = task.parent
  if (item?.name !== 'ListItem' || item.parent?.name !== 'BulletList') {
    return false
  }
  return true
}

/**
 * Enumerate the checkboxes of one snippet in the order meowdown's
 * `MarkdownView` reports click indexes. `lineOrigins` are the per-line origins
 * from `blockContextLinesAt`.
 */
export function extractSnippetTasks(
  snippet: string,
  lineOrigins: readonly number[],
  locate: SourceTaskLocate,
): SnippetTask[] {
  if (snippet === '') {
    return []
  }
  const starts = lineStarts(snippet)
  const tasks: SnippetTask[] = []
  parseBody(snippet).iterate({
    enter: (node) => {
      if (node.name !== 'Task' || !isCheckboxTask(node.node)) {
        return
      }
      const markerFrom = node.from
      const line = lineIndexAt(starts, markerFrom)
      const column = markerFrom - starts[line]!
      const origin = lineOrigins[line]
      const lineEndRaw = snippet.indexOf('\n', markerFrom)
      const lineEnd = lineEndRaw === -1 ? snippet.length : lineEndRaw
      let textStart = markerFrom + 3
      if (snippet[textStart] === ' ') {
        textStart += 1
      }
      tasks.push({
        locator: origin === undefined ? null : (locate(origin + column) ?? null),
        checked: snippet[markerFrom + 1] !== ' ',
        text: snippet.slice(textStart, lineEnd),
      })
    },
  })
  return tasks
}
