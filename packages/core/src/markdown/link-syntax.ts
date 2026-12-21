/**
 * The one source-level parser for inline `[text](href)` and `![alt](href)`
 * spans. Lezer locates the nodes; this decomposes their source text, so the
 * index and the editor agree on hrefs.
 */

/**
 * `[text](href)` / `![alt](href)`, tolerating a "title" suffix and <bracketed> href.
 */
const INLINE_LINK_RE =
  /^(!?)\[([^\]]*)\]\(\s*(<[^>]*>|\S+?)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)$/

/**
 * The decomposed parts of one inline link/image source span.
 */
export interface InlineLinkParts {
  isImage: boolean
  /**
   * Link text / image alt (may be empty).
   */
  text: string
  /**
   * The href with any `<…>` brackets removed.
   */
  href: string
}

/**
 * Decompose the source of an inline link or image node, or `null` when it is
 * not the inline form (e.g. a reference-style link).
 */
export function parseInlineLink(source: string): InlineLinkParts | null {
  const match = INLINE_LINK_RE.exec(source)
  if (!match) {
    return null
  }
  // All three groups are mandatory in INLINE_LINK_RE.
  return {
    isImage: match[1] === '!',
    text: match[2]!,
    href: match[3]!.replaceAll(/^<|>$/g, ''),
  }
}
