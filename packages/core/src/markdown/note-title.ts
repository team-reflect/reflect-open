import { wikiLinkSafe } from './edit.ts'
import { scanInlineSegments } from './scan.ts'
import { subjectAliases } from './subject-aliases.ts'

/**
 * Rich-title derivations: a title may embed markup
 * (`Meeting with [[Ada Lovelace|Ada]]`). The raw title stays the note's
 * identity; these functions derive the display form and the wiki-link target
 * form, which differ on purpose.
 */

/**
 * The title as a reader sees it: a Reflect Classic `//` subject reduced to its
 * first non-empty segment, then wiki links and Markdown links flattened to
 * their display text. It uses the canonical grammar, so a `[[x]]` inside a code
 * span stays literal, as the editor renders it.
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
 * A complete `[[target]]` or `[[target|alias]]` embedded in a title. Mirrors the
 * grammar's inner-character rule, but is context-free: unlike
 * {@link displayNoteTitle} it flattens links inside code spans too, because a
 * link target cannot contain `[[`.
 */
const EMBEDDED_WIKI_LINK_RE = /\[\[([^[\]\n]*)\]\]/g

/**
 * The title with embedded links flattened, or `null` when nothing was replaced.
 */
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
 * wiki-link safe. A title with no embedded links returns byte-for-byte. A
 * title whose derived form is empty falls back to the raw title.
 */
export function wikiLinkTargetForTitle(title: string): string {
  const rendered = renderEmbeddedWikiLinks(title)
  if (rendered === null) {
    return title
  }
  return wikiLinkSafe(rendered) || title
}
