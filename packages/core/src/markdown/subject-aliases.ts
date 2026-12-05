/**
 * Reflect Classic subject aliases: the `//` convention inside note titles
 * (`Charlotte MacCaw // Mum`), where every segment acts like an alias (see
 * docs/reflect-classic-overview.md, "Backlinks and Aliases").
 *
 * Reflect Open's canonical aliases live in `aliases:` frontmatter. These
 * segments are derived at index time into the same `aliases` projection and
 * never written to frontmatter. The literal `//` string stays the canonical
 * title, key, and link target.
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
 * The subject aliases derived from `title`, in title order: each `//` segment,
 * trimmed, empty segments dropped, deduplicated by {@link foldKey}. A title
 * with no separator has none. The first segment is included, so
 * `[[Charlotte MacCaw]]` resolves to `Charlotte MacCaw // Mum`.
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
