import type { NoteRead } from '@reflect/types'
import type { NoteFileService } from '../graph/note-file-service.ts'
import { parseNote } from '../markdown/index.ts'
import type { IndexQueryService } from './index-query-service.ts'
import { pairMovesById, type DetectedMove } from './move-detection.ts'

/**
 * External-move detection. A rename Reflect did not perform leaves an indexed
 * row whose file vanished (an **orphan**) and an unindexed file that appeared
 * (an **arrival**). When an arrival carries an orphan's frontmatter id, the
 * pair is a move: the caller migrates the rows instead of delete and create,
 * so embedding vectors survive (re-embedding costs the user BYOK money).
 *
 * Detection is best-effort: a thrown error or a missed pair means "no move",
 * and plain delete and create always converges. See
 * `docs/readable-filenames.md` for the whole healing flow.
 */

/**
 * What {@link MoveHealing.detectExternalMoves} found.
 */
export interface ExternalMoveScan {
  /**
   * Orphan and arrival pairs whose frontmatter ids matched unambiguously.
   */
  moves: DetectedMove[]
  /**
   * Arrival notes read while pairing, keyed by path, so the caller's indexing
   * pass reads each file once.
   */
  notes: Map<string, NoteRead>
}

export interface MoveHealingDeps {
  readonly noteFile: NoteFileService
  readonly indexQuery: IndexQueryService
}

export interface MoveHealing {
  /**
   * Pair orphaned index rows with arrived files by frontmatter id. An
   * unreadable arrival or an ambiguous id ({@link pairMovesById}) never pairs.
   * An abort mid-scan returns no moves.
   */
  detectExternalMoves(
    orphanPaths: string[],
    arrivalPaths: string[],
    fileGeneration: number,
    options?: { signal?: AbortSignal | undefined },
  ): Promise<ExternalMoveScan>
}

class MoveHealingImpl implements MoveHealing {
  readonly #deps: MoveHealingDeps

  constructor(deps: MoveHealingDeps) {
    this.#deps = deps
  }

  async detectExternalMoves(
    orphanPaths: string[],
    arrivalPaths: string[],
    fileGeneration: number,
    options?: { signal?: AbortSignal | undefined },
  ): Promise<ExternalMoveScan> {
    const { noteFile, indexQuery } = this.#deps
    const notes = new Map<string, NoteRead>()
    if (orphanPaths.length === 0 || arrivalPaths.length === 0) {
      return { moves: [], notes }
    }
    const orphanIds = await indexQuery.getNoteIdsByPath(orphanPaths)
    const arrivalIds = new Map<string, string | null>()
    for (const path of arrivalPaths) {
      if (options?.signal?.aborted) {
        return { moves: [], notes }
      }
      try {
        const note = await noteFile.readWithHash(path, fileGeneration)
        notes.set(path, note)
        const parsed = parseNote({ path, source: note.content })
        arrivalIds.set(path, parsed.frontmatter.id ?? null)
      } catch {
        // An unreadable arrival cannot pair; the caller's plain path retries the read.
      }
    }
    return { moves: pairMovesById(orphanIds, arrivalIds), notes }
  }
}

export function createMoveHealing(deps: MoveHealingDeps): MoveHealing {
  return new MoveHealingImpl(deps)
}
