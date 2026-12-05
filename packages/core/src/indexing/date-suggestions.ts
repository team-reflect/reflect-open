/**
 * Synthesises daily-note targets from a fuzzy query the way the original
 * Reflect did. It reads the query four ways at once: relative offsets
 * ("3 days ago"), natural-language dates ("next friday"), typed calendar dates
 * ("12/25"), and month-name dates ("December 2nd"). Then it merges them by
 * resolved day. See `docs/reflect-classic-backlink-menu.md`.
 *
 * Pure: `today` is an injected ISO *local* date, and the calendar arithmetic
 * in `@reflect/utils` works in UTC, so DST never skips or repeats a day. The
 * `phrase` is `null` for a bare ISO query.
 */

import {
  addDaysToIsoDate,
  addMonthsToIsoDate,
  isIsoDate,
  getIsoDateFromParts,
  getYearMonth,
  getYearMonthStart,
  getWeekday,
  getYear,
} from '@reflect/utils'
import { getUserWeekStart, type WeekStartDay } from '../settings/schema.ts'
import type { DateSuggestion, DateSuggestionContext } from './date-suggestion-types.ts'
import { monthNameSuggestions } from './date-suggestions-months.ts'

/**
 * At most this many date suggestions survive into the menu.
 */
const MAX_RESULTS = 3
/**
 * Relative offsets beyond this many years from today are treated as nonsense.
 */
const MAX_RELATIVE_YEARS = 15
/**
 * Natural-language phrases need at least this many typed characters to appear.
 */
const MIN_PHRASE_CHARS = 3

/**
 * Is `iso` within {@link MAX_RELATIVE_YEARS} of `today`? ISO strings sort chronologically.
 */
function withinRelativeLimit(iso: string, today: string): boolean {
  return (
    iso >= addMonthsToIsoDate(today, -12 * MAX_RELATIVE_YEARS) &&
    iso <= addMonthsToIsoDate(today, 12 * MAX_RELATIVE_YEARS)
  )
}

function titleCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

// --- Relative offsets ("3 days ago", "2 weeks from now", "1") ---

type Unit = 'day' | 'week' | 'month' | 'year'
const UNITS: readonly Unit[] = ['day', 'week', 'month', 'year']
type Direction = 'future' | 'past'
const DIRECTIONS: readonly Direction[] = ['future', 'past']

const SPELLED_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
}

function extractNumber(tokens: readonly string[]): number | null {
  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      return Number(token)
    }
    const spelled = SPELLED_NUMBERS[token]
    if (spelled !== undefined) {
      return spelled
    }
  }
  return null
}

function extractUnit(tokens: readonly string[]): Unit | null {
  for (const token of tokens) {
    const unit = UNITS.find(
      (candidate) => candidate.startsWith(token) || `${candidate}s`.startsWith(token),
    )
    if (unit !== undefined) {
      return unit
    }
  }
  return null
}

function extractDirection(tokens: readonly string[]): Direction | null {
  const hasPast = tokens.includes('ago')
  const hasFuture = tokens.some((token) => {
    return (
      token === 'from' ||
      token === 'now' ||
      token === 'later' ||
      token === 'in' ||
      token === 'hence'
    )
  })
  if (hasPast && !hasFuture) {
    return 'past'
  }
  if (hasFuture && !hasPast) {
    return 'future'
  }
  return null
}

function shiftByUnit(today: string, unit: Unit, amount: number): string {
  switch (unit) {
    case 'day':
      return addDaysToIsoDate(today, amount)
    case 'week':
      return addDaysToIsoDate(today, amount * 7)
    case 'month':
      return addMonthsToIsoDate(today, amount)
    case 'year':
      return addMonthsToIsoDate(today, amount * 12)
  }
}

function relativeSuggestions(
  tokens: readonly string[],
  context: DateSuggestionContext,
): DateSuggestion[] {
  const amount = extractNumber(tokens)
  if (amount === null) {
    return []
  }
  // Even in days, a larger amount is past the limit, and it can overflow `Date`.
  if (amount > MAX_RELATIVE_YEARS * 366) {
    return []
  }
  const unitFilter = extractUnit(tokens)
  const directionFilter = extractDirection(tokens)
  // A bare number ("1") offers offsets in every unit. Otherwise a unit or
  // direction word must anchor the query, so "december 2" never becomes
  // "2 days from now".
  const isBareNumber = tokens.length === 1
  if (!isBareNumber && unitFilter === null && directionFilter === null) {
    return []
  }
  const results: DateSuggestion[] = []
  for (const direction of DIRECTIONS) {
    if (directionFilter !== null && direction !== directionFilter) {
      continue
    }
    for (const unit of UNITS) {
      if (unitFilter !== null && unit !== unitFilter) {
        continue
      }
      const date = shiftByUnit(context.today, unit, direction === 'future' ? amount : -amount)
      if (!withinRelativeLimit(date, context.today)) {
        continue
      }
      const plural = amount === 1 ? '' : 's'
      const phrase =
        direction === 'future'
          ? `${amount} ${unit}${plural} from now`
          : `${amount} ${unit}${plural} ago`
      results.push({ date, phrase })
    }
  }
  return results
}

