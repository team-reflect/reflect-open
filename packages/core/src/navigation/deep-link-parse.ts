import { isIsoDate, safeParseUrl } from '@reflect/utils'
import type { TextCaptureKind } from '../capture/capture-envelope.ts'
import { DEEP_LINK_SCHEME, DEEP_LINK_TEXT_MAX_LENGTH, type DeepLink } from './deep-link.ts'

/**
 * Parse a `reflect://` URL into a {@link DeepLink}, or null for anything the
 * grammar does not name. A URL is untrusted input, so an unknown verb, a
 * malformed date, an over-long payload, or stray path segments all reject
 * instead of a best-effort guess.
 */
export function parseDeepLink(raw: string): DeepLink | null {
  const url = safeParseUrl(raw)
  if (url === null || url.protocol !== `${DEEP_LINK_SCHEME}:`) {
    return null
  }
  // The verb is the URL's host (`reflect://today`). The WHATWG parser does not
  // fold an opaque host on a non-special scheme, so lower-case it here.
  const argument = decodedPathRemainder(url)
  if (argument === null) {
    return null
  }
  switch (url.host.toLowerCase()) {
    case 'today':
      return argument === '' ? { kind: 'navigate', place: { kind: 'today' } } : null
    case 'tasks':
      return argument === '' ? { kind: 'navigate', place: { kind: 'tasks' } } : null
    case 'daily':
      return isIsoDate(argument)
        ? { kind: 'navigate', place: { kind: 'daily', date: argument } }
        : null
    case 'search': {
      const query = url.searchParams.get('q')
      return query !== null && argument === ''
        ? { kind: 'navigate', place: { kind: 'search', query } }
        : null
    }
    case 'note':
      return argument === '' ? null : { kind: 'openNote', target: argument }
    case 'append':
      return captureLink('append', url, argument)
    case 'checkbox':
      return captureLink('checkbox', url, argument)
    case 'task':
      return captureLink('task', url, argument)
    default:
      return null
  }
}

/**
 * Whether an href uses the app's `reflect:` scheme. In-app links with it
 * dispatch through the deep-link pipeline instead of the OS opener (the
 * opener capability denies the scheme, dev builds do not register it, and
 * another installed flavor could claim the round-trip). Scheme-only: true
 * does not promise {@link parseDeepLink} accepts the URL.
 */
export function isDeepLinkUrl(href: string): boolean {
  return safeParseUrl(href)?.protocol === `${DEEP_LINK_SCHEME}:`
}

/**
 * The percent-decoded path after the verb: `''` when absent, null when the
 * encoding is malformed. Raw slashes stay, so a hand-written
 * `reflect://note/notes/foo.md` addresses the same note as the encoded form.
 */
function decodedPathRemainder(url: URL): string | null {
  const remainder = url.pathname.replace(/^\//, '')
  try {
    return decodeURIComponent(remainder)
  } catch {
    return null
  }
}

/**
 * A write link's payload: the `text` query parameter, collapsed to one line.
 * A capture becomes exactly one daily-note line, so a URL cannot smuggle
 * extra markdown blocks (headings, frontmatter fences) into the graph.
 */
function captureLink(capture: TextCaptureKind, url: URL, argument: string): DeepLink | null {
  if (argument !== '') {
    return null
  }
  const text = url.searchParams.get('text')?.replaceAll(/\s+/g, ' ').trim() ?? ''
  if (text === '' || text.length > DEEP_LINK_TEXT_MAX_LENGTH) {
    return null
  }
  return { kind: 'capture', capture, text }
}
