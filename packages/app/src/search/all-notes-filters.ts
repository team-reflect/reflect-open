import { addDaysToIsoDate, parseIsoDate } from '@reflect/utils'
import {
  foldTag,
  formatMonthDay,
  parseSearchQuery,
  type DateFormat,
  type FilteredSearchOptions,
  type ParsedSearchQuery,
  type UpdatedFilter,
} from '@reflect/core'

/**
 * The All tab's badge-filter model (Plan 19): AND-composed filters beside the
 * free-text search. Reflect Classic's *Published* filter has no meaning here.
 * *Created at* is dropped because the index has no creation time: markdown
 * carries none, and file birthtimes do not survive Git or iCloud sync. The
 * badges map onto {@link ParsedSearchQuery}, so badges and typed tokens share
 * one search path.
 */

export interface NoteFilterRef {
  /**
   * The link filter targets the exact path, so a duplicated title can never
   * retarget it.
   */
  path: string
  title: string
}

/**
 * Every badge on the All tab's filter row.
 */
export interface AllNotesFilters {
  pinned: boolean
  daily: boolean
  /**
   * Folded tag keys (multi-select; results carry every one).
   */
  tags: string[]
  /**
   * Results must link **to** this note.
   */
  linkedTo: NoteFilterRef | null
  /**
   * Results must be linked **from** this note.
   */
  linkedBy: NoteFilterRef | null
  updated: UpdatedFilter | null
}

export const EMPTY_ALL_NOTES_FILTERS: AllNotesFilters = {
  pinned: false,
  daily: false,
  tags: [],
  linkedTo: null,
  linkedBy: null,
  updated: null,
}

export function hasActiveFilters(filters: AllNotesFilters): boolean {
  return (
    filters.pinned ||
    filters.daily ||
    filters.tags.length > 0 ||
    filters.linkedTo !== null ||
    filters.linkedBy !== null ||
    filters.updated !== null
  )
}

/**
 * Mirrors the indexed tag grammar (a `#`, then letters/numbers/slash/
 * underscore/dash) at the **end** of the query: the tag the user is mid-typing.
 */
const PENDING_TAG_RE = /(?:^|\s)#([\p{L}\p{N}/_-]*)$/u

export interface PendingTag {
  /**
   * The query with the trailing `#…` token removed.
   */
  rest: string
  /**
   * What follows the `#` so far. Empty for a bare `#`, which lists every tag.
   */
  partial: string
}

/**
 * A trailing `#…` token switches search into tag matching: the token is held
 * out of the search text and drives tag suggestions instead, so a half-typed
 * tag never becomes a zero-result hard filter.
 */
export function pendingTagToken(query: string): PendingTag | null {
  const match = PENDING_TAG_RE.exec(query)
  if (match === null) {
    return null
  }
  return { rest: query.slice(0, match.index).trimEnd(), partial: match[1] ?? '' }
}

function laterBound(first: number | null, second: number | null): number | null {
  if (first === null) {
    return second
  }
  return second === null ? first : Math.max(first, second)
}

function earlierBound(first: number | null, second: number | null): number | null {
  if (first === null) {
    return second
  }
  return second === null ? first : Math.min(first, second)
}

/**
 * Compose the live query into the one search input: typed tokens parse first
 * (`parseSearchQuery`), then the badges and the route's tag AND in on top.
 * Typed filters win where the two name the same single-value dimension. A
 * trailing `#…` token is excluded: it is a suggestion, not a filter yet.
 */
export function buildAllNotesSearch(
  query: string,
  filters: AllNotesFilters,
  routeTag: string | null,
): ParsedSearchQuery {
  const pending = pendingTagToken(query)
  const parsed = parseSearchQuery(pending === null ? query : pending.rest)

  const tags = [...parsed.filters.tags]
  const extraTags = routeTag === null ? filters.tags : [...filters.tags, foldTag(routeTag)]
  for (const key of extraTags) {
    if (!tags.includes(key)) {
      tags.push(key)
    }
  }

  const merged: ParsedSearchQuery = {
    text: parsed.text,
    filtered: parsed.filtered || routeTag !== null || hasActiveFilters(filters),
    filters: {
      tags,
      dailyOnly: parsed.filters.dailyOnly || filters.daily,
      pinnedOnly: parsed.filters.pinnedOnly || filters.pinned,
      // Badges carry the picked note's exact path (a typed token still wins
      // the dimension); titles resolve, and duplicates could retarget.
      linksTo: parsed.filters.linksTo,
      linksToPath: parsed.filters.linksTo === null ? (filters.linkedTo?.path ?? null) : null,
      linkedFrom: parsed.filters.linkedFrom,
      linkedFromPath: parsed.filters.linkedFrom === null ? (filters.linkedBy?.path ?? null) : null,
      updatedAfterMs: laterBound(parsed.filters.updatedAfterMs, filters.updated?.afterMs ?? null),
      updatedBeforeMs: earlierBound(
        parsed.filters.updatedBeforeMs,
        filters.updated?.beforeMs ?? null,
      ),
    },
  }
  return merged
}

export const ALL_NOTES_SEARCH_LIMIT = 50

/**
 * How All Notes runs a composed query: free text is a ranked, capped search.
 * Without text the query is the list itself: uncapped (the screen
 * virtualizes), with each note's tags, and pinned first when `pinnedFirst`
 * asks for it. It holds only the non-daily notes, except that a tag filter or
 * the pinned filter also lists the daily notes that match.
 */
export function searchPlanFor(
  parsed: ParsedSearchQuery,
  pinnedFirst: boolean,
): FilteredSearchOptions {
  return parsed.text !== ''
    ? { limit: ALL_NOTES_SEARCH_LIMIT }
    : {
        limit: null,
        pinnedFirst,
        notesOnly: parsed.filters.tags.length === 0 && !parsed.filters.pinnedOnly,
        includeTags: true,
      }
}

/**
 * Resolve a custom range from the two date inputs (`''` = unbounded side).
 * The end date is inclusive: its bound is the start of the following day.
 * Returns null when both sides are empty.
 */
export function updatedRangeFilter(
  fromIso: string,
  toIso: string,
  dateFormat: DateFormat,
): UpdatedFilter | null {
  const from = fromIso === '' ? null : fromIso
  const to = toIso === '' ? null : toIso
  if (from === null && to === null) {
    return null
  }
  const dayLabel = (iso: string): string => formatMonthDay(iso, dateFormat)
  const label =
    from !== null && to !== null
      ? `${dayLabel(from)} – ${dayLabel(to)}`
      : from !== null
        ? `Since ${dayLabel(from)}`
        : // The empty-both case returned above, so `to` is set here.
          `Until ${dayLabel(to!)}`
  return {
    label,
    afterMs: from === null ? null : parseIsoDate(from).getTime(),
    beforeMs: to === null ? null : parseIsoDate(addDaysToIsoDate(to, 1)).getTime(),
  }
}
