/**
 * Title to filename slug: regular notes live at `notes/<slug>.md`, and this
 * module is the only author of that slug. Slugs are lowercase so that
 * case-insensitive filesystems (APFS, NTFS) and case-sensitive git agree.
 * Non-Latin scripts pass through untransliterated.
 *
 * The golden corpus in `slug.test.ts` freezes the rules: a change re-slugs
 * every title, so treat a corpus failure as a breaking change. See
 * `docs/readable-filenames.md`.
 */

/**
 * Windows reserved device names (case-insensitive, extension-less). A file
 * named `con.md` is uncreatable or hazardous on Windows, so these slugs get a
 * `-note` suffix.
 */
const WINDOWS_RESERVED = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
])

/**
 * Maximum slug length in code points. Filesystems cap basenames at 255 bytes,
 * and an astral-plane letter is 4 UTF-8 bytes, so 60 code points leave room
 * for `.md` and a collision suffix.
 */
const MAX_SLUG_CHARS = 60

/** Anything that isn't a letter, number, or separator is dropped outright. */
const STRIP_RE = /[^\p{L}\p{N}\s_-]+/gu
/** Separator runs (whitespace, `_`, `-`) collapse to a single `-`. */
const SEPARATOR_RE = /[\s_-]+/gu
const EDGE_DASHES_RE = /^-+|-+$/g

/**
 * Derive the filename slug for a note title. The result is never empty
 * (`untitled`), never a Windows reserved device name, and idempotent: a slug
 * slugs to itself.
 *
 * ```ts
 * slugForTitle('Meeting Notes')   // 'meeting-notes'
 * slugForTitle("Don't Panic!")    // 'dont-panic'
 * slugForTitle('日本語ノート')      // '日本語ノート'
 * slugForTitle('🎉🎉🎉')           // 'untitled'
 * slugForTitle('CON')             // 'con-note'
 * ```
 */
export function slugForTitle(title: string): string {
  const folded = title.normalize('NFC').toLowerCase()
  const dashed = folded
    .replaceAll(STRIP_RE, '')
    .replaceAll(SEPARATOR_RE, '-')
    .replaceAll(EDGE_DASHES_RE, '')
  // Cap on code points, then re-trim: the cut can land right after a dash.
  const capped = [...dashed].slice(0, MAX_SLUG_CHARS).join('').replaceAll(EDGE_DASHES_RE, '')
  if (capped === '') {
    return 'untitled'
  }
  if (WINDOWS_RESERVED.has(capped)) {
    return `${capped}-note`
  }
  return capped
}
