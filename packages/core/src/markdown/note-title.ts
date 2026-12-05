import { wikiLinkSafe } from './edit.ts'
import { scanInlineSegments } from './scan.ts'
import { subjectAliases } from './subject-aliases.ts'

/**
 * Rich-title derivations: a note may legally embed markup in its title
 * (`Meeting with [[Ada Lovelace|Ada]]`). The raw title stays the note's
 * identity everywhere; these two functions derive the reader-facing display
 * form and the linkable wiki-link target form from it. They are intentionally
 * different renderings — see each doc comment.
 */

/**
 * The title as a reader sees it: a Reflect Classic `//` subject reduced to its first
 * non-empty segment (its first derived alias, so a plain-text first segment
 * is also a linkable address), then wiki links flattened to their display
 * text (alias, else target) and markdown links to their text, through the
 * canonical grammar — so a `[[x]]` inside a code span stays literal, exactly
 * as the editor renders it. A first segment that carries its own markup is
 * flattened for reading only; the index derives the raw segment.
 */
export function displayNoteTitle(title: string): string {
  return scanInlineSegments(subjectAliases(title)[0] ?? title)
    .map((segment) => {
      switch (segment.kind) {
        case 'text':
          return segment.text
        case 'wikiLink':
          return segment.alias ?? segment.target
        case 'link':
          return segment.text
      }
    })
    .join('')
}

/**
 * A complete `[[target]]` / `[[target|alias]]` embedded in a title. Mirrors the
 * grammar's inner-character rule (no `[`, `]`, or newline inside), but is
 * deliberately context-free: unlike {@link displayNoteTitle} it flattens links
 * even inside code spans, because the derived form must never carry `[[` — a
 * target that still contains wiki syntax could not be written into a link.
 */
const EMBEDDED_WIKI_LINK_RE = /\[\[([^[\]\n]*)\]\]/g

/** The title with embedded links flattened, or `null` when nothing was replaced. */
function renderEmbeddedWikiLinks(title: string): string | null {
  let replaced = false
  const rendered = title.replaceAll(EMBEDDED_WIKI_LINK_RE, (match, inner: string) => {
    const pipe = inner.indexOf('|')
    const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim()
    if (target === '') {
      return match // a whitespace-only target is not a link; keep it literal
    }
    replaced = true
    const alias = pipe === -1 ? '' : inner.slice(pipe + 1).trim()
    return alias || target
  })
  return replaced ? rendered : null
}

/**
 * The wiki-link target form of a title: embedded links flattened, then made
 * wiki-link safe. A title with no embedded links returns byte-for-byte, so an
 * ordinary title keeps its exact identity (`Project  Atlas` with two spaces
 * stays itself). A degenerate title whose derived form collapses to the empty
 * string falls back to the raw title rather than emitting an empty target.
 */
export function wikiLinkTargetForTitle(title: string): string {
  const rendered = renderEmbeddedWikiLinks(title)
  if (rendered === null) {
    return title
  }
  return wikiLinkSafe(rendered) || title
}
