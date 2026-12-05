/**
 * Gist-publishing content helpers. The indexer recomputes the hash on every
 * re-index, so publish time and index time share this one definition.
 */

/**
 * Hash of a note body as published to a gist, compared against the
 * frontmatter `gist.hash` to derive `gist_stale`. Staleness compares content,
 * because publishing writes the `gist` frontmatter block and bumps the mtime.
 *
 * FNV-1a over UTF-8, two 32-bit passes with different seeds. It is synchronous
 * because the index projection is sync, and not cryptographic because it only
 * detects the user's own edits.
 */
export function gistBodyHash(body: string): string {
  const bytes = new TextEncoder().encode(body)
  return fnv1a32(bytes, 0x811c9dc5) + fnv1a32(bytes, 0x811c9dc5 ^ 0x5bd1e995)
}

function fnv1a32(bytes: Uint8Array, seed: number): string {
  let hash = seed >>> 0
  for (const byte of bytes) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * The gist filename for a note title: `<title>.md`, so the gist renders as
 * markdown. Path separators fold to dashes, and an empty title falls back to
 * `Untitled`.
 */
export function gistFilename(title: string): string {
  const safe = title.replaceAll(/[/\\]/g, '-').trim()
  return `${safe === '' ? 'Untitled' : safe}.md`
}
