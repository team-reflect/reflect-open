import type { IcloudStatus, IcloudSweepOutcome } from '@reflect/types'
import type { MaybePromise } from '@reflect/utils'
import { z } from 'zod'
import type { LoggerService } from '../ports/logger-service.ts'
import { listenNow, type IpcBridgeService } from './ipc-service.ts'
import type { Unlisten } from '../unlisten.ts'

export type { IcloudStatus, IcloudSweepOutcome } from '@reflect/types'

/**
 * Which placeholders a pending-download call covers. `'notes'` is markdown
 * under the note directories. An open or resume requests it first, so asset
 * downloads do not compete with the first note sync. `'all'` is everything,
 * requested once the notes have drained.
 */
export type IcloudDownloadScope = 'notes' | 'all'

/**
 * How much of the graph a sweep checks for unresolved versions. `'full'`
 * checks every note and runs store housekeeping: the backstop (resume,
 * adoption baseline). `'candidates'` restricts the per-note version checks
 * to the paths the live metadata watch flags as conflicted (mobile); Rust
 * degrades it to a full check whenever the watch cannot answer completely.
 * `'ingested'` restricts them to the sweep's own `ingestedPaths`, for desktop's
 * arrival sweeps, where no metadata watch runs.
 */
export type IcloudSweepScope = 'full' | 'candidates' | 'ingested'

export interface IcloudScanOptions {
  /**
   * The open graph's generation. The scan is pinned to it.
   */
  generation: number
  /**
   * Notes with dirty open sessions; their conflicts defer to the next scan.
   */
  skipPaths?: string[] | undefined
  /**
   * External changes just applied cleanly. Their content becomes the new
   * shadow merge base. Never pass this device's own writes.
   */
  ingestedPaths?: string[] | undefined
  /**
   * Record a fill-only baseline (adoption): notes without a base snapshot
   * their current content. Safe to repeat: existing bases never move here.
   */
  recordBaseline?: boolean | undefined
  /**
   * Version-check coverage; defaults to `'full'` (the safe backstop).
   */
  scope?: IcloudSweepScope | undefined
}

/**
 * The Rust iCloud watch's conflict event (Plan 21 Phase 2).
 */
const ICLOUD_CONFLICTS_EVENT = 'icloud:conflicts'

/**
 * The Rust iCloud watch's install-failure event (Plan 21).
 */
const ICLOUD_WATCH_FAILED_EVENT = 'icloud:watch-failed'

const conflictsPayloadSchema = z.array(z.string())

/**
 * The native side of the iCloud Drive container (Plan 21).
 */
export interface ICloudNativeService {
  status(): MaybePromise<IcloudStatus>
  /**
   * Copy the open graph into the iCloud container and return the new root
   * (Plan 21 Phase 1 move-in). The copy is count+byte verified; the original
   * graph stays untouched at its old path as the recovery copy. The caller
   * re-opens the graph at the returned root and runs a baseline conflict scan.
   */
  adoptGraph(generation: number): MaybePromise<string>
  /**
   * Run an iCloud conflict sweep over the open graph (Plan 21 Phase 2).
   */
  conflictsScan(options: IcloudScanOptions): MaybePromise<IcloudSweepOutcome>
  /**
   * Start the iCloud metadata-query watch over `root` (Plan 21 Phase 2): its
   * snapshot diffs emit as `index:changed` batches and conflict paths reach
   * {@link subscribeConflicts}. Mobile only: desktop's `notify` watcher
   * already reports iCloud writes, and the query's container-wide gather is
   * what pinned `fileproviderd` there (issue #1180).
   */
  watchStart(root: string): MaybePromise<void>
  /**
   * Stop the active iCloud watch (graph switch). Idempotent.
   */
  watchStop(): MaybePromise<void>
  /**
   * Asks iCloud to download every not-yet-local file in `scope` under `root`,
   * returning how many placeholders were found. iOS does not pull container
   * files down eagerly; call this once per open/resume for iCloud graphs, then
   * poll {@link pendingCount} while the count stays above zero.
   */
  downloadPending(root: string, scope: IcloudDownloadScope): MaybePromise<number>
  /**
   * Counts the not-yet-local placeholders in `scope` under `root` without
   * requesting anything. It is the poll half of {@link downloadPending}, so a
   * poll tick does not re-request in-flight downloads.
   */
  pendingCount(root: string, scope: IcloudDownloadScope): MaybePromise<number>
  /**
   * The path of the first not-yet-local note under `root`.
   */
  firstPending(root: string): MaybePromise<string | null>
  /**
   * Requests iCloud downloads for specific graph-relative paths in the active
   * graph, for evicted notes whose index rows are missing or stale. Unlike
   * {@link downloadPending} this fetches only the content the index lacks, so
   * an OS-evicted graph is never re-downloaded wholesale. Returns how many
   * requests were issued.
   */
  requestDownloads(paths: readonly string[]): MaybePromise<number>
  /**
   * Subscribe to the iCloud watch's conflict signal: graph-relative paths the
   * metadata query currently reports as carrying unresolved conflict versions.
   * The signal is a *trigger*, not a state store: it may repeat paths across
   * batches. The subscriber debounces into a conflict sweep, which resolves
   * the conflicts.
   */
  subscribeConflicts(listener: (paths: string[]) => void): Unlisten
  /**
   * Subscribe to the watch's install-failure signal. {@link watchStart}
   * schedules its native install onto the main thread and returns before it
   * runs, so a failed `startQuery` arrives here instead of in the command's
   * result. On iOS the query is the sole live change source, so the subscriber
   * falls back to sweep-based freshness loudly.
   */
  subscribeWatchFailed(listener: () => void): Unlisten
}

