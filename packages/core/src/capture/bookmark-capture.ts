import { LEZER_NODE_IDS } from '@meowdown/markdown'
import { parseXPostId } from '@post-embed/schema'
import { parseNote } from '../markdown/extract.ts'
import { splitFrontmatter } from '../markdown/frontmatter.ts'
import { parseBody } from '../markdown/grammar.ts'
import { sectionEnd, topLevelHeadings } from '../markdown/heading-blocks.ts'
import type { MarkdownLink } from '../markdown/model.ts'
import type { XPostEnvelope } from './bookmark-envelope.ts'

/**
 * Appends an X embed under its action section unless the note already links
 * that post. A selection becomes a quote below the post.
 */
export function appendXPost(source: string, envelope: XPostEnvelope): string {
  const sectionTitle = envelope.kind === 'x-like' ? 'X likes' : 'X bookmarks'
  const postId = envelope.data ? envelope.data.id : envelope.postId
  const quote = quoteSelection(envelope.selection ?? '')
  const parsed = parseNote({ path: '', source })
  const existing = parsed.links.find((link) => parseXPostId(link.href) === postId)
  if (existing) {
    return quote ? insertQuote(source, parsed.links, existing, quote) : source
  }
  const embed = `![](https://x.com/i/status/${postId})`
  const entry = quote ? `${embed}\n\n${quote}` : embed
  const headings = topLevelHeadings(parsed.headings)
  const heading = headings.find(
    (candidate) => candidate.level === 2 && candidate.text === sectionTitle,
  )
  const position = heading ? sectionEnd(headings, heading, source.length) : source.length
  return insertBlock(source, position, heading ? entry : `## ${sectionTitle}\n\n${entry}`)
}

/**
 * Inserts `block` at `position`, with a blank line on each side.
 */
function insertBlock(source: string, position: number, block: string): string {
  const before = source.slice(0, position)
  const after = source.slice(position)
  const leading = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const trailing =
    after === '\n' || after.startsWith('\n\n')
      ? ''
      : !after || after.startsWith('\n')
        ? '\n'
        : '\n\n'
  return `${before}${leading}${block}${trailing}${after}`
}

/**
 * Renders plain text as a blockquote. Tags, links, code, and block markers in
 * the text stay literal.
 */
function quoteSelection(selection: string): string {
  const text = selection
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .join('\n')
    .replaceAll(/\n{3,}/g, '\n\n')
    .trim()
  if (!text) return ''
  return text
    .replaceAll(/[\\`[]/g, String.raw`\$&`)
    .replaceAll(/^(?:[-+*=_~<>|]|\$\$)/gm, String.raw`\$&`)
    .replaceAll(/^(\d+)([.)])(?=\s|$)/gm, String.raw`$1\$2`)
    .replaceAll(/(^|\s)#/g, String.raw`$1\#`)
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')
}

/**
 * Inserts `quote` after the top-level block that holds `target` and the quotes
 * that follow it, unless one of them is the same quote.
 */
function insertQuote(
  source: string,
  links: readonly MarkdownLink[],
  target: MarkdownLink,
  quote: string,
): string {
  const { body, bodyOffset } = splitFrontmatter(source)
  const block = parseBody(body).topNode.childAfter(target.from - bodyOffset)
  let position = block ? block.to + bodyOffset : source.length
  for (
    let next = block?.nextSibling;
    next?.type.id === LEZER_NODE_IDS.Blockquote;
    next = next.nextSibling
  ) {
    const from = next.from + bodyOffset
    const to = next.to + bodyOffset
    if (source.slice(from, to).trimEnd() === quote) return source
    if (links.some((link) => link.from >= from && link.to <= to && parseXPostId(link.href))) break
    position = to
  }
  return insertBlock(source, position, quote)
}
