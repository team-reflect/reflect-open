import type { ClockService, TimerHandle } from '../ports/clock-service.ts'
import type { ActivityPort } from '../ports/activity-port.ts'
import type { LoggerService } from '../ports/logger-service.ts'
import { errorMessage } from '../errors.ts'
import type { ICloudNativeService } from '../ipc/icloud-native-service.ts'
import type { Unlisten } from '../unlisten.ts'

/**
 * A resume fires `visibilitychange` and `focus` together in WKWebView, so
 * triggers inside this window collapse into one refresh. Keep in sync with
 * the git sync service's resume window.
 */
const RESUME_REFRESH_DEDUPE_MS = 1500

/**
 * The first wait between pending-count polls. Each poll is a full-graph walk
 * in Rust, so the wait doubles up to {@link PENDING_POLL_MAX_MS}.
 */
const PENDING_POLL_MS = 1000

const PENDING_POLL_MAX_MS = 4000

/**
 * Give up polling after this long; the metadata watch and the next resume
 * still cover stragglers (a large asset on a slow link, say).
 */
const PENDING_POLL_LIMIT_MS = 20_000

/**
 * The open iCloud graph one {@link ICloudDownloadService} keeps fresh.
 */
export interface ICloudDownloadServiceOptions {
  readonly root: string
  /**
   * Run the ordinary full index refresh (`GraphSessionService.refreshIndex`).
   */
  readonly refreshIndex: () => void
}

export interface ICloudDownloadServiceDeps {
  readonly icloudNative: ICloudNativeService
  readonly activity: ActivityPort
  readonly clock: ClockService
  readonly logger: LoggerService
}

/**
 * Keeps an iCloud-stored graph fresh while the mobile app is used (Plan 21).
 *
 * Mobile has no file watcher, and iOS downloads iCloud files only when asked.
 * The metadata-query watch nudges downloads while the app is open; this
 * service covers resumes, which the query can miss. On every resume it nudges
 * the pending downloads and re-runs the index reconcile. While placeholders
 * remain, it polls the pending *count* (never re-requesting) and reconciles
 * once they land.
 *
 * Downloads go notes-first: the nudge and the poll cover only note markdown.
 * The full-scope request (assets, recordings) fires once the note count
 * drains, so bulk bytes never compete with the first index pass.
 */
export interface ICloudDownloadService {
  /**
   * Nudge the pending note downloads once and start following resumes.
   */
  start(): void
  /**
   * Stop polling and listening; the service is unusable afterwards.
   */
  dispose(): void
}

class ICloudDownloadServiceImpl implements ICloudDownloadService {
  readonly #deps: ICloudDownloadServiceDeps
  readonly #options: ICloudDownloadServiceOptions
  readonly #disposers: Unlisten[] = []
  #disposed = false
  #lastRefreshAt = 0
  #retryTimer: TimerHandle | null = null

  readonly #onResume = (): void => {
    const now = this.#deps.clock.now()
    if (now - this.#lastRefreshAt < RESUME_REFRESH_DEDUPE_MS) {
      return
    }
    this.#lastRefreshAt = now
    void this.#refresh({ reconcile: true })
  }

  constructor(deps: ICloudDownloadServiceDeps, options: ICloudDownloadServiceOptions) {
    this.#deps = deps
    this.#options = options
  }

  start(): void {
    const { activity, clock } = this.#deps
    if (this.#disposed) {
      return
    }
    // The open already reconciled local files, so this pass only nudges
    // downloads. The poll or the live watch reconciles once something lands.
    this.#lastRefreshAt = clock.now()
    void this.#refresh({ reconcile: false })
    this.#disposers.push(
      activity.subscribeFocus(this.#onResume),
      activity.subscribeVisible(this.#onResume),
    )
  }

  dispose(): void {
    this.#disposed = true
    if (this.#retryTimer !== null) {
      this.#deps.clock.clearTimeout(this.#retryTimer)
    }
    for (const disposeOne of this.#disposers.splice(0)) {
      disposeOne()
    }
  }

  // Requested only after the note placeholders drain, so the bulk of the
  // bytes does not slow the first index pass. Fire-and-forget: assets are
  // not indexed, and the next resume retries a failed request.
  async #requestRemainingDownloads(): Promise<void> {
    const { icloudNative, logger } = this.#deps
    try {
      await icloudNative.downloadPending(this.#options.root, 'all')
    } catch (err: unknown) {
      logger.error('iCloud asset download request failed:', errorMessage(err))
    }
  }

  #pollPending(startedAt: number, attempt: number): void {
    const { clock } = this.#deps
    if (this.#retryTimer !== null) {
      return
    }
    const delayMs = Math.min(PENDING_POLL_MS * 2 ** attempt, PENDING_POLL_MAX_MS)
    this.#retryTimer = clock.setTimeout(() => void this.#checkPending(startedAt, attempt), delayMs)
  }

  async #checkPending(startedAt: number, attempt: number): Promise<void> {
    const { icloudNative, activity, clock, logger } = this.#deps
    const { root, refreshIndex } = this.#options
    this.#retryTimer = null
    if (this.#disposed) {
      return
    }
    if (activity.isHidden()) {
      // Stop walking the graph while hidden. The next resume restarts the
      // sequence; clearing the dedupe stamp makes even a quick hide and show count.
      this.#lastRefreshAt = 0
      return
    }
    let pending: number
    try {
      pending = await icloudNative.pendingCount(root, 'notes')
    } catch (err: unknown) {
      logger.error('iCloud pending poll failed:', errorMessage(err))
      if (!this.#disposed) {
        refreshIndex()
      }
      return
    }
    if (this.#disposed) {
      return
    }
    if (pending === 0) {
      // The notes landed: one reconcile picks up the batch, and the
      // deferred asset request may start.
      refreshIndex()
      await this.#requestRemainingDownloads()
      return
    }
    if (clock.now() - startedAt >= PENDING_POLL_LIMIT_MS) {
      // Index what landed. The asset request stays deferred behind the notes
      // still downloading; the next resume retries the sequence.
      refreshIndex()
      return
    }
    this.#pollPending(startedAt, attempt + 1)
  }

  async #refresh(refreshOptions: { reconcile: boolean }): Promise<void> {
    const { icloudNative, clock, logger } = this.#deps
    const { root, refreshIndex } = this.#options
    let pending = 0
    let nudged = false
    try {
      pending = await icloudNative.downloadPending(root, 'notes')
      nudged = true
    } catch (err) {
      // Best-effort: reconcile anyway, so already-downloaded changes still land.
      logger.error('iCloud download nudge failed:', errorMessage(err))
    }
    if (this.#disposed) {
      return
    }
    if (refreshOptions.reconcile) {
      refreshIndex()
    }
    if (pending > 0) {
      this.#pollPending(clock.now(), 0)
    } else if (nudged) {
      // Only a confirmed-empty note count starts the bulk, never a failed nudge.
      await this.#requestRemainingDownloads()
    }
  }
}

export function createICloudDownloadService(
  deps: ICloudDownloadServiceDeps,
  options: ICloudDownloadServiceOptions,
): ICloudDownloadService {
  return new ICloudDownloadServiceImpl(deps, options)
}
