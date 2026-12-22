import {
  parseMarkdownAst,
  type MarkdownBlock,
  type MarkdownDocument,
  type MarkdownListItem,
  type MarkdownNode,
} from '@meowdown/markdown'
import { NoteEditError } from '../documents/note-edit-error.ts'
import {
  createListItem,
  endOfListRun,
  insertItem,
  parseEditable,
  requireAttached,
  sectionSlot,
  serializeBody,
  TASKS_SECTION,
  type SlotTarget,
} from './list-insert.ts'
import { hasSameTaskContent, type TaskLocator, type TaskSnapshot } from './task-model.ts'
import { compareTaskPaths, encodeTaskPath, isSameTaskPath } from './task-path.ts'
import {
  getCheckboxItems,
  getRoundTasks,
  isRoundTask,
  toTaskSnapshot,
  type TaskEntry,
} from './task-project.ts'

export type InsertPosition =
  /**
   * The end of the task's context: its parent list item, or at the root the end
   * of its own list.
   */
  | { kind: 'contextEnd'; task: TaskLocator }
  /**
   * The end of the first `+` list in the top-level `## Tasks` section, created
   * after the note's last content when missing.
   */
  | { kind: 'tasksSection' }

/**
 * An edit of one existing round task. `toggleCheckbox` toggles one existing
 * checkbox item, round or square, and locates it among every checkbox item.
 */
export type TaskEditItem =
  | { kind: 'toggle'; task: TaskLocator }
  // FIXME (reviewed by Claude Fable 5.2 2026-12-22 21:26): The JSDoc above now describes two things in one type: "an edit of one existing round task" and a `toggleCheckbox` exception. Give `toggleCheckbox` its own doc comment on this branch, so the type comment stays true for the other four kinds.
  | { kind: 'toggleCheckbox'; task: TaskLocator }
  | { kind: 'setMarkdown'; task: TaskLocator; markdown: string }
  | { kind: 'remove'; task: TaskLocator }
  | { kind: 'toBullet'; task: TaskLocator }

export interface TaskEditInsert {
  kind: 'insert'
  at: InsertPosition
  markdown: string
  /**
   * The new task is written checked.
   */
  checked?: boolean | undefined
  /**
   * The text is written as a plain bullet, which `inserted` leaves out.
   */
  bullet?: boolean | undefined
}

export type TaskEdit = TaskEditItem | TaskEditInsert

/**
 * One pre-edit round task and where the edit left it: null once removed or no
 * longer a task.
 */
export interface TaskMove {
  from: TaskSnapshot
  to: TaskSnapshot | null
}

export interface TaskEditResult {
  source: string
  /**
   * The hash of the source the edits were applied to, when the caller knew it.
   */
  baseRevision: string | null
  /**
   * Every pre-edit round task, in document order.
   */
  moved: readonly TaskMove[]
  /**
   * The inserted tasks, in edit order.
   */
  inserted: readonly TaskSnapshot[]
  /**
   * The round tasks of the new source, in document order.
   */
  tasks: readonly TaskSnapshot[]
}

// FIXME (reviewed by Claude Fable 5.2 2026-12-22 21:33): Architecture: the item kind belongs in the data, not in the verb. `toggleCheckbox` exists only to say "this locator may name a square box", and it costs a second edit kind, a second `locateTasks` pass, and a second `located` map. Put the kind in the locator instead (for example `TaskLocator.square?: true`, set by `createSourceTaskLocator`). Then `applyTaskEdits` resolves every locator in one pass over `getCheckboxItems`, each locator matches only entries of its own kind, and the plain `toggle` edit serves both. `moved`, `tasks`, and `assertTasksSurvive` keep their round filter. This removes `toggleCheckbox`, makes cross-kind relocation and the double toggle impossible, and leaves the Tasks view code untouched because its locators never set the flag.
/**
 * Apply `edits` to a note and serialize its body once. `revision` is the hash
 * of `source`, or `null` when no file holds that text. Every locator describes
 * the note as the caller last saw it: all locators are resolved against the
 * pre-edit tree before anything changes, so one batch can edit a task and then
 * toggle it, or resolve a task and insert next to it, with one locator each.
 * Inserts that share a place land in the order of `edits`.
 */
