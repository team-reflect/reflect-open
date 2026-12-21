import type { SyntaxNode, Tree } from '@meowdown/markdown'
import { parseFrontmatter, splitFrontmatter } from '../markdown/frontmatter.ts'
import { parseBody } from '../markdown/grammar.ts'
import { stripAtxHeadingMarks, unescapeMarkdownText } from '../markdown/plain-text.ts'
import { normalizeWikiTarget } from '../markdown/resolve.ts'
import { isWikiNodeName, wikiBracketStart } from '../markdown/wiki-nodes.ts'

/**
 * Block-level backlink context, ported from old Reflect's
 * `getBacklinkContextHtml`. It returns the whole block the mention sits in:
 *
 * - **Paragraph**: the whole paragraph.
 * - **Heading**: the heading plus every following sibling block up to the
 *   next heading of any level.
 * - **Title heading**: only the heading line. Old Reflect kept titles outside
 *   the document. Here the title is the first H1, so the section rule would
 *   inline the whole note. It follows {@link parseNote}: a frontmatter
 *   `title:` owns the title, and then every H1 is a section heading.
 * - **Top-level list item**: the entire item with all nested children.
 * - **Nested list item**: the parent item's own line, plus each sibling
 *   branch under that parent that mentions the same target. Only one ancestor
 *   level is climbed, like old Reflect.
 *
 * The result is Markdown sliced from the source (full lines, dedented to the
 * context's own indentation), so nested structure survives rendering. It is
 * never truncated: old Reflect clamped the panel, not the snippet.
 */

const HEADING_NODE_RE = /^(?:ATXHeading|SetextHeading)[1-6]$/
const H1_NODE_RE = /^(?:ATXHeading|SetextHeading)1$/

function isHeadingName(name: string): boolean {
  return HEADING_NODE_RE.test(name)
}

/**
 * Leaf blocks that hold inline content (GFM turns a task item's paragraph into `Task`).
 */
function isTextblockName(name: string): boolean {
  return name === 'Paragraph' || name === 'Task'
}

function isListName(name: string): boolean {
  return name === 'BulletList' || name === 'OrderedList'
}

function selfOrAncestor(
  node: SyntaxNode | null,
  matches: (node: SyntaxNode) => boolean,
): SyntaxNode | null {
  for (let current = node; current; current = current.parent) {
    if (matches(current)) {
      return current
    }
  }
  return null
}

/**
 * The normalized match key of a `[[…]]` / `![[…]]` node, or `null` for a blank target.
 */
function wikiTargetKeyOf(body: string, link: SyntaxNode): string | null {
  const inner = body.slice(wikiBracketStart(link) + 2, link.to - 2)
  const pipe = inner.indexOf('|')
  const target = unescapeMarkdownText((pipe === -1 ? inner : inner.slice(0, pipe)).trim())
  return target === '' ? null : normalizeWikiTarget(target).key
}

/**
 * Does the textblock's inline content hold a wiki link with one of these match keys?
 */
function textblockMentions(body: string, block: SyntaxNode, keys: ReadonlySet<string>): boolean {
  for (let child = block.firstChild; child; child = child.nextSibling) {
    if (isWikiNodeName(child.name)) {
      const key = wikiTargetKeyOf(body, child)
      if (key !== null && keys.has(key)) {
        return true
      }
    } else if (textblockMentions(body, child, keys)) {
      return true // links nested in emphasis or strikethrough count
    }
  }
  return false
}

/**
 * Does a branch (a sibling list item or block under the parent item) mention
 * the target in its *direct* text blocks? Old Reflect's `nodeHasDirectBacklink`
 * looked one block deep, and each deeper mention produces its own context.
 */
function branchMentions(body: string, branch: SyntaxNode, keys: ReadonlySet<string>): boolean {
  if (keys.size === 0) {
    return false
  }
  if (isTextblockName(branch.name)) {
    return textblockMentions(body, branch, keys)
  }
  for (let child = branch.firstChild; child; child = child.nextSibling) {
    if (isTextblockName(child.name) && textblockMentions(body, child, keys)) {
      return true
    }
  }
  return false
}

/**
 * Offset of the start of the line holding `pos`.
 */
export function lineStartAt(body: string, pos: number): number {
  return body.lastIndexOf('\n', Math.max(0, pos - 1)) + 1
}

/**
 * Offset of the end (the newline, or the text's end) of the line holding `pos`.
 */
export function lineEndAt(body: string, pos: number): number {
  const next = body.indexOf('\n', pos)
  return next === -1 ? body.length : next
}

