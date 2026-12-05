import { addDays, isIsoDate, parseIsoDate, startOfDay } from '@reflect/utils'
import type { MeetingAttendee } from '../contacts/meeting-service.ts'
import type { CalendarAttendee, CalendarEvent } from './calendar-service.ts'

/**
 * Display policy for the daily-note events panel. The Rust side reports events
 * verbatim. Mirrors Reflect Classic: declined meetings and all-day
 * placeholders (OOO banners, holidays) stay out of the daily note.
 */

export function isDeclinedByUser(event: CalendarEvent): boolean {
  return event.attendees.some(
    (attendee) => attendee.isCurrentUser && attendee.status === 'declined',
  )
}

/**
 * Calendar-blocking placeholders Reflect Classic filtered by name,
 * case-insensitively.
 */
const PLACEHOLDER_NAMES = new Set(['block', 'busy'])

/**
 * Reflect Classic's `isValidMeeting`.
 */
function isDisplayableEvent(event: CalendarEvent): boolean {
  const name = event.title.trim().toLowerCase()
  if (name === '' || PLACEHOLDER_NAMES.has(name)) {
    return false
  }
  return !event.allDay && !event.canceled && !isDeclinedByUser(event)
}

/**
 * Reflect Classic's display rules, in start order: drops all-day, canceled,
 * declined, and untitled events and busy-block placeholders. An event on two
 * enabled calendars shows once.
 */
export function displayEvents(events: CalendarEvent[]): CalendarEvent[] {
  const seen = new Set<string>()
  return events
    .filter((event) => {
      if (!isDisplayableEvent(event)) {
        return false
      }
      const key = `${event.id}:${event.startsAt}`
      if (seen.has(key)) {
        return false
      }
      seen.add(key)
      return true
    })
    .sort((first, second) => {
      return first.startsAt - second.startsAt || first.title.localeCompare(second.title)
    })
}

function isSuggestedAttendee(attendee: CalendarAttendee): boolean {
  return (
    attendee.isPerson &&
    !attendee.isCurrentUser &&
    attendee.status !== 'declined' &&
    attendee.name.trim() !== ''
  )
}

/**
 * Attendees to prefill the add-meeting dialog: human attendees who have not
 * declined, excluding the user, each with the invite email. Deduplicated
 * case-insensitively by name, in original order.
 */
export function defaultAttendees(event: CalendarEvent): MeetingAttendee[] {
  const seen = new Set<string>()
  const attendees: MeetingAttendee[] = []
  for (const attendee of event.attendees) {
    if (!isSuggestedAttendee(attendee)) {
      continue
    }
    const name = attendee.name.trim()
    const key = name.toLowerCase()
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    attendees.push(attendee.email === null ? { name } : { name, emails: [attendee.email] })
  }
  return attendees
}

/**
 * Epoch milliseconds from local midnight to the following midnight, in the
 * machine's zone. EventKit predicates work in absolute time.
 */
export function dayRange(date: string): { start: number; end: number } {
  if (!isIsoDate(date)) {
    throw new Error(`dayRange expects an ISO YYYY-MM-DD date, got: ${date}`)
  }
  const start = parseIsoDate(date)
  return { start: start.getTime(), end: startOfDay(addDays(start, 1)).getTime() }
}
