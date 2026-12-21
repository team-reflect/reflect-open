import type { DateFormat, WeekStartDay } from '../settings/schema.ts'

/**
 * One synthesised daily-note target: the resolved day plus its menu label.
 */
export interface DateSuggestion {
  /**
   * The resolved daily-note date, ISO `YYYY-MM-DD`.
   */
  date: string
  /**
   * The menu label, such as "3 days ago". `null` for a bare ISO query.
   */
  phrase: string | null
}

/**
 * The local clock and display preferences the date generator reads.
 */
export interface DateSuggestionContext {
  /**
   * Today's local calendar date, ISO `YYYY-MM-DD`.
   */
  today: string
  /**
   * Reading order for ambiguous typed slash-dates (`mdy` → M/D, `dmy` → D/M).
   * `iso` has no slash-date order, so it keeps the default M/D reading.
   */
  dateFormat: DateFormat
  /**
   * The day that "this/next/last week" (and weekend) anchor to.
   */
  weekStartDay: WeekStartDay
}
