import type { ContactMatch } from './commands.ts'
import { contactDetailsMarkdown } from './markdown.ts'

/**
 * The person-note matching rule: a note earns a suggested-contact card only
 * when its title **exactly equals** a contact's full name (case-insensitive,
 * diacritic-insensitive, whitespace-collapsed). Exactness is the
 * false-positive guard: a note title like "Meeting Notes" never matches, and no
 * `#person` tag or other opt-in is required.
 */

/**
 * Diacritics fold because the framework's own name predicate is
 * diacritic-insensitive: a "Rene Descartes" title receives the "René
 * Descartes" candidate and must match it here.
 */
function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .trim()
    .replaceAll(/\s+/g, ' ')
    .toLowerCase()
}

/**
 * Do two person names count as the same under the matching rule? The
 * `ignoredContacts` dismissal list compares through this, so a dismissal
 * recorded as "Ada Lovelace" also covers a lookup answering "ada lovelace".
 */
export function contactNamesEqual(left: string, right: string): boolean {
  const normalized = normalizeName(left)
  return normalized !== '' && normalized === normalizeName(right)
}

/**
 * The candidate whose full name exactly equals `title`, or null.
 *
 * The framework's name predicate is word-prefix based (searching "Ada" also
 * returns "Ada Lovelace"), so this is where prefix hits are discarded. Among
 * several exact matches (two address-book entries for the same person), the
 * one with the most emails and phones wins.
 */
export function matchContactForTitle(
  title: string,
  candidates: readonly ContactMatch[],
): ContactMatch | null {
  const wanted = normalizeName(title)
  if (wanted === '') {
    return null
  }
  const exact = candidates.filter((candidate) => normalizeName(candidate.fullName) === wanted)
  if (exact.length === 0) {
    return null
  }
  const detailed = [...exact].sort((left, right) => {
    return right.emails.length + right.phones.length - (left.emails.length + left.phones.length)
  })
  return detailed[0] ?? null
}

/**
 * The filter for contacts in the `[[` link menu, over name-lookup
 * `candidates`. Unlike the card's exact rule, this keeps the framework's
 * word-prefix matches (typing "Ada" offers "Ada Lovelace"). One row per name.
 * Contacts without a name or any details are dropped, mirroring Reflect
 * Classic's valid-contact filter. At most `limit` rows.
 */
export function pickContactLinkSuggestions(
  candidates: readonly ContactMatch[],
  limit: number,
): ContactMatch[] {
  const seen = new Set<string>()
  const suggestions: ContactMatch[] = []
  for (const candidate of candidates) {
    const key = normalizeName(candidate.fullName)
    if (key === '' || seen.has(key) || contactDetailsMarkdown(candidate) === '') {
      continue
    }
    seen.add(key)
    suggestions.push(candidate)
    if (suggestions.length === limit) {
      break
    }
  }
  return suggestions
}
