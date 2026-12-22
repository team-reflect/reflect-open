import type { EventName } from '@reflect/types'
import { z } from 'zod'
import type { LoggerService } from '../ports/logger-service.ts'
import type { IndexStoreService } from '../indexing/index-store-service.ts'
import { listenNow, type IpcBridgeService } from '../ipc/ipc-service.ts'
import type { Unlisten } from '../unlisten.ts'
import type { NoteSessionService } from './note-session-types.ts'

/**
 * Event name the Rust move commands emit after their rows commit.
 */
export const NOTE_MOVED_EVENT = 'note:moved' satisfies EventName

const noteMovedSchema = z.object({ from: z.string(), to: z.string() })

/**
 * Hears a landed note move (graph-relative `from` → `to` paths).
 */
export type NoteMovedListener = (from: string, to: string) => void

/**
 * In-memory state keyed by note path.
 */
export interface NotePathState {
  /**
   * Carry what `from` holds to `to`.
   */
  movePath(from: string, to: string): void
}

export interface NoteMoveServiceDeps {
  readonly ipc: IpcBridgeService
  readonly indexStore: IndexStoreService
  readonly noteSessions: NoteSessionService
  /**
   * Every path-keyed state, the sessions aside, that follows a landed move.
   */
  readonly pathStates: readonly NotePathState[]
  readonly logger: LoggerService
}

/**
 * Note file moves (`docs/readable-filenames.md`): the move itself, and the
 * fan-out that tells the rest of the app a note now lives somewhere else.
 */
export interface NoteMoveService {
  /**
   * Move a note's file + projection, carrying its session along. Ordering is
   * the mechanism: flush, move the session (so any later save writes the
   * *new* path), then move file + index rows in one Rust transaction. A
   * failure (an occupied destination included, which Rust always refuses)
   * moves the session back, then rethrows. On success every subscriber hears
   * about it.
   *
   * Retarget-before-move is deliberate. A save that races the move lands at
   * the destination, and a refused move leaves at worst an orphan copy that
   * shares the note's id. Retargeting after the move would instead resurrect
   * the *old* path holding the newest bytes while the index points at the new one.
   */
  moveNote(from: string, to: string, generation: number): Promise<void>
  /**
   * Follow a move the index healed by id: an external rename (Finder,
   * Obsidian, a sync pull) already relocated the file, and the
   * reconcile/watcher moved the rows to match. Carry the note's session to
   * the new path and announce, exactly as for an in-app rename. No flush and
   * no compensation: the move already happened. Without this, the session's
   * next save would resurrect the dead path.
   */
  followHealedMove(from: string, to: string): void
  onMoved(listener: NoteMovedListener): Unlisten
  /**
   * Follow the Rust-side "note rows moved" broadcast (`note:moved`), emitted
   * after a rename lands (`note_move_indexed`) or an external move is healed
   * by id (`index_move`), with {@link NoteMoveService.followHealedMove}, so a
   * secondary window with the note open retargets its session too. The origin
   * window also followed in-process; the echo is idempotent.
   */
  followNativeMoves(): Unlisten
}

class NoteMoveServiceImpl implements NoteMoveService {
  readonly #deps: NoteMoveServiceDeps
  readonly #listeners = new Set<NoteMovedListener>()

  constructor(deps: NoteMoveServiceDeps) {
    this.#deps = deps
  }

  async moveNote(from: string, to: string, generation: number): Promise<void> {
    const { indexStore, noteSessions } = this.#deps
    const current = await noteSessions.currentSessionFor(from)
    await current?.flush()
    const owner = noteSessions.moveSession(from, to)
    try {
      await indexStore.moveIndexed(from, to, generation)
    } catch (cause) {
      if (owner !== null && noteSessions.existingSessionFor(to) === owner) {
        noteSessions.moveSession(to, from)
      }
      throw cause
    }
    this.#movePathStates(from, to)
    this.#emitMoved(from, to)
  }

  followHealedMove(from: string, to: string): void {
    const { noteSessions } = this.#deps
    noteSessions.moveSession(from, to)
    // The file moved outside the app, so its text may have changed too.
    noteSessions.invalidate(to)
    this.#movePathStates(from, to)
    this.#emitMoved(from, to)
  }

  onMoved(listener: NoteMovedListener): Unlisten {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  followNativeMoves(): Unlisten {
    const { ipc, logger } = this.#deps
    return listenNow(
      () => {
        return ipc.listen(NOTE_MOVED_EVENT, (payload) => {
          const parsed = noteMovedSchema.safeParse(payload)
          if (parsed.success) {
            this.followHealedMove(parsed.data.from, parsed.data.to)
          } else {
            // Logged as an error: a dropped move leaves an open editor writing
            // to a dead path.
            logger.error('invalid note:moved payload:', parsed.error)
          }
        })
      },
      (cause) => {
        logger.warn(`failed to listen for "${NOTE_MOVED_EVENT}"`, cause)
      },
    )
  }

  #movePathStates(from: string, to: string): void {
    for (const state of this.#deps.pathStates) {
      try {
        state.movePath(from, to)
      } catch (cause) {
        this.#deps.logger.error('note path state failed to follow a move:', cause)
      }
    }
  }

  /**
   * Announce a landed move to every subscriber. Listeners are isolated: a
   * throwing subscriber must not get reported as a failed move, because the
   * move already landed.
   */
  #emitMoved(from: string, to: string): void {
    for (const listener of this.#listeners) {
      try {
        listener(from, to)
      } catch (cause) {
        this.#deps.logger.error('note-moved listener failed:', cause)
      }
    }
  }
}

export function createNoteMoveService(deps: NoteMoveServiceDeps): NoteMoveService {
  return new NoteMoveServiceImpl(deps)
}
