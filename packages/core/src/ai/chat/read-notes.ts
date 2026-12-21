import { z } from 'zod'
import { isAppError } from '../../errors.ts'
import { parseNote } from '../../markdown/extract.ts'
import { splitFrontmatter } from '../../markdown/frontmatter.ts'
import {
  isPrivateNoteError,
  type CloudNoteContent,
  type PrivacyService,
} from '../../privacy/privacy-service.ts'
import type { CloudSafe } from '../../privacy/cloud-safe.ts'

/**
 * The read_notes tool's executor (Plan 10): resolve a graph-relative note
 * path to its body and gate it for the provider.
 */

/**
 * Cap on returned note content, so one huge note cannot flood the context.
 */
export const MAX_NOTE_CONTENT_CHARS = 24_000

/**
 * Cap on notes one read_notes call returns. Each note is itself capped at
 * {@link MAX_NOTE_CONTENT_CHARS}, so this bounds a batch read to roughly the
 * per-turn token reserve. Keep the two in sync.
 */
export const MAX_READ_NOTES = 10

/**
 * One note in a {@link ReadNotesOutput}: its content, or a structured refusal or miss.
 */
export type ReadNoteResult =
  | { ok: true; note: CloudSafe<CloudNoteContent> }
  | { ok: false; path: string; error: string }

/**
 * The read_notes output: one {@link ReadNoteResult} per path read, in order.
 */
export interface ReadNotesOutput {
  notes: ReadNoteResult[]
  /**
   * Requested paths past {@link MAX_READ_NOTES}, not read.
   */
  skipped: string[]
}

export const readNotesInput = z.object({
  paths: z
    .array(z.string().min(1))
    .min(1)
    .describe(
      'Graph-relative note paths to read, e.g. ["notes/abc.md"] (from search_notes ' +
        `results). Reads the first ${MAX_READ_NOTES} and returns the rest in "skipped"; ` +
        'pass those in another call.',
    ),
})

export interface ReadNoteDeps {
  readNote: (path: string) => Promise<string>
  privacy: PrivacyService
}

/**
 * Build the per-note reader for read_notes: the body (frontmatter stripped,
 * capped), or a structured per-note miss/refusal so one bad path never fails
 * the batch. Content is minted CloudSafe only after the live private re-check.
 */
export function buildReadOneNote(deps: ReadNoteDeps) {
  return async function readOneNote(path: string): Promise<ReadNoteResult> {
    let source: string
    try {
      source = await deps.readNote(path)
    } catch (cause) {
      if (isAppError(cause) && cause.kind === 'notFound') {
        return { ok: false, path, error: 'No note exists at this path.' }
      }
      throw cause
    }
    const parsed = parseNote({ path, source })
    const { body } = splitFrontmatter(source)
    const truncated = body.length > MAX_NOTE_CONTENT_CHARS
    try {
      return {
        ok: true,
        note: deps.privacy.cloudSafeNoteContent({
          path,
          isPrivate: parsed.frontmatter.private,
          title: parsed.title,
          content: truncated ? body.slice(0, MAX_NOTE_CONTENT_CHARS) : body,
          truncated,
        }),
      }
    } catch (cause) {
      if (isPrivateNoteError(cause)) {
        return { ok: false, path, error: 'This note is marked private and cannot be read by AI.' }
      }
      throw cause
    }
  }
}