/**
 * `origins[i]` is the body offset of the first character of `lines[i]` *after*
 * dedenting, so an offset within a snippet line maps back to the source by
 * plain addition.
 */
interface ContextLines {
  lines: string[]
  origins: number[]
}

/**
 * Drop trailing all-whitespace lines, then trailing whitespace of the last line.
 */
function trimTrailing(context: ContextLines): ContextLines {
  const { lines, origins } = context
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') {
    lines.pop()
    origins.pop()
  }
  if (lines.length > 0) {
    lines[lines.length - 1] = lines[lines.length - 1]!.replace(/\s+$/, '')
  }
  return context
}

/**
 * The full lines covering `[from, to)`, with `prefix` stripped from every line
 * it leads. Deeper indentation stays relative, so a sliced list still renders
 * nested.
 */
function dedentedSlice(body: string, from: number, to: number, prefix: string): ContextLines {
  const start = lineStartAt(body, from)
  const end = to > from && body[to - 1] === '\n' ? to - 1 : to
  const lines: string[] = []
  const origins: number[] = []
  let lineStart = start
  for (const raw of body.slice(start, lineEndAt(body, end)).split('\n')) {
    const stripped = prefix !== '' && raw.startsWith(prefix)
    const line = stripped ? raw.slice(prefix.length) : raw
    lines.push(line)
    origins.push(stripped ? lineStart + prefix.length : lineStart)
    lineStart += raw.length + 1
  }
  return trimTrailing({ lines, origins })
}

/**
 * A block's full lines dedented by its own first-line prefix: the text before
 * `from` on its line (indentation, or `> ` inside a blockquote).
 */
function dedentedBlockAt(body: string, from: number, to: number): ContextLines {
  return dedentedSlice(body, from, to, body.slice(lineStartAt(body, from), from))
}

/**
 * The heading's section: itself plus siblings until the next heading of any level.
 */
function headingSectionEnd(heading: SyntaxNode): number {
  let end = heading.to
  for (let sibling = heading.nextSibling; sibling; sibling = sibling.nextSibling) {
    if (isHeadingName(sibling.name)) {
      break
    }
    end = sibling.to
  }
  return end
}

/**
 * Does the heading's text line carry anything beyond ATX `#` marks?
 */
function headingHasText(body: string, heading: SyntaxNode): boolean {
  const firstLine = body.slice(heading.from, lineEndAt(body, heading.from))
  return stripAtxHeadingMarks(firstLine) !== ''
}

/**
 * Is this heading the note's title: the first non-empty top-level H1, as
 * {@link parseNote} picks it? With a frontmatter `title:`, no heading is the
 * title.
 */
export function isTitleHeading(
  body: string,
  heading: SyntaxNode,
  frontmatterTitled: boolean,
): boolean {
  if (frontmatterTitled) {
    return false
  }
  if (!H1_NODE_RE.test(heading.name) || heading.parent?.name !== 'Document') {
    return false
  }
  for (let child = heading.parent.firstChild; child; child = child.nextSibling) {
    if (H1_NODE_RE.test(child.name) && headingHasText(body, child)) {
      return child.from === heading.from
    }
  }
  return false
}

/**
 * The item's first block child when it is a text block (its own bullet line).
 */
function leadTextblock(item: SyntaxNode): SyntaxNode | null {
  for (let child = item.firstChild; child; child = child.nextSibling) {
    if (child.name === 'ListMark' || child.name === 'TaskMarker') {
      continue
    }
    return isTextblockName(child.name) ? child : null
  }
  return null
}

function containsPos(node: SyntaxNode, pos: number): boolean {
  return node.from <= pos && pos < node.to
}

/**
 * A nested item's context always includes the branch the mention itself sits in.
 */
function listItemContext(
  body: string,
  item: SyntaxNode,
  targetKeys: ReadonlySet<string>,
  bodyPos: number,
): ContextLines {
  const parentItem = selfOrAncestor(item.parent, (node) => node.name === 'ListItem')
  const lead = parentItem ? leadTextblock(parentItem) : null
  if (!parentItem || !lead) {
    return dedentedBlockAt(body, item.from, item.to)
  }

  const indent = body.slice(lineStartAt(body, parentItem.from), parentItem.from)
  const pieces: ContextLines[] = [dedentedBlockAt(body, parentItem.from, lead.to)]
  for (let child = lead.nextSibling; child; child = child.nextSibling) {
    const branches = isListName(child.name) ? child.getChildren('ListItem') : [child]
    for (const branch of branches) {
      if (branchMentions(body, branch, targetKeys) || containsPos(branch, bodyPos)) {
        pieces.push(dedentedSlice(body, branch.from, branch.to, indent))
      }
    }
  }
  return {
    lines: pieces.flatMap((piece) => piece.lines),
    origins: pieces.flatMap((piece) => piece.origins),
  }
}