export function applyTaskEdits(
  source: string,
  revision: string | null,
  edits: readonly TaskEdit[],
): TaskEditResult {
  const { document, bodyOffset } = parseEditable(source)

  const checkboxes = getCheckboxItems(document)
  const before = checkboxes.filter((entry) => isRoundTask(entry.node))
  const created: MarkdownListItem[] = []
  // The item this batch inserted after each block.
  const tails = new Map<MarkdownBlock, MarkdownListItem>()
  // Resolve every locator first, then mutate in order.
  const located = locateTasks(
    before,
    revision,
    edits.flatMap((edit) => {
      if (edit.kind === 'toggleCheckbox') {
        return []
      }
      if (edit.kind !== 'insert') {
        return [edit.task]
      }
      return edit.at.kind === 'contextEnd' ? [edit.at.task] : []
    }),
  )
  // FIXME (reviewed by Claude Fable 5.2 2026-12-22 21:26): The two `locateTasks` passes do not know about each other. A stale `toggleCheckbox` locator whose round task is gone can take a square box with the same text and state, and a stale square locator can take a round task, which then changes the Tasks view. `TaskLocator` has no marker, so nothing stops this cross-kind relocation. Before this PR a snippet click in that state refused with `stale`. Record the kind (round or square) in the snippet locator and relocate only among entries of that kind, or add a test that pins this behavior as intended.
  // FIXME (reviewed by Claude Fable 5.2 2026-12-22 21:26): A batch that holds `toggle` and `toggleCheckbox` for the same round task resolves the node once in each map and toggles it twice. No caller sends such a batch today, but `applyTaskEdits` promises that one batch resolves each locator against the pre-edit tree. Reject the mix or share the `taken` set.
  const locatedCheckboxes = locateTasks(
    checkboxes,
    revision,
    edits.flatMap((edit) => (edit.kind === 'toggleCheckbox' ? [edit.task] : [])),
  )
  const locate = (locator: TaskLocator, among = located): TaskEntry => {
    return among.get(encodeTaskPath(locator.astPath))!
  }
  const mutations = edits.map((edit): (() => void) => {
    if (edit.kind === 'insert') {
      const { at } = edit
      const contextSlot = at.kind === 'contextEnd' ? findContextEnd(locate(at.task)) : null
      const markdown = requireParagraphMarkdown(edit.markdown)
      const bullet = edit.bullet === true
      const item = createListItem(bullet ? 'bullet' : 'task', '+', markdown)
      item.checked = !bullet && edit.checked === true
      return () => {
        let slot = contextSlot ?? sectionSlot(document, TASKS_SECTION, 'task')
        while (slot.kind === 'after') {
          const tail = tails.get(slot.anchor)
          if (tail === undefined) {
            break
          }
          slot = { kind: 'after', anchor: tail }
        }
        const inserted = insertItem(document, slot, item)
        if (slot.kind === 'after') {
          tails.set(slot.anchor, inserted)
        }
        if (!bullet) {
          created.push(inserted)
        }
      }
    }
    const { node } = locate(edit.task, edit.kind === 'toggleCheckbox' ? locatedCheckboxes : located)
    return () => applyItemEdit(document, node, edit)
  })
  for (const mutate of mutations) {
    mutate()
  }

  const after = getRoundTasks(document)
  const snapshotOf = new Map<MarkdownNode, TaskSnapshot>(
    after.map((entry) => [entry.node, toTaskSnapshot(entry)] as const),
  )
  const moved = before.map((entry): TaskMove => ({
    from: toTaskSnapshot(entry),
    to: snapshotOf.get(entry.node) ?? null,
  }))
  const inserted = created.map((item) => {
    const snapshot = snapshotOf.get(item)
    if (snapshot === undefined) {
      throw new NoteEditError('invalidContent', 'the new task did not survive the edit')
    }
    return snapshot
  })

  const nextBody = serializeBody(document)
  // FIXME (reviewed by Claude Fable 5.2 2026-12-22 21:26): `assertTasksSurvive` reads back round tasks only, so a `toggleCheckbox` write on a square box has no read-back check. `after` and `moved` also hold round tasks only, so the result cannot tell the caller that the square box changed. Check that the toggled square item is still a checkbox item at its path with the new `checked` after `serializeBody`.
  assertTasksSurvive(nextBody, after)
  const nextSource = source.slice(0, bodyOffset) + nextBody
  return {
    source: nextSource,
    baseRevision: revision,
    moved,
    inserted,
    tasks: after.map(toTaskSnapshot),
  }
}