export interface ICloudNativeServiceDeps {
  readonly ipc: IpcBridgeService
  readonly logger: LoggerService
}

class ICloudNativeServiceImpl implements ICloudNativeService {
  readonly #deps: ICloudNativeServiceDeps

  constructor(deps: ICloudNativeServiceDeps) {
    this.#deps = deps
  }

  status(): Promise<IcloudStatus> {
    return this.#deps.ipc.call('icloud_status', {})
  }

  adoptGraph(generation: number): Promise<string> {
    return this.#deps.ipc.call('icloud_adopt_graph', { generation })
  }

  conflictsScan(options: IcloudScanOptions): Promise<IcloudSweepOutcome> {
    return this.#deps.ipc.call('icloud_conflicts_scan', {
      generation: options.generation,
      skipPaths: options.skipPaths ?? [],
      ingestedPaths: options.ingestedPaths ?? [],
      recordBaseline: options.recordBaseline ?? false,
      scope: options.scope ?? 'full',
    })
  }

  async watchStart(root: string): Promise<void> {
    await this.#deps.ipc.call('icloud_watch_start', { root })
  }

  async watchStop(): Promise<void> {
    await this.#deps.ipc.call('icloud_watch_stop', {})
  }

  downloadPending(root: string, scope: IcloudDownloadScope): Promise<number> {
    return this.#deps.ipc.call('icloud_download_pending', { root, notesOnly: scope === 'notes' })
  }

  pendingCount(root: string, scope: IcloudDownloadScope): Promise<number> {
    return this.#deps.ipc.call('icloud_pending_count', { root, notesOnly: scope === 'notes' })
  }

  firstPending(root: string): Promise<string | null> {
    return this.#deps.ipc.call('icloud_first_pending', { root })
  }

  async requestDownloads(paths: readonly string[]): Promise<number> {
    if (paths.length === 0) {
      return 0
    }
    return await this.#deps.ipc.call('icloud_request_downloads', { paths })
  }

  subscribeConflicts(listener: (paths: string[]) => void): Unlisten {
    return this.#listen(ICLOUD_CONFLICTS_EVENT, (payload) => {
      const parsed = conflictsPayloadSchema.safeParse(payload)
      if (parsed.success) {
        listener(parsed.data)
      } else {
        // Contract drift between the Rust event and this schema. Log it, since
        // otherwise no sweep ever runs.
        this.#deps.logger.error(`invalid ${ICLOUD_CONFLICTS_EVENT} payload:`, parsed.error)
      }
    })
  }

  subscribeWatchFailed(listener: () => void): Unlisten {
    return this.#listen(ICLOUD_WATCH_FAILED_EVENT, () => {
      listener()
    })
  }

  #listen(event: string, handler: (payload: unknown) => void): Unlisten {
    const { ipc, logger } = this.#deps
    return listenNow(
      () => ipc.listen(event, handler),
      (cause) => {
        logger.error(`${event} listener failed:`, cause)
      },
    )
  }
}

export function createICloudNativeService(deps: ICloudNativeServiceDeps): ICloudNativeService {
  return new ICloudNativeServiceImpl(deps)
}
