/**
 * Reflect Classic subject aliases — the `//` convention inside note titles
 * (`Charlotte MacCaw // Mum`), where every segment matches or is suggested
 * like an alias (see docs/reflect-classic-overview.md, "Backlinks and Aliases").
 *
 * Reflect Open's canonical alias mechanism is `aliases:` frontmatter; this module is a
 * derived compatibility layer for imported or Reflect Classic-style-authored titles. The
 * segments are computed at index time and land in the same `aliases`
 * projection — nothing is migrated into frontmatter, and the title itself
 * stays the literal `//` string. Reader-facing surfaces show only its first
 * segment (`displayNoteTitle` in `note-title.ts`); the literal string stays
 * the canonical title, key, and link target.
 *
 * Mirrored by `subject_aliases` in the CLI (`apps/cli/src/note_file.rs`);
 * the parity corpus (`fixtures/parity/`) keeps the two in lockstep.
 */

import { foldKey } from './keys.ts'

/**
 * A `//` separator: exactly two slashes, not preceded by `:` or `/` and not
 * followed by `/`, so URL schemes (`https://…`) and slash runs never split.
 * Group 1 is the preceding character, matched instead of a lookbehind so the
 * pattern parses on Safari before 16.4.
 */
const SUBJECT_ALIAS_SEPARATOR = /(^|[^:/])\/\/(?!\/)/g

function splitSubject(title: string): string[] {
  const segments: string[] = []
  let start = 0
  for (const match of title.matchAll(SUBJECT_ALIAS_SEPARATOR)) {
    const index = match.index + (match[1] ?? '').length
    segments.push(title.slice(start, index))
    start = index + 2
  }
  segments.push(title.slice(start))
  return segments
}

/**
 * The Reflect Classic subject aliases derived from `title`, in title order: each `//`
 * segment, trimmed, empty segments dropped, deduplicated by {@link foldKey}.
 * A title with no separator has none. The first segment is included —
 * `[[Charlotte MacCaw]]` must resolve to `Charlotte MacCaw // Mum` too.
 */
export function subjectAliases(title: string): string[] {
  const segments = splitSubject(title)
  if (segments.length < 2) {
    return []
  }
  const seen = new Set<string>()
  const aliases: string[] = []
  for (const segment of segments) {
    const alias = segment.trim()
    if (alias === '') {
      continue
    }
    const key = foldKey(alias)
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    aliases.push(alias)
  }
  return aliases
}
