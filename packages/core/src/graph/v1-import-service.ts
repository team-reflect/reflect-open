import type { NoteMoveService } from '../documents/note-move-service.ts'
import type { ClockService } from '../ports/clock-service.ts'
import type { LoggerService } from '../ports/logger-service.ts'
import { errorMessage } from '../errors.ts'
import type { FileChangeService } from '../indexing/file-change-service.ts'
import { listenNow, type IpcBridgeService } from '../ipc/ipc-service.ts'
import { WritableStore, type Store } from '../store.ts'
import type { Unlisten } from '../unlisten.ts'
import type { GraphSessionService } from './graph-session-service.ts'
import {
  graphImportProgressSchema,
  type GraphImportProgress,
  type GraphImportSummary,
} from './schemas.ts'

/**
 * Event name the running import emits {@link GraphImportProgress} ticks on.
 */
export const IMPORT_PROGRESS_EVENT = 'import:progress'

/**
 * Where the Reflect Classic import stands. `idle.incomplete` is the summary of
 * the last finished import when attachments are missing from it.
 * `running.progress` is null until the first native progress tick (the export
 * is being read); `cancelling` means the
 * user asked to stop and the native side is winding down.
 */
export type V1ImportState =
  | { phase: 'idle'; incomplete: GraphImportSummary | null }
  | { phase: 'running'; progress: GraphImportProgress | null; cancelling: boolean }
  | { phase: 'done'; summary: GraphImportSummary }
  | { phase: 'failed'; message: string }

/**
 * The Reflect Classic import of one graph workspace. Reflect Classic exports already use
 * Reflect Open's graph-folder layout; Rust extracts safe entries under the
 * active graph root without ever replacing an existing file (identical files
 * skip, conflicting notes rename, conflicting daily notes merge). Attachments
 * the notes link to on Firebase Storage or Reflect's asset CDN are downloaded
 * into `assets/` and the links rewritten, so an import can take a while on
 * attachment-heavy graphs. Members are function properties so surfaces can
 * pass them around unbound.
 */
export interface V1ImportService extends Store<V1ImportState> {
  /**
   * Kick off an import of the chosen `.zip` or unzipped folder; ignored while
   * one runs and while no graph is open.
   */
  start(exportPath: string): void
  /**
   * Import the same export as the finished (done/failed) import again. What is
   * already in the graph is skipped, and missing attachments are filled in.
   */
  retry(): void
  /**
   * Ask the running import to stop. The import aborts only before its write
   * phase, so nothing lands in the graph; later, it finishes.
   */
  cancel(): void
  /**
   * Clear a finished (done/failed) import back to idle.
   */
  dismiss(): void
  /**
   * Go from idle back to the done state of the last import that missed
   * attachments; ignored without one.
   */
  showIncomplete(): void
  /**
   * The workspace that shows this import is up. The returned function tells
   * the service it went away: a running import is cancelled and its result
   * dropped.
   */
  attach(): Unlisten
}

export interface V1ImportServiceDeps {
  readonly ipc: IpcBridgeService
  readonly fileChanges: FileChangeService
  readonly graphSession: GraphSessionService
  readonly noteMove: NoteMoveService
  readonly clock: ClockService
  readonly logger: LoggerService
}

/**
 * A finished import with missing attachments, and the export to retry it from.
 */
interface IncompleteImport {
  exportPath: string
  summary: GraphImportSummary
}

class V1ImportServiceImpl implements V1ImportService {
  readonly #deps: V1ImportServiceDeps
  readonly #state = new WritableStore<V1ImportState>({ phase: 'idle', incomplete: null })
  readonly get = this.#state.get
  readonly subscribe = this.#state.subscribe
  #running = false
  /**
   * The export of the import the state is about, for {@link retry}.
   */
  #exportPath: string | null = null
  #incomplete: IncompleteImport | null = null
  #cancelRequested = false
  // When the workspace goes away mid-import (graph switch, app teardown),
  // nobody can show the result, so the work stops too. `attached` also gates
  // the completion bookkeeping: cancellation aborts only before the write
  // phase, so a near-finished import can still resolve after the workspace
  // left, and its own-write echoes must not land on another open graph.
  #attached = true

  constructor(deps: V1ImportServiceDeps) {
    this.#deps = deps
  }

