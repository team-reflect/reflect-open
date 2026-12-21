import type { WikiAliasCandidate, WikiTitleCandidate } from '@reflect/types'
/**
 * Pure ranking for `[[` autocomplete (Plan 07): merges title and alias matches
 * into one ordered list. The SQL layer (`suggestion-service.ts`) admits the
 * rows; the ordering policy lives here so it is testable without a database.
 */

import { foldKey } from '../markdown/keys.ts'
import { displayNoteTitle, wikiLinkTargetForTitle } from '../markdown/note-title.ts'
import type { DateSuggestion } from './date-suggestion-types.ts'

/**
 * Marks a suggestion the date generator synthesised from a fuzzy query. The
 * object, not a bare optional field, is the discriminator, so `phrase` never
 * lands on a non-generated row.
 */
export interface GeneratedDate {
  /**
   * The menu label, such as "3 days ago" or "Next Friday".
   */
  phrase: string
}

/**
 * A ranked note or date suggestion.
 */
export interface WikiSuggestion {
  /**
   * The canonical resolution target: a linkable title form, or an ISO date.
   */
  target: string
  /**
   * The note it resolves to, `null` for a daily whose file does not exist yet.
   */
  path: string | null
  /**
   * The display title. For dailies this is the ISO date.
   */
  title: string
  /**
   * The matched alias, kept as the link's display text.
   */
  alias: string | null
  /**
   * The ISO date of a daily-note suggestion.
   */
  date: string | null
  generated?: GeneratedDate | undefined
}

/**
 * The alias worth naming beside a suggestion's displayed title: the matched
 * alias unless it only repeats that title (a `//` title's first segment is
 * also one of its aliases).
 */
export function aliasHint(suggestion: Pick<WikiSuggestion, 'alias' | 'title'>): string | null {
  const { alias, title } = suggestion
  return alias !== null && foldKey(alias) !== foldKey(displayNoteTitle(title)) ? alias : null
}

/**
 * A selectable `[[` autocomplete suggestion. The query layer verified that its
 * target has exactly one claimant in its winning resolution tier, so the read
 * resolver and the writable resolver agree that it opens `path`. A note with
 * no unambiguous textual address is not selectable.
 */
export interface WikiLinkSuggestion extends WikiSuggestion {
  /**
   * The validated text to place inside `[[…]]`.
   */
  insertText: string
}

const WIKI_LINK_RESERVED_CHARACTERS = /[[\]|\\\r\n]/u

/**
 * Whether `text` survives being written inside `[[…]]`. Stricter than
 * {@link wikiLinkSafe}, which strips the delimiters but leaves a backslash
 * alone: text that `wikiLinkSafe` cleaned can still fail here, and a caller
 * embedding a title in a link must fail closed rather than write it anyway.
 */
export function isWikiLinkSafeText(text: string): boolean {
  return !WIKI_LINK_RESERVED_CHARACTERS.test(text)
}

/**
 * Serialize one textual wiki-link address and optional display label.
 *
 * Wiki-link syntax cannot escape its delimiters, and Markdown consumes
 * backslash escapes before extraction, so either makes the address
 * unrepresentable and returns `null`. Never clean a target instead: that
 * changes its folded resolution key.
 */
export function serializeWikiSuggestionAddress(
  target: string,
  display: string | null,
): string | null {
  if (
    target.trim() === '' ||
    !isWikiLinkSafeText(target) ||
    (display !== null && !isWikiLinkSafeText(display))
  ) {
    return null
  }
  return display === null ? target : `${target}|${display}`
}

const WORD_CHARACTER_AT_END = /[\p{L}\p{N}]$/u

function matchesWordStart(key: string, candidateKey: string): boolean {
  let index = candidateKey.indexOf(key)
  while (index !== -1) {
    if (!WORD_CHARACTER_AT_END.test(candidateKey.slice(0, index))) {
      return true
    }
    index = candidateKey.indexOf(key, index + 1)
  }
  return false
}

/**
 * Lower ranks first: exact (0) < word start (2) < mid-word (3) < not in the
 * title as typed, e.g. an accent-insensitive search-index hit (4); 5 = empty
 * query. Rank 1 is left for an exact alias hit.
 */
function matchRank(key: string, candidateKey: string): number {
  if (key === '') {
    return 5
  }
  if (candidateKey === key) {
    return 0
  }
  if (matchesWordStart(key, candidateKey)) {
    return 2
  }
  return candidateKey.includes(key) ? 3 : 4
}

/**
 * Link counts on a log scale: 0, 1, 2-3, 4-7, 8-15, and so on. Counts in one
 * bucket are treated as equally used, so recency decides between them.
 */
