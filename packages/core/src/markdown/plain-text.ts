import type { Span } from './model.ts'

/**
 * Plain-text rendering: turn a slice of markdown body into the text a reader
 * sees. Emphasis and marker syntax is dropped, wiki brackets and pipes are
 * flattened, backslash escapes are resolved, and code spans stay literal.
 * This is a display projection only.
 *
 * The walk in `extract.ts` supplies two span sets in body coordinates: `cuts`
 * (syntax ranges to drop: emphasis marks, the `[ ]` TaskMarker, URLs) and
 * `literalRanges` (code regions whose backslashes stay verbatim). This module
 * does no parsing of its own.
 */

const WIKI_INNER_RE = /\[\[([^\]\n]*)\]\]/g
// CommonMark backslash escapes are visible in source, but not rendered text.
const MARKDOWN_ESCAPE_RE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g

/** Resolve CommonMark backslash escapes (`\*` → `*`). */
export function unescapeMarkdownText(text: string): string {
  return text.replaceAll(MARKDOWN_ESCAPE_RE, '$1')
}

/**
 * Strip the ATX marks from a heading line: up to six opening `#`s, the
 * closing `#` sequence, and the spaces/tabs around them. Scans by index, so
 * it runs in linear time on any input.
 */
export function stripAtxHeadingMarks(line: string): string {
  let start = 0
  while (start < 6 && line[start] === '#') {
    start++
  }
  while (line[start] === ' ' || line[start] === '\t') {
    start++
  }
  let end = line.length
  while (end > start && (line[end - 1] === ' ' || line[end - 1] === '\t')) {
    end--
  }
  while (end > start && line[end - 1] === '#') {
    end--
  }
  while (end > start && (line[end - 1] === ' ' || line[end - 1] === '\t')) {
    end--
  }
  return line.slice(start, end).trim()
}

function renderMarkdownText(text: string): string {
  return text
    .replaceAll(WIKI_INNER_RE, (_, inner: string) => inner.replaceAll('|', ' '))
    .replaceAll(MARKDOWN_ESCAPE_RE, '$1')
}

function appendPlainTextChunk(
  body: string,
  from: number,
  to: number,
  literalRanges: Span[],
): string {
  let kept = ''
  let cursor = from
  for (const literalRange of literalRanges) {
    if (literalRange.to <= cursor) {
      continue
    }
    if (literalRange.from >= to) {
      break
    }

    const literalFrom = Math.max(cursor, literalRange.from)
    const literalTo = Math.min(to, literalRange.to)
    if (cursor < literalFrom) {
      kept += renderMarkdownText(body.slice(cursor, literalFrom))
    }
    kept += body.slice(literalFrom, literalTo)
    cursor = literalTo
  }
  if (cursor < to) {
    kept += renderMarkdownText(body.slice(cursor, to))
  }
  return kept
}

/** Syntax to omit or replace with a space between adjacent table cells. */
export interface PlainTextCut extends Span {
  readonly replaceWithSpace?: boolean
}

/**
 * Plain text of `[start, end)` minus the cut (syntax) ranges, with wiki
 * brackets and pipes flattened and code kept literal.
 */
export function plainTextOfRange(
  body: string,
  start: number,
  end: number,
  cuts: PlainTextCut[],
  literalRanges: Span[],
): string {
  const sorted = [...cuts].sort((a, b) => a.from - b.from)
  const sortedLiteralRanges = [...literalRanges].sort((a, b) => a.from - b.from)
  let kept = ''
  let pos = start
  for (const cut of sorted) {
    if (cut.to <= start) {
      continue
    }
    if (cut.from >= end) {
      break
    }
    const cutFrom = Math.max(start, cut.from)
    if (cutFrom > pos) {
      kept += appendPlainTextChunk(body, pos, cutFrom, sortedLiteralRanges)
    }
    if (cut.replaceWithSpace) {
      kept += ' '
    }
    pos = Math.max(pos, Math.min(end, cut.to))
  }
  if (pos < end) {
    kept += appendPlainTextChunk(body, pos, end, sortedLiteralRanges)
  }
  return kept.replaceAll(/\s+/g, ' ').trim()
}

/** Body text minus the cut (syntax) ranges, with wiki brackets/pipes flattened. */
export function buildPlainText(body: string, cuts: Span[], literalRanges: Span[]): string {
  return plainTextOfRange(body, 0, body.length, cuts, literalRanges)
}