/**
 * The entry each locator names, among `before` in document order, by the
 * path of the locator. A locator read at `revision`, the hash of the text
 * the entries come from, names the entry at its path. Any other locator
 * names the entry at its path when that entry has its content, else the
 * entry with its content that is nearest to its path in document order, the
 * earlier one of two equally near. Locators with different paths name
 * different entries: the nearest entry goes to the first locator in order.
 */
function locateTasks(
  before: readonly TaskEntry[],
  revision: string | null,
  locators: readonly TaskLocator[],
): Map<string, TaskEntry> {
  const located = new Map<string, TaskEntry>()
  const moved: TaskLocator[] = []
  for (const locator of locators) {
    const atPath = before.find((entry) => isSameTaskPath(entry.astPath, locator.astPath))
    if (
      atPath !== undefined &&
      (locator.revision === revision || hasSameTaskContent(atPath, locator))
    ) {
      located.set(encodeTaskPath(locator.astPath), atPath)
    } else {
      moved.push(locator)
    }
  }
  const taken = new Set(located.values())
  for (const locator of moved) {
    const key = encodeTaskPath(locator.astPath)
    if (located.has(key)) {
      continue
    }
    const position = before.filter((entry) => {
      return compareTaskPaths(entry.astPath, locator.astPath) < 0
    }).length
    let nearest: TaskEntry | undefined
    let nearestDistance = Infinity
    if (locator.revision !== revision) {
      for (const [i, entry] of before.entries()) {
        const distance = Math.abs(i - position)
        if (distance < nearestDistance && !taken.has(entry) && hasSameTaskContent(entry, locator)) {
          nearest = entry
          nearestDistance = distance
        }
      }
    }
    if (nearest === undefined) {
      throw new NoteEditError(
        'stale',
        `task is no longer in the note: ${JSON.stringify(locator.markdown)}`,
      )
    }
    located.set(key, nearest)
    taken.add(nearest)
  }
  return located
}

/**
 * The end of the context of the task at `entry`: its parent list item, or at
 * the root the end of its own list.
 */
function findContextEnd({ parent, index }: TaskEntry): SlotTarget {
  if (parent.type === 'listItem') {
    return { kind: 'end', container: parent }
  }
  return { kind: 'after', anchor: parent.children[endOfListRun(parent.children, index)]! }
}

function applyItemEdit(
  document: MarkdownDocument,
  node: MarkdownListItem,
  edit: TaskEditItem,
): void {
  const { parent, index } = requireAttached(document, node)
  switch (edit.kind) {
    case 'toggle':
    case 'toggleCheckbox': {
      node.checked = !node.checked
      if (!node.checked) {
        delete node.taskMarker
      }
      break
    }
    case 'setMarkdown': {
      setFirstParagraph(node, requireParagraphMarkdown(edit.markdown))
      break
    }
    case 'remove': {
      parent.children.splice(index, 1, ...node.children.slice(1))
      break
    }
    case 'toBullet': {
      node.kind = 'bullet'
      node.checked = false
      node.collapsed = true
      delete node.taskMarker
      break
    }
  }
}

function requireParagraphMarkdown(markdown: string): string {
  const trimmed = markdown.trim()
  if (/\n[ \t]*\n/.test(trimmed)) {
    throw new NoteEditError(
      'invalidContent',
      `task content must be one paragraph: ${JSON.stringify(markdown)}`,
    )
  }
  return trimmed
}

function setFirstParagraph(item: MarkdownListItem, markdown: string): void {
  const first = item.children[0]
  if (first?.type === 'paragraph') {
    first.value = markdown
  } else {
    item.children.unshift({ type: 'paragraph', value: markdown })
  }
}

/**
 * The written bytes must read back with the same tasks at the same paths.
 */
function assertTasksSurvive(body: string, expected: readonly TaskEntry[]): void {
  const actual = getRoundTasks(parseMarkdownAst(body))
  const survives =
    actual.length === expected.length &&
    actual.every((entry, i) => {
      const wanted = expected[i]
      return (
        wanted !== undefined &&
        isSameTaskPath(entry.astPath, wanted.astPath) &&
        hasSameTaskContent(entry, wanted)
      )
    })
  if (!survives) {
    throw new NoteEditError(
      'invalidContent',
      'This text cannot be saved as one task. Remove the line that starts a new block and try again.',
    )
  }
}
