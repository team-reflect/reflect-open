/**
 * Typed product routes: app states, not page names. The note route carries
 * the graph-relative `path`, which is the note identity.
 */
import { returnNull } from '@ocavue/utils'
import { isIsoDate } from '@reflect/utils'
import {
  DEEP_LINK_SCHEME,
  dailyDeepLink,
  dailyPath,
  dateFromDailyPath,
  isDaily,
  noteDeepLink,
} from '@reflect/core'
import { z } from 'zod'

/**
 * Parses a route that was stored as JSON.
 */
export const routeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('today') }),
  z.object({ kind: z.literal('daily'), date: z.string() }),
  z.object({ kind: z.literal('note'), path: z.string() }),
  // `pinned` (desktop's Pinned tab) is set only when on, so the default
  // route keeps its two fields.
  z.object({
    kind: z.literal('allNotes'),
    tag: z.string().nullable(),
    pinned: z.literal(true).optional(),
  }),
  z.object({ kind: z.literal('tasks') }),
  // `conversationId` names the conversation the entry shows; `null` (the
  // Chat button, ⌘J) stands for the conversation the chat session has open.
  z.object({ kind: z.literal('chat'), conversationId: z.string().nullable().default(null) }),
  // `graphs` (the graph switcher) and `licenses` (Open Source Licenses) are
  // mobile sub-screens of Settings. Desktop renders every page as the
  // settings screen: its graph switcher lives in the sidebar footer and its
  // licenses in a dialog.
  z.object({ kind: z.literal('settings'), page: z.enum(['main', 'graphs', 'licenses']) }),
])

export type Route = z.infer<typeof routeSchema>

/**
 * The tab of the desktop All Notes screen that an `allNotes` route shows.
 */
export type AllNotesTab =
  | { kind: 'all'; tag?: undefined }
  | { kind: 'pinned'; tag?: undefined }
  | { kind: 'tag'; tag: string }

/**
 * A tag wins over `pinned`, so a route shows one tab.
 */
export function allNotesTabForRoute(route: RouteOf<'allNotes'>): AllNotesTab {
  if (route.tag !== null) {
    return { kind: 'tag', tag: route.tag }
  }
  return route.pinned === true ? { kind: 'pinned' } : { kind: 'all' }
}

export function routeForAllNotesTab(tab: AllNotesTab): Route {
  return tab.kind === 'pinned'
    ? { kind: 'allNotes', tag: null, pinned: true }
    : { kind: 'allNotes', tag: tab.tag ?? null }
}

/**
 * Parses a section that was stored as JSON.
 */
export const sectionSchema = z.enum(['daily', 'all', 'tasks', 'chat'])

/**
 * A top-level area of the app. Every history entry belongs to one section.
 */
export type Section = z.infer<typeof sectionSchema>

type RouteOf<K extends Route['kind']> = Extract<Route, { kind: K }>

/**
 * What the navigation layers need to know about one route kind.
 */
export interface RouteMeta<R extends Route> {
  /**
   * The section whose root screen the route shows, or `null` for a screen
   * that opens over the current section (a note, the settings screens).
   */
  readonly section: Section | null
  /**
   * The scroll surface that every entry of this kind shares, whose position
   * a section return restores, or `null` for per-entry scroll only. Today
   * and dated daily routes share one stream; the All list (any tag) and the
   * Tasks list have one each.
   */
  readonly scrollSurface: string | null
  /**
   * The screen under the route when no history is below it, where its Back
   * lands too.
   */
  readonly parent: (route: R) => Route
  /**
   * The deep link that addresses the route, or `null` for an in-app surface
   * that the deep-link grammar does not name.
   */
  readonly deepLink: (route: R) => string | null
}

const today = (): Route => ({ kind: 'today' })

