/**
 * How old a file's mtime must be before an mtime match may skip the read.
 * Local write echoes stamp rows with `Date.now()`, so two saves landing in
 * the same millisecond could otherwise read as "unchanged"; anything still
 * changing settles within seconds, after which a matching mtime is safe.
 */
export const MTIME_TRUST_AGE_MS = 5_000

/**
 * Whether a pass may skip reading this file because the indexed row matches
 * its on-disk mtime. Hashes stay the authority for content changes: providers
 * rewrite mtimes, and a new mtime with identical content still skips the write
 * via the hash. A missing or fresh mtime means "read it".
 */
export function matchesTrustedMtime(
  storedMtime: number | undefined,
  fileMtime: number | undefined,
  now: number,
): boolean {
  return (
    storedMtime !== undefined &&
    fileMtime !== undefined &&
    storedMtime === fileMtime &&
    now - fileMtime >= MTIME_TRUST_AGE_MS
  )
}
