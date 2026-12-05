import { routeMeta, type Route } from './route.ts'

/**
 * The write side of the deep-link codec: every URL this module emits parses
 * back to the same meaning through `deep-link-parse.ts` (pinned by the round-trip
 * tests).
 */

/**
 * The deep link addressing a route, or null for screens the grammar
 * deliberately doesn't name (all-notes, chat, settings: in-app surfaces, not
 * addresses). Note routes are path-shaped here; `noteDeepLink` builds the id
 * form, which survives renames.

 */
export function deepLinkForRoute(route: Route): string | null {
  return routeMeta(route).deepLink(route)
}