  start(exportPath: string): void {
    const { ipc, graphSession } = this.#deps
    const startedFor = graphSession.get().graph
    if (this.#running || startedFor === null) {
      return
    }
    this.#running = true
    this.#cancelRequested = false
    this.#exportPath = exportPath
    this.#state.set({ phase: 'running', progress: null, cancelling: false })
    const unlisten = this.#subscribeProgress((progress) => {
      const state = this.#state.get()
      if (state.phase === 'running') {
        this.#state.set({ ...state, progress })
      }
    })
    void (async () => {
      try {
        const summary = await ipc.call('graph_import_reflect_v1', {
          path: exportPath,
          generation: startedFor.generation,
        })
        const current = graphSession.get().graph
        if (
          this.#attached &&
          current !== null &&
          current.root === startedFor.root &&
          current.generation === startedFor.generation
        ) {
          this.#markOwnWrites(summary)
          graphSession.refreshIndex()
          this.#incomplete = summary.notesMissingAssets.length > 0 ? { exportPath, summary } : null
          this.#state.set({ phase: 'done', summary })
        } else {
          this.#setIdle()
        }
      } catch (caught: unknown) {
        // A rejection after the user hit Cancel is the cancellation itself,
        // not a failure worth surfacing.
        if (this.#cancelRequested) {
          this.#setIdle()
        } else {
          this.#state.set({ phase: 'failed', message: errorMessage(caught) })
        }
      } finally {
        this.#running = false
        unlisten()
      }
    })()
  }

  retry(): void {
    const { phase } = this.#state.get()
    if ((phase === 'done' || phase === 'failed') && this.#exportPath !== null) {
      this.start(this.#exportPath)
    }
  }

  cancel(): void {
    if (!this.#running || this.#cancelRequested) {
      return
    }
    this.#cancelRequested = true
    const state = this.#state.get()
    if (state.phase === 'running') {
      this.#state.set({ ...state, cancelling: true })
    }
    void this.#cancelNative()
  }

  dismiss(): void {
    if (this.#state.get().phase !== 'running') {
      this.#setIdle()
    }
  }

  showIncomplete(): void {
    if (this.#state.get().phase === 'idle' && this.#incomplete !== null) {
      this.#exportPath = this.#incomplete.exportPath
      this.#state.set({ phase: 'done', summary: this.#incomplete.summary })
    }
  }

  attach(): Unlisten {
    this.#attached = true
    const unlistenMoved = this.#deps.noteMove.onMoved((from, to) => {
      this.#followMove(from, to)
    })
    return () => {
      this.#attached = false
      unlistenMoved()
      if (this.#running) {
        void this.#cancelNative()
      }
    }
  }

  #setIdle(): void {
    this.#state.set({ phase: 'idle', incomplete: this.#incomplete?.summary ?? null })
  }

  /**
   * Keep the notes with missing attachments openable: retitling a note moves
   * its file.
   */
  #followMove(from: string, to: string): void {
    const incomplete = this.#incomplete
    if (incomplete === null) {
      return
    }
    const { notesMissingAssets } = incomplete.summary
    if (!notesMissingAssets.some((note) => note.path === from)) {
      return
    }
    const summary = {
      ...incomplete.summary,
      notesMissingAssets: notesMissingAssets.map((note) => {
        return note.path === from ? { ...note, path: to } : note
      }),
    }
    this.#incomplete = { ...incomplete, summary }
    const state = this.#state.get()
    if (state.phase === 'idle') {
      this.#setIdle()
    } else if (state.phase === 'done') {
      this.#state.set({ phase: 'done', summary })
    }
  }

  #subscribeProgress(handler: (progress: GraphImportProgress) => void): Unlisten {
    const { ipc, logger } = this.#deps
    return listenNow(
      () => {
        return ipc.listen(IMPORT_PROGRESS_EVENT, (payload) => {
          const parsed = graphImportProgressSchema.safeParse(payload)
          if (parsed.success) {
            handler(parsed.data)
          } else {
            logger.error('invalid import:progress payload:', parsed.error)
          }
        })
      },
      (cause) => {
        logger.warn(`failed to listen for "${IMPORT_PROGRESS_EVENT}"`, cause)
      },
    )
  }

  /**
   * Cancel the running import (a no-op when none runs); the pending import call rejects.
   * Never rejects: a failure is logged and the import runs on.
   */
  async #cancelNative(): Promise<void> {
    try {
      await this.#deps.ipc.call('graph_import_cancel', {})
    } catch (cause) {
      this.#deps.logger.warn('cancelling the import failed:', cause)
    }
  }

  /**
   * Mark the imported files as this device's writes. Only after the imported
   * graph is confirmed to be the active graph still: these paths are
   * graph-relative and the own-write channel is scoped to the currently
   * running iCloud controller.
   */
  #markOwnWrites(summary: GraphImportSummary): void {
    const { clock, fileChanges } = this.#deps
    const modifiedMs = clock.now()
    for (const changedPath of summary.changedPaths) {
      fileChanges.reportOwnWrite([{ path: changedPath, kind: 'upsert', modifiedMs }])
    }
  }
}

export function createV1ImportService(deps: V1ImportServiceDeps): V1ImportService {
  return new V1ImportServiceImpl(deps)
}