export const ROUTE_META: { readonly [K in Route['kind']]: RouteMeta<RouteOf<K>> } = {
  today: {
    section: 'daily',
    scrollSurface: 'daily',
    parent: today,
    deepLink: () => `${DEEP_LINK_SCHEME}://today`,
  },
  daily: {
    section: 'daily',
    scrollSurface: 'daily',
    parent: today,
    deepLink: (route) => dailyDeepLink(route.date),
  },
  note: {
    section: null,
    scrollSurface: null,
    parent: today,
    deepLink: (route) => noteDeepLink(route.path),
  },
  allNotes: { section: 'all', scrollSurface: 'allNotes', parent: today, deepLink: returnNull },
  tasks: {
    section: 'tasks',
    scrollSurface: 'tasks',
    parent: today,
    deepLink: () => `${DEEP_LINK_SCHEME}://tasks`,
  },
  chat: { section: 'chat', scrollSurface: null, parent: today, deepLink: returnNull },
  settings: {
    section: null,
    scrollSurface: null,
    parent: (route) => {
      return route.page === 'main' ? { kind: 'today' } : { kind: 'settings', page: 'main' }
    },
    deepLink: returnNull,
  },
}

/**
 * The metadata of `route`'s kind, typed for `route`.
 */
export function routeMeta<R extends Route>(route: R): RouteMeta<R> {
  return ROUTE_META[route.kind] as unknown as RouteMeta<R>
}

/**
 * The section whose root screen `route` shows, or `null` for a route that
 * opens over the current section (a note, the settings screens).
 */
export function rootSectionForRoute(route: Route): Section | null {
  return ROUTE_META[route.kind].section
}

/**
 * A route that addresses one concrete note, including a dated daily note.
 */
export type NoteRoute = Extract<Route, { kind: 'daily' | 'note' }>

/**
 * Structural route equality. Every route is a flat object of primitives.
 */
export function routesEqual(a: Route, b: Route): boolean {
  const aFields = Object.entries(a)
  return (
    aFields.length === Object.keys(b).length &&
    aFields.every(([key, value]) => (b as Record<string, unknown>)[key] === value)
  )
}

/**
 * The route a resolved note path navigates to: a real-calendar daily date opens
 * the daily view. Anything else opens as a plain note, including a `daily/…`
 * file with an impossible date (e.g. `2026-02-31`) that `dailyPath` rejects.
 */
export function routeForPath(path: string): NoteRoute {
  const date = isDaily(path) ? dateFromDailyPath(path) : null
  return date !== null && isIsoDate(date) ? { kind: 'daily', date } : { kind: 'note', path }
}

/**
 * The daily date a route is anchored on: `today` for the `today` route, the
 * route's own date for `daily/:date`, and null for any other route.
 */
function dailyDateForRoute(route: Route, today: string): string | null {
  switch (route.kind) {
    case 'today':
      return today
    case 'daily':
      return route.date
    default:
      return null
  }
}

/**
 * The daily date the user is *effectively* working on: the day focused in the
 * daily stream when there is one, otherwise the route's own daily date. Null
 * when the route isn't a daily view, where the focused day is irrelevant.
 *
 * The stream keeps a single `daily/:date` route as focus moves between days, so
 * the focused day, not the routed one, is the target. Keeping this precedence
 * in one place stops the context sidebar and note-scoped commands from disagreeing.
 */
export function effectiveDailyDate(
  route: Route,
  today: string,
  focusedDailyDate: string | null,
): string | null {
  const routed = dailyDateForRoute(route, today)
  return routed === null ? null : (focusedDailyDate ?? routed)
}

/**
 * The note file a route is editing: a note route's path, a daily route's file
 * (today's for the `today` route), and null for screens that edit no note.
 */
export function notePathForRoute(route: Route, today: string): string | null {
  if (route.kind === 'note') {
    return route.path
  }
  const daily = dailyDateForRoute(route, today)
  return daily === null ? null : dailyPath(daily)
}

/**
 * The note file the user is currently working in. Daily views resolve through
 * the focused stream day; all other routes use their directly addressed note.
 * This is the shared target for note-scoped commands and transient note chrome
 * such as Find, so neither can drift to a different virtualized day.
 */
export function focusedNotePathForRoute(
  route: Route,
  today: string,
  focusedDailyDate: string | null,
): string | null {
  const daily = effectiveDailyDate(route, today, focusedDailyDate)
  return daily !== null ? dailyPath(daily) : notePathForRoute(route, today)
}

/**
 * The invariant the router maintains on every entry: a `daily` route never
 * carries an impossible calendar date (`dailyPath` throws on one downstream).
 * A malformed date collapses to the `today` route, so views can trust
 * `route.date` without re-validating it.

 */
export function normalizeRoute(route: Route): Route {
  return route.kind === 'daily' && !isIsoDate(route.date) ? { kind: 'today' } : route
}
