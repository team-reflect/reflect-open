import { isDaily, isNotePath, parseDeepLink, type DeepLinkTarget } from '@reflect/core'
import { routeForPath, type Route } from './route.ts'

/**
 * Derive a route from a `reflect://` link synchronously, or null when only
 * the index can answer. Path-shaped note targets (what `deepLinkForRoute`
 * builds) resolve here. Id- and title-shaped targets fall back to the
 * intake's async resolution, so those windows show today until the index answers.
 */

export function initialRouteForDeepLink(link: string | null): Route | null {
  if (link === null) {
    return null
  }
  const parsed = parseDeepLink(link)
  if (parsed === null) {
    return null
  }
  if (parsed.kind === 'navigate') {
    return parsed.place.kind === 'search' ? null : parsed.place
  }
  if (parsed.kind === 'openNote' && (isNotePath(parsed.target) || isDaily(parsed.target))) {
    return routeForPath(parsed.target)
  }
  return null
}

/**
 * The route a resolved deep link navigates to, or null when it names none.
 * A search link names no route: it is an intent that the router hands to
 * {@link DeepLinkIo.search}.
 */
export function routeForDeepLinkTarget(target: DeepLinkTarget): Route | null {
  switch (target.kind) {
    case 'today':
    case 'tasks':
    case 'daily':
      return target
    case 'note':
      return routeForPath(target.path)
    case 'search':
    case 'capture':
    case 'none':
      return null
  }
}