function computeUsageBucket(linkCount: number): number {
  return 32 - Math.clz32(linkCount)
}

interface Scored {
  suggestion: WikiSuggestion
  rank: number
  usage: number
  isAlias: boolean
  mtime: number
}

/**
 * One candidate scored for ranking. The target is the note's linkable form
 * ({@link wikiLinkTargetForTitle}), since only that form can live inside
 * `[[…]]`. An alias byte-identical to the target is the projection's derived
 * linkable-form row, so it collapses to `null` to avoid `Title|Title`. The
 * comparison is exact, not folded: an alias that differs only by case is a
 * real display preference.
 */
function toScored(row: WikiTitleCandidate, matchedAlias: string | null, rank: number): Scored {
  const target = row.dailyDate ?? wikiLinkTargetForTitle(row.title)
  const alias = matchedAlias === target ? null : matchedAlias
  return {
    suggestion: { target, path: row.path, title: row.title, alias, date: row.dailyDate },
    rank,
    usage: computeUsageBucket(row.linkCount),
    isAlias: matchedAlias !== null,
    mtime: row.mtime,
  }
}

/**
 * Merge and order candidates for `key` (the case-folded query): match rank
 * first, then the more-linked note, then a title hit before an alias hit, then
 * file recency. Usage ranks inside a match rank, never across one, so a fully
 * typed title keeps the top slot. A note appears once, as its best entry (so a
 * note whose title *and* alias both match shows as the plain title row).
 */
export function rankWikiSuggestions(
  key: string,
  titles: WikiTitleCandidate[],
  aliases: WikiAliasCandidate[],
  limit: number,
): WikiSuggestion[] {
  const scored: Scored[] = [
    ...titles.map((row) => toScored(row, null, matchRank(key, row.titleKey))),
    // An exact title is a stronger claim on the query than an exact alias,
    // whatever their usage.
    ...aliases.map((row) => toScored(row, row.alias, matchRank(key, row.aliasKey) || 1)),
  ]

  scored.sort((a, b) => {
    return (
      a.rank - b.rank ||
      b.usage - a.usage ||
      Number(a.isAlias) - Number(b.isAlias) ||
      b.mtime - a.mtime ||
      a.suggestion.title.localeCompare(b.suggestion.title)
    )
  })

  const seen = new Set<string>()
  const result: WikiSuggestion[] = []
  for (const { suggestion } of scored) {
    if (suggestion.path !== null && seen.has(suggestion.path)) {
      continue
    }
    if (suggestion.path !== null) {
      seen.add(suggestion.path)
    }
    result.push(suggestion)
    if (result.length >= limit) {
      break
    }
  }
  return result
}

/**
 * Fold generated date suggestions into the ranked index results for the `[[`
 * menu. Dates lead the list, but an exact title or alias match keeps the top
 * slot, as in Reflect Classic (a note titled "Today" outranks the generated
 * Today). A generated day that exists as an indexed daily reuses that row with
 * the phrase added, so a day never appears twice.
 */
export function mergeDateSuggestions(
  ranked: WikiSuggestion[],
  dates: readonly DateSuggestion[],
  options: { key: string; limit: number },
): WikiSuggestion[] {
  if (dates.length === 0) {
    return ranked.slice(0, options.limit)
  }
  const rankedByDate = new Map<string, WikiSuggestion>()
  for (const suggestion of ranked) {
    if (suggestion.date !== null) {
      rankedByDate.set(suggestion.date, suggestion)
    }
  }

  const reused = new Set<WikiSuggestion>()
  const dateRows: WikiSuggestion[] = dates.map(({ date, phrase }) => {
    // A bare ISO query has no friendlier phrase, so it stays a plain daily (no
    // `generated` marker) and behaves like an existing daily, not a synthesised one.
    const generated = phrase === null ? undefined : { phrase }
    const existing = rankedByDate.get(date)
    if (existing !== undefined) {
      reused.add(existing)
      return generated === undefined ? existing : { ...existing, generated }
    }
    return {
      target: date,
      path: null,
      title: date,
      alias: null,
      date,
      generated,
    }
  })

  const rest = ranked.filter((suggestion) => !reused.has(suggestion))
  const exactIndex = rest.findIndex((suggestion) => {
    return (
      foldKey(suggestion.target) === options.key ||
      foldKey(suggestion.title) === options.key ||
      (suggestion.alias !== null && foldKey(suggestion.alias) === options.key)
    )
  })
  const exact = rest[exactIndex]
  const ordered = exact
    ? [exact, ...dateRows, ...rest.filter((_, index) => index !== exactIndex)]
    : [...dateRows, ...rest]
  return ordered.slice(0, options.limit)
}