// --- Natural-language phrases ("tomorrow", "next friday", "this week") ---

type Modifier = 'this' | 'next' | 'last'
const MODIFIERS: readonly Modifier[] = ['this', 'next', 'last']

// Weekdays in display order (Monday first), with their JS `getDay` index.
const WEEKDAYS: readonly { word: string; dow: number }[] = [
  { word: 'monday', dow: 1 },
  { word: 'tuesday', dow: 2 },
  { word: 'wednesday', dow: 3 },
  { word: 'thursday', dow: 4 },
  { word: 'friday', dow: 5 },
  { word: 'saturday', dow: 6 },
  { word: 'sunday', dow: 0 },
]

/**
 * The smallest date on or after `today` whose weekday is `target` (today counts).
 */
function upcomingWeekday(today: string, target: number): string {
  return addDaysToIsoDate(today, (target - getWeekday(today) + 7) % 7)
}

/**
 * The weekend anchor of `today`'s week: its Saturday. For Saturday-start weeks
 * that Saturday is the week's first day and the weekend (Friday and Saturday
 * in Saturday-first locales) closes the week instead, so the week's Friday is
 * the anchor.
 */
function weekendOf(today: string, weekStartDay: WeekStartDay): string {
  const weekendDow = weekStartDay === 'saturday' ? 5 : 6
  const weekStart = getUserWeekStart(today, weekStartDay)
  return addDaysToIsoDate(weekStart, (weekendDow - getWeekday(weekStart) + 7) % 7)
}

function resolveWeekday(today: string, target: number, modifier: Modifier): string {
  const upcoming = upcomingWeekday(today, target)
  if (modifier === 'this') {
    return upcoming
  }
  return addDaysToIsoDate(upcoming, modifier === 'next' ? 7 : -7)
}

function resolveFromAnchor(anchor: string, modifier: Modifier, stepDays: number): string {
  if (modifier === 'this') {
    return anchor
  }
  return addDaysToIsoDate(anchor, modifier === 'next' ? stepDays : -stepDays)
}

interface NlUnit {
  /**
   * The unit word a single-token query prefix-matches ("monday", "week", "month").
   */
  word: string
  display: string
  /**
   * Sort weight within a modifier: weekdays before week, weekend, and month.
   */
  order: number
  resolve: (context: DateSuggestionContext, modifier: Modifier) => string
}

const NL_UNITS: readonly NlUnit[] = [
  ...WEEKDAYS.map(({ word, dow }, index): NlUnit => ({
    word,
    display: titleCase(word),
    order: index,
    resolve: (context, modifier) => resolveWeekday(context.today, dow, modifier),
  })),
  {
    word: 'week',
    display: 'Week',
    order: 7,
    resolve: (context, modifier) => {
      return resolveFromAnchor(getUserWeekStart(context.today, context.weekStartDay), modifier, 7)
    },
  },
  {
    word: 'weekend',
    display: 'Weekend',
    order: 8,
    resolve: (context, modifier) => {
      return resolveFromAnchor(weekendOf(context.today, context.weekStartDay), modifier, 7)
    },
  },
  {
    word: 'month',
    display: 'Month',
    order: 9,
    resolve: (context, modifier) => {
      const first = getYearMonthStart(getYearMonth(context.today))
      return modifier === 'this' ? first : addMonthsToIsoDate(first, modifier === 'next' ? 1 : -1)
    },
  },
]

interface NlCandidate {
  phrase: string
  date: string
  modifier: Modifier | null
  unitWord: string
  sort: number
}

/**
 * Does the query match this phrase? A one-token query prefix-matches the unit
 * word (`mon` → *…Monday*, `yest` → *Yesterday*); a two-token query matches the
 * modifier then the unit (`next fri` → *Next Friday*).
 */
function phraseMatches(
  tokens: readonly string[],
  modifier: Modifier | null,
  unitWord: string,
): boolean {
  const [first, second] = tokens
  if (tokens.length === 1 && first !== undefined) {
    return unitWord.startsWith(first)
  }
  if (tokens.length === 2 && first !== undefined && second !== undefined) {
    return modifier !== null && modifier.startsWith(first) && unitWord.startsWith(second)
  }
  return false
}