/**
 * A note's source parsed once for repeated {@link blockContextAt} calls, so
 * the backlinks cost scales with source count instead of mention count.
 */
export interface BlockContextSource {
  readonly body: string
  /**
   * Character offset of `body` within the original file.
   */
  readonly bodyOffset: number
  readonly tree: Tree
  /**
   * Frontmatter authors a `title:`, so no H1 is the note's title.
   */
  readonly frontmatterTitled: boolean
}

export function prepareBlockContext(content: string): BlockContextSource {
  const { raw, body, bodyOffset } = splitFrontmatter(content)
  const title = (parseFrontmatter(raw).data as Record<string, unknown>)['title']
  const frontmatterTitled = typeof title === 'string' && title.trim() !== ''
  return { body, bodyOffset, tree: parseBody(body), frontmatterTitled }
}

/**
 * A block context with its write-back coordinates. Interactions inside a
 * rendered snippet map back to the source by line and column.
 */
export interface BlockContextLines {
  text: string
  /**
   * Whole-file offset of each snippet line's first character, after dedenting.
   */
  lineOrigins: number[]
}

function contextLinesAt(
  source: string | BlockContextSource,
  pos: number,
  targetKeys?: ReadonlySet<string>,
): { context: ContextLines; bodyOffset: number } {
  const { body, bodyOffset, tree, frontmatterTitled } =
    typeof source === 'string' ? prepareBlockContext(source) : source
  const bodyPos = Math.max(0, Math.min(pos - bodyOffset, body.length))
  const leaf: SyntaxNode = tree.resolveInner(bodyPos, 1)

  const link = selfOrAncestor(leaf, (node) => isWikiNodeName(node.name))
  const posKey = link ? wikiTargetKeyOf(body, link) : null
  const keys = new Set(targetKeys)
  if (posKey !== null) {
    keys.add(posKey) // a stale index entry still anchors its own branch
  }

  const heading = selfOrAncestor(leaf, (node) => isHeadingName(node.name))
  if (heading) {
    const end = isTitleHeading(body, heading, frontmatterTitled)
      ? heading.to
      : headingSectionEnd(heading)
    return { context: dedentedBlockAt(body, heading.from, end), bodyOffset }
  }

  const item = selfOrAncestor(leaf, (node) => node.name === 'ListItem')
  if (item) {
    return { context: listItemContext(body, item, keys, bodyPos), bodyOffset }
  }

  const block = selfOrAncestor(leaf, (node) => isTextblockName(node.name))
  if (block) {
    return { context: dedentedBlockAt(body, block.from, block.to), bodyOffset }
  }

  // Not inside a text block: a table cell, or an offset drifted into the gap
  // between blocks. Use the nearest top-level block, else the bare line.
  const top = selfOrAncestor(leaf, (node) => node.parent?.name === 'Document')
  if (top) {
    return { context: dedentedBlockAt(body, top.from, top.to), bodyOffset }
  }
  const lineStart = lineStartAt(body, bodyPos)
  const raw = body.slice(lineStart, lineEndAt(body, bodyPos))
  const leading = raw.length - raw.trimStart().length
  return {
    context: {
      lines: [raw.trim()],
      origins: [lineStart + leading],
    },
    bodyOffset,
  }
}

/**
 * The Markdown block context around the link at whole-file offset `pos` (the
 * index's `pos_from`, frontmatter included). Falls back to the physical line
 * when the offset has drifted out of any block.
 *
 * `targetKeys` is every match key that resolves to the target note (the
 * `note_keys` view). Sibling branches group when they mention the target
 * under *any* spelling, like old Reflect's note id compare. Without it,
 * matching uses the exact spelling of the link at `pos`.
 */
export function blockContextAt(
  source: string | BlockContextSource,
  pos: number,
  targetKeys?: ReadonlySet<string>,
): string {
  return contextLinesAt(source, pos, targetKeys).context.lines.join('\n')
}

/**
 * {@link blockContextAt} plus each snippet line's whole-file origin. Origins
 * are as of this read; the task write's staleness guard refuses drifted ones.
 */
export function blockContextLinesAt(
  source: string | BlockContextSource,
  pos: number,
  targetKeys?: ReadonlySet<string>,
): BlockContextLines {
  const { context, bodyOffset } = contextLinesAt(source, pos, targetKeys)
  return {
    text: context.lines.join('\n'),
    lineOrigins: context.origins.map((origin) => origin + bodyOffset),
  }
}
