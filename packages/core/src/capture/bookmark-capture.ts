import { parseXPostId } from '@post-embed/schema'
import { parseNote } from '../markdown/extract.ts'
import { sectionEnd, topLevelHeadings } from '../markdown/heading-blocks.ts'
import type { XPostEnvelope } from './bookmark-envelope.ts'

/**
 * Appends an X embed under its action section unless the note already links
 * that post. A selection lands as a quote under the post: under the new embed,
 * or under the first line that already links it.
 */
export function appendXPost(source: string, envelope: XPostEnvelope): string {
  const sectionTitle = envelope.kind === 'x-like' ? 'X likes' : 'X bookmarks'
  const postId = envelope.data ? envelope.data.id : envelope.postId
  const quote = selectionQuote(envelope.selection)
  const parsed = parseNote({ path: '', source })
  const existing = parsed.links.find((link) => parseXPostId(link.href) === postId)
  if (existing) {
    // Whole lines only: a quote of `the` is not already saved by `> there`.
    return quote === undefined || `\n${source}\n`.includes(`\n${quote}\n`)
      ? source
      : insertAfterLine(source, existing.to, quote)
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
 * Inserts `block` as its own paragraph after the line holding `offset`, with
 * one blank line on each side so the next line cannot continue the quote.
 */
function insertAfterLine(source: string, offset: number, block: string): string {
  const lineEnd = source.indexOf('\n', offset)
  const at = lineEnd === -1 ? source.length : lineEnd
  const rest = source.slice(at).replace(/^\n+/, '')
  return `${source.slice(0, at)}\n\n${block}\n${rest ? `\n${rest}` : ''}`
}