function naturalLanguageSuggestions(
  query: string,
  tokens: readonly string[],
  context: DateSuggestionContext,
): DateSuggestion[] {
  if (query.length < MIN_PHRASE_CHARS) {
    return []
  }
  const candidates: NlCandidate[] = [
    { phrase: 'Today', date: context.today, modifier: null, unitWord: 'today', sort: 0 },
    {
      phrase: 'Yesterday',
      date: addDaysToIsoDate(context.today, -1),
      modifier: null,
      unitWord: 'yesterday',
      sort: 1,
    },
    {
      phrase: 'Tomorrow',
      date: addDaysToIsoDate(context.today, 1),
      modifier: null,
      unitWord: 'tomorrow',
      sort: 2,
    },
  ]
  for (const [modifierIndex, modifier] of MODIFIERS.entries()) {
    for (const unit of NL_UNITS) {
      candidates.push({
        phrase: `${titleCase(modifier)} ${unit.display}`,
        date: unit.resolve(context, modifier),
        modifier,
        unitWord: unit.word,
        // Sort by unit first (so `mon` yields the Mondays before Months), then
        // by modifier. The offset keeps standalone words first.
        sort: 10 + unit.order * MODIFIERS.length + modifierIndex,
      })
    }
  }
  return candidates
    .filter((candidate) => phraseMatches(tokens, candidate.modifier, candidate.unitWord))
    .sort((left, right) => left.sort - right.sort)
    .map((candidate) => ({ date: candidate.date, phrase: candidate.phrase }))
}

// --- Typed calendar dates ("2026-06-19", "12/25", "23/2/2023") ---

function typedDateSuggestions(
  lower: string,
  rawQuery: string,
  context: DateSuggestionContext,
): DateSuggestion[] {
  if (isIsoDate(lower)) {
    return [{ date: lower, phrase: null }]
  }
  if (!lower.includes('/')) {
    return []
  }
  const parts = lower.split('/').map((part) => part.trim())
  if (parts.length < 2 || parts.length > 3 || !parts.every((part) => /^\d+$/.test(part))) {
    return []
  }
  const [firstPart, secondPart, yearPart] = parts
  if (firstPart === undefined || secondPart === undefined) {
    return []
  }
  // An explicit year has four digits: "12/25/23" resolves to nothing, because
  // a two-digit year has no known century.
  if (yearPart !== undefined && yearPart.length !== 4) {
    return []
  }
  const first = Number(firstPart)
  const second = Number(secondPart)
  const year = yearPart !== undefined ? Number(yearPart) : getYear(context.today)
  // The preferred reading follows the date-format setting; ISO display keeps
  // the M/D reading. The swapped reading appears only for bare shorthand,
  // where "12/10" is ambiguous.
  const readings =
    context.dateFormat === 'dmy'
      ? [
          { day: first, month: second },
          { day: second, month: first },
        ]
      : [
          { month: first, day: second },
          { month: second, day: first },
        ]
  const allowSwap = yearPart === undefined
  const seen = new Set<string>()
  const results: DateSuggestion[] = []
  for (const [index, reading] of readings.entries()) {
    if (index === 1 && !allowSwap) {
      continue
    }
    const iso = getIsoDateFromParts(year, reading.month, reading.day)
    if (iso === null || seen.has(iso)) {
      continue
    }
    seen.add(iso)
    results.push({ date: iso, phrase: rawQuery })
  }
  return results
}

/**
 * Up to {@link MAX_RESULTS} daily-note targets for `query`, one per resolved
 * day. The most specific phrasing wins.
 */
export function generateDateSuggestions(
  query: string,
  context: DateSuggestionContext,
): DateSuggestion[] {
  const trimmed = query.trim()
  if (trimmed === '') {
    return []
  }
  const lower = trimmed.toLowerCase()
  const tokens = lower.split(/\s+/).filter(Boolean)

  const collected: DateSuggestion[] = [
    ...typedDateSuggestions(lower, trimmed, context),
    ...monthNameSuggestions(lower, tokens, trimmed, context),
    ...relativeSuggestions(tokens, context),
    ...naturalLanguageSuggestions(lower, tokens, context),
  ]

  const seen = new Set<string>()
  const result: DateSuggestion[] = []
  for (const suggestion of collected) {
    if (seen.has(suggestion.date)) {
      continue
    }
    seen.add(suggestion.date)
    result.push(suggestion)
    if (result.length >= MAX_RESULTS) {
      break
    }
  }
  return result
}
