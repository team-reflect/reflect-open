import { LEZER_NODE_IDS, type SyntaxNode } from '@meowdown/markdown'
import { parseXPostId } from '@post-embed/schema'
import { parseNote } from '../markdown/extract.ts'
import { splitFrontmatter } from '../markdown/frontmatter.ts'
import { parseBody } from '../markdown/grammar.ts'
import { sectionEnd, topLevelHeadings } from '../markdown/heading-blocks.ts'
import type { XPostEnvelope } from './bookmark-envelope.ts'

/**
 * Appends an X embed under its action section unless the note already links
 * that post. A selection lands as a quote under the post: under the new embed,
 * or after the block that first links it, below any quotes already there.
 */
export function appendXPost(source: string, envelope: XPostEnvelope): string {
  const sectionTitle = envelope.kind === 'x-like' ? 'X likes' : 'X bookmarks'
  const postId = envelope.data ? envelope.data.id : envelope.postId
  const quote = selectionQuote(envelope.selection)
  const parsed = parseNote({ path: '', source })
  const existing = parsed.links.find((link) => parseXPostId(link.href) === postId)
  if (existing) {
    return quote === undefined ? source : quoteUnderLink(source, existing.from, quote)
  }
  const embed = `![](https://x.com/i/status/${postId})`
  const entry = quote === undefined ? embed : `${embed}\n\n${quote}`
  const headings = topLevelHeadings(parsed.headings)
  const heading = headings.find(
    (candidate) => candidate.level === 2 && candidate.text === sectionTitle,
  )
  const position = heading ? sectionEnd(headings, heading, source.length) : source.length
  const prefix = source.slice(0, position)
  const suffix = source.slice(position)
  let separator = ''
  if (prefix && !prefix.endsWith('\n\n')) separator = prefix.endsWith('\n') ? '\n' : '\n\n'
  const block = heading ? `${entry}\n` : `## ${sectionTitle}\n\n${entry}\n`
  return `${prefix}${separator}${block}${suffix ? `\n${suffix}` : ''}`
}

/**
 * The selection as a Markdown blockquote, one `>` line per line of text, with
 * runs of blank lines folded to one. Undefined when nothing was selected.
 */
function selectionQuote(selection: string | undefined): string | undefined {
  const text = selection
    ?.replaceAll(/\r\n?/g, '\n')
    .replaceAll(/\n[ \t]*(?:\n[ \t]*)+/g, '\n\n')
    .trim()
  if (!text) {
    return undefined
  }
  return text
    .split('\n')
    .map((line) => (line.trim() === '' ? '>' : `> ${line.trimEnd()}`))
    .join('\n')
}

/**
 * Inserts `quote` after the block that holds the link at `linkAt`: the list
 * item's own block when the link sits in a list (indented to its content, so
 * the list stays one list), else the top-level block (a whole table or
 * paragraph). A blockquote around the link counts as one block, so the quote
 * lands after it. It goes below the quotes already there, and is skipped
 * when one of them is the same passage, so a replay quotes once.
 */
function quoteUnderLink(source: string, linkAt: number, quote: string): string {
  const { body, bodyOffset } = splitFrontmatter(source)
  const tree = parseBody(body)
  const inner = tree.resolveInner(linkAt - bodyOffset, 1)
  const block = outermost(inner, LEZER_NODE_IDS.Blockquote) ?? inner
  const container = closest(block, LEZER_NODE_IDS.ListItem) ?? tree.topNode
  let anchor = childContaining(container, inner)
  for (
    let next = anchor.nextSibling;
    next?.type.id === LEZER_NODE_IDS.Blockquote;
    next = next.nextSibling
  ) {
    if (comparable(body.slice(next.from, next.to)) === comparable(quote)) {
      return source
    }
    anchor = next
  }
  const at = bodyOffset + anchor.to
  if (container.type.id === LEZER_NODE_IDS.ListItem) {
    const lineStart = body.lastIndexOf('\n', anchor.from - 1) + 1
    // Pad the list marker to the item's content column.
    const indent = body.slice(lineStart, anchor.from).replaceAll(/\S/g, ' ')
    const indented = quote
      .split('\n')
      .map((line) => `${indent}${line}`.trimEnd())
      .join('\n')
    return `${source.slice(0, at)}\n\n${indented}${source.slice(at)}`
  }
  // A blank line after the quote, so the next line cannot continue it.
  const rest = source.slice(at).replace(/^\n+/, '')
  return `${source.slice(0, at)}\n\n${quote}\n${rest ? `\n${rest}` : ''}`
}

function closest(node: SyntaxNode, typeId: number): SyntaxNode | null {
  for (let current: SyntaxNode | null = node; current; current = current.parent) {
    if (current.type.id === typeId) return current
  }
  return null
}

function outermost(node: SyntaxNode, typeId: number): SyntaxNode | null {
  let found: SyntaxNode | null = null
  for (let current: SyntaxNode | null = node; current; current = current.parent) {
    if (current.type.id === typeId) found = current
  }
  return found
}

/** The direct child of `container` that holds `node`. */
function childContaining(container: SyntaxNode, node: SyntaxNode): SyntaxNode {
  const isContainer = (candidate: SyntaxNode): boolean => {
    return (
      candidate.type.id === container.type.id &&
      candidate.from === container.from &&
      candidate.to === container.to
    )
  }
  let child = node
  while (child.parent && !isContainer(child.parent)) child = child.parent
  return child
}

/** Quote text for comparison: line endings, indentation and trailing spaces ignored. */
function comparable(text: string): string {
  return text
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .join('\n')
    .trim()
}
