/**
 * Search-highlight plumbing for indexed snippets and query-matched titles.
 * Highlight boundaries use control-character markers so {@link parseHighlights}
 * never confuses user text for markup.
 */

/**
 * Marks the start and end of a highlighted match inside a snippet.
 */
export const HIGHLIGHT_START = '\u{1}'
export const HIGHLIGHT_END = '\u{2}'

/**
 * One run of display text, highlighted or plain.
 */
export interface HighlightSegment {
  text: string
  highlighted: boolean
}

/**
 * Remove common inline Markdown decoration from an FTS fragment while leaving
 * the private highlight markers intact. FTS returns a fragment rather than a
 * complete Markdown document, so this is deliberately a small display-only
 * cleanup instead of the full-body plain-text projection.
 */
export function displaySnippet(markdown: string): string {
  return markdown
    .replace(/(^|\n|…)[ \t]{0,3}#{1,6}[ \t]+/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)\n]*\)/g, '$1')
    .replace(/\[\[([^\]\n]+)\]\]/g, (_match, inner: string) => {
      const pipe = inner.indexOf('|')
      return pipe === -1 ? inner : inner.slice(pipe + 1)
    })
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    .replace(/==(?=\S)([\s\S]*?\S)==/g, '$1')
    .replace(/(^|[\s([{…])\*(?=\S)([^*\n]+?\S)\*(?=$|[\s)\].,!?;:])/g, '$1$2')
    .trim()
}

export function parseHighlights(snippet: string): HighlightSegment[] {
  const segments: HighlightSegment[] = []
  let rest = snippet
  let highlighted = false
  while (rest !== '') {
    // Alternate between looking for the opening and closing marker.
    const at = rest.indexOf(highlighted ? HIGHLIGHT_END : HIGHLIGHT_START)
    if (at === -1) {
      segments.push({ text: rest, highlighted })
      break
    }
    if (at > 0) {
      segments.push({ text: rest.slice(0, at), highlighted })
    }
    rest = rest.slice(at + 1)
    highlighted = !highlighted
  }
  return segments
}
