/**
 * Snippet text for note list rows.
 */

const PREVIEW_MAX_LENGTH = 120

/**
 * `text.slice(0, maxLength)` that never ends on a lone UTF-16 high surrogate.
 * `JSON.stringify` keeps a lone surrogate as `\udXXX`, which the Rust index
 * writer's serde_json rejects, so the whole note would drop from the index.
 */
function sliceWithoutSplittingSurrogate(text: string, maxLength: number): string {
  const end = Math.min(maxLength, text.length)
  const lastCode = text.charCodeAt(end - 1)
  const isLoneHighSurrogate = lastCode >= 0xd800 && lastCode <= 0xdbff
  return text.slice(0, isLoneHighSurrogate ? end - 1 : end)
}

/**
 * A list-row preview of a note from the index's plain text: the
 * whitespace-collapsed text with a leading title dropped, because most notes
 * open with their own heading. The strip is whole-word, so `Health` stays on
 * `Healthy…`. Raw multi-line input is collapsed the same way.
 */
export function previewSnippet(
  text: string,
  title: string,
  maxLength = PREVIEW_MAX_LENGTH,
): string {
  const collapsed = text.replaceAll(/\s+/g, ' ').trim()
  const foldedTitle = title.replaceAll(/\s+/g, ' ').trim()
  let body = collapsed
  if (foldedTitle !== '') {
    if (body === foldedTitle) {
      body = ''
    } else if (body.startsWith(`${foldedTitle} `)) {
      body = body.slice(foldedTitle.length + 1)
    }
  }
  return body.length <= maxLength
    ? body
    : `${sliceWithoutSplittingSurrogate(body, maxLength).trimEnd()}…`
}
