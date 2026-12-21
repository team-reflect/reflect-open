import type { GraphRole } from '../graph/graph-session.ts'
import type { ActivityPort } from '../ports/activity-port.ts'
import type { NetworkService } from '../ipc/network-service.ts'
import type { ScreenService } from '../ipc/screen-service.ts'
import type { LoggerService } from '../ports/logger-service.ts'
import type { StorageService } from '../ports/storage-service.ts'
import type { GraphSessionState } from '../graph/graph-session-service.ts'
import type { IndexLifecycleService } from '../indexing/index-lifecycle-service.ts'
import { deriveStore, WritableStore, type Store } from '../store.ts'
import type { Unlisten } from '../unlisten.ts'
import type { Settings } from '../settings/schema.ts'
import type { SettingsService } from '../settings/settings-service.ts'
import type { EmbeddingIndexService } from './embedding-index-service.ts'
import type { EmbeddingRuntimeService, EmbedStatus } from './embedding-runtime-service.ts'
import type { RetrievalHit, RetrievalService } from './retrieval-service.ts'

/**
 * Where the opt-in lived before it moved into the settings document.
 */
const LEGACY_ENABLED_KEY = 'reflect.semantic.enabled'

const SIMILAR_NOTES_LIMIT = 6

/**
 * How far the first backfill of a follow got: notes visited of all notes.
 */
export interface EmbeddingProgress {
  readonly done: number
  readonly total: number
}

/**
 * The open graph as {@link SemanticSearchService} reads it.
 */
export type SemanticSearchGraphSource = Store<Pick<GraphSessionState, 'graph' | 'indexGeneration'>>

/**
 * The user-facing side of the optional local semantic search. The model
 * downloads from the network, so it is **opt-in**: the `semanticSearchEnabled`
 * setting is the persisted opt-in. Later launches load from the local cache.
 *
 * From its creation the service also re-embeds after each requested index
 * rebuild (`source: 'rebuild'`), because `index_clear` wipes the embedding
 * tables too. The rebuild request stays in flight, with the screen kept on,
 * until that backfill ends.
 */
export interface SemanticSearchService {
  /**
   * Keep embeddings in sync with the open graph until the returned function
   * is called. Three jobs:
   *
   * - load the model whenever `semanticSearchEnabled` is on and the runtime is
   *   `uninitialized`. A model that needs a download on an expensive connection
   *   waits (see {@link SemanticSearchService.waitingForNetwork}). A `failed`
   *   load is not retried here, so a broken download does not loop: recovery
   *   is {@link SemanticSearchService.retryFailedModel};
   * - run one backfill per follow once `ready`; it reads only the notes
   *   that changed since an earlier backfill of the same graph and model;
   * - follow the index: changed notes re-embed, deleted notes drop vectors.
   *
   * Backfill and follow work need the runtime `ready` *and* the setting on:
   * disabling pauses embedding work at once (the loaded model idles), and
   * re-enabling catches up through the follow's backfill. Main window only:
   * every window sees the same watcher stream, so a second one would
   * duplicate every write.
   *
   * With `unloadWhenHidden`, a hidden app counts as disabled, and it unloads
   * a `ready` model: iOS does not let a background app use the GPU, and a
   * background app that holds less memory is killed later. A resume starts a
   * new follow, whose backfills read only the notes changed while hidden.
   * While the first backfill of a follow runs, the screen stays on, so it
   * does not lock itself and hide the app midway.
   *
   * Starting also carries the opt-in over from where it lived before the
   * settings document (`localStorage`), once, so those users keep semantic
   * search across the move.
   */
  start(): Unlisten
  /**
   * Load (downloading if needed) the model. Resolves with the outcome.
   */
  ensureModel(): Promise<EmbedStatus>
  /**
   * Re-kick a `failed` model load; a no-op for every other status. A started
   * service loads only an `uninitialized` runtime, so a retry after a failure
   * needs this explicit call.
   */
  retryFailedModel(): Promise<void>
  /**
   * The semantic neighbors of the note at `path` ("Similar notes"), at most
   * `SIMILAR_NOTES_LIMIT`. A costly read (see `RetrievalService.relatedNotes`):
   * callers own their refresh cadence.
   */
  similarNotes(path: string): Promise<RetrievalHit[]>
  /**
   * The progress of the current follow's first backfill, `null` while no
   * follow runs and until that backfill embeds a note.
   */
  readonly progress: Store<EmbeddingProgress | null>
  /**
   * Semantic search is on, but the model needs a download and the connection
   * is expensive. The load starts on a free connection, or after
   * {@link allowExpensiveDownload}.
   */
  readonly waitingForNetwork: Store<boolean>
  /**
   * Whether a model load now downloads the model over an expensive connection
   * that the user has not allowed.
   */
  needsDownloadConsent(): Promise<boolean>
  /**
   * Allow the model download over an expensive connection until the app
   * quits.
   */
  allowExpensiveDownload(): void
  /**
   * Stop re-embedding after index rebuilds. The service is unusable afterwards.
   */
  dispose(): void
}

export interface SemanticSearchServiceDeps {
  readonly embeddingRuntime: EmbeddingRuntimeService
  readonly embeddingIndex: EmbeddingIndexService
  readonly retrieval: RetrievalService
  readonly settings: SettingsService
  readonly storage: StorageService
  readonly role: GraphRole
  readonly indexLifecycle: IndexLifecycleService
  readonly graphSession: SemanticSearchGraphSource
  readonly activity: ActivityPort
  readonly network: NetworkService
  readonly screen: ScreenService
  /**
   * Stop embedding and unload the model while the app is hidden.
   */
  readonly unloadWhenHidden: boolean
  readonly logger: LoggerService
}

function selectSemanticSearchEnabled(settings: Settings): boolean {
  return settings.semanticSearchEnabled
}

class SemanticSearchServiceImpl implements SemanticSearchService {
  readonly #deps: SemanticSearchServiceDeps
  readonly #stopFollowingRebuilds: () => void
  readonly #mainWindow: boolean
  readonly #progress = new WritableStore<EmbeddingProgress | null>(null)
  readonly progress: Store<EmbeddingProgress | null> = this.#progress
  readonly #waitingForNetwork = new WritableStore(false)
  readonly waitingForNetwork: Store<boolean> = this.#waitingForNetwork
  readonly #expensiveAllowed = new WritableStore(false)

  constructor(deps: SemanticSearchServiceDeps) {
    this.#deps = deps
    this.#mainWindow = deps.role === 'main'
    const { embeddingRuntime, embeddingIndex, indexLifecycle, screen } = deps
    this.#stopFollowingRebuilds = indexLifecycle.onReconciled(
      async ({ generation, fileGeneration, source }) => {
        if (source !== 'rebuild') {
          return
        }
        if (deps.unloadWhenHidden && deps.activity.isHidden()) {
          return
        }
        const embed = await embeddingRuntime.status()
        if (embed.status === 'ready') {
          const releaseScreen = screen.keepAwake()
          try {
            await embeddingIndex.backfill({ generation, fileGeneration, modelId: embed.model })
          } finally {
            releaseScreen()
          }
        }
      },
    )
  }

  start(): Unlisten {
    const {
      embeddingRuntime,
      embeddingIndex,
      settings,
      graphSession,
      activity,
      network,
      screen,
      logger,
    } = this.#deps
    if (this.#consumeLegacyOptIn()) {
      settings.update({ semanticSearchEnabled: true })
    }

    let stopped = false
    // What each reaction last ran for: a reaction reruns only when its own
    // inputs change, not on every notification of every source.
    let loadGate: string | null = null
    let followed: string | null = null
    let stopFollowing: Unlisten | null = null
    // Identifies the current follow, so a stopped follow's late progress is dropped.
    let followId = 0
    let releaseScreen: Unlisten | null = null

    const syncScreenHold = (): void => {
      const progress = this.#progress.get()
      const indexing = progress !== null && progress.done < progress.total
      if (indexing && releaseScreen === null) {
        releaseScreen = screen.keepAwake()
      } else if (!indexing && releaseScreen !== null) {
        releaseScreen()
        releaseScreen = null
      }
    }

    const react = (): void => {
      if (stopped) {
        return
      }
      const hidden = this.#deps.unloadWhenHidden && activity.isHidden()
      const enabled = settings.get().semanticSearchEnabled && this.#mainWindow && !hidden
      const status = embeddingRuntime.get()

      const nextLoadGate = `${enabled} ${hidden} ${status.status} ${network.expensive.get()} ${this.#expensiveAllowed.get()}`
      if (nextLoadGate !== loadGate) {
        loadGate = nextLoadGate
        if (!enabled || status.status !== 'uninitialized') {
          this.#waitingForNetwork.set(false)
        }
        if (enabled && status.status === 'uninitialized') {
          this.#load()
        } else if (hidden && status.status === 'ready') {
          embeddingRuntime.unload().catch((cause: unknown) => {
            logger.warn('failed to unload the embedding model', cause)
          })
        }
      }

      // embed_note_chunks is gated on the INDEX session generation, not the
      // file-write generation in GraphInfo: the counters are independent.
      const { graph, indexGeneration: generation } = graphSession.get()
      const target =
        enabled && status.status === 'ready' && generation !== null && graph !== null
          ? {
              generation,
              fileGeneration: graph.generation,
              modelId: status.model,
              root: graph.root,
            }
          : null
      const next = target === null ? null : JSON.stringify(target)
      if (next !== followed) {
        // `enabled` is part of the gate so a mid-session disable tears the
        // follow down: its queued work skips and its subscription drops.
        followed = next
        stopFollowing?.()
        this.#progress.set(null)
        const id = ++followId
        stopFollowing =
          target === null
            ? null
            : embeddingIndex.follow({
                generation: target.generation,
                fileGeneration: target.fileGeneration,
                modelId: target.modelId,
                // A pass that re-embeds no note stays silent.
                onProgress: (visited, total, working) => {
                  if (id === followId && working) {
                    this.#progress.set({ done: visited, total })
                  }
                },
              })
      }
    }

    const unlisteners = [
      deriveStore(settings, selectSemanticSearchEnabled).subscribe(react),
      embeddingRuntime.subscribe(react),
      graphSession.subscribe(react),
      activity.subscribeHidden(react),
      network.expensive.subscribe(react),
      this.#expensiveAllowed.subscribe(react),
      this.#progress.subscribe(syncScreenHold),
      network.watch(),
      activity.subscribeVisible(() => {
        react()
        if (this.#deps.unloadWhenHidden) {
          // Corrects a status that a missed event or a late IPC response left stale.
          embeddingRuntime.status().catch((cause: unknown) => {
            logger.warn('failed to poll the embedding runtime status', cause)
          })
        }
      }),
    ]
    // A later start reads the last status the runtime observed; the first one polls.
    embeddingRuntime.status().catch((cause: unknown) => {
      logger.warn('failed to poll the embedding runtime status', cause)
    })
    react()

    return () => {
      stopped = true
      stopFollowing?.()
      stopFollowing = null
      followId++
      // Before the unlisten, so `syncScreenHold` sees the cleared progress.
      this.#progress.set(null)
      for (const unlisten of unlisteners) {
        unlisten()
      }
    }
  }

  async ensureModel(): Promise<EmbedStatus> {
    const { embeddingRuntime } = this.#deps
    try {
      return await embeddingRuntime.awaitTerminalStatus(await embeddingRuntime.ensure())
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      return { status: 'failed', message }
    }
  }

  async needsDownloadConsent(): Promise<boolean> {
    const { embeddingRuntime, network } = this.#deps
    const status = embeddingRuntime.get().status
    if (status === 'ready' || status === 'loading') {
      return false
    }
    const downloaded = await embeddingRuntime.modelDownloaded()
    return !downloaded && network.expensive.get() !== false && !this.#expensiveAllowed.get()
  }

  allowExpensiveDownload(): void {
    this.#expensiveAllowed.set(true)
  }

  async retryFailedModel(): Promise<void> {
    await this.#deps.embeddingRuntime.retry()
  }

  similarNotes(path: string): Promise<RetrievalHit[]> {
    return this.#deps.retrieval.relatedNotes(path, SIMILAR_NOTES_LIMIT)
  }

  dispose(): void {
    this.#stopFollowingRebuilds()
  }

  // Loads the model, or waits when that downloads it over an expensive connection.
  // An unknown connection loads nothing: the load runs again once the shell answers.
  #load(): void {
    const expensive = this.#deps.network.expensive.get()
    if (expensive === null && !this.#expensiveAllowed.get()) {
      return
    }
    if (expensive === true && !this.#expensiveAllowed.get()) {
      void this.#loadUnlessDownload()
    } else {
      this.#waitingForNetwork.set(false)
      void this.ensureModel()
    }
  }

  async #loadUnlessDownload(): Promise<void> {
    const { embeddingRuntime, settings, logger } = this.#deps
    let consent: boolean
    try {
      consent = await this.needsDownloadConsent()
    } catch (cause) {
      logger.warn('failed to check the embedding model file', cause)
      consent = false
    }
    if (
      !settings.get().semanticSearchEnabled ||
      embeddingRuntime.get().status !== 'uninitialized'
    ) {
      return
    }
    this.#waitingForNetwork.set(consent)
    if (!consent) {
      await this.ensureModel()
    }
  }

  /**
   * Read and clear the pre-settings localStorage opt-in. Returns true once
   * for a user who enabled semantic search before the flag moved into settings.
   */
  #consumeLegacyOptIn(): boolean {
    const local = this.#deps.storage.local
    const enabled = local.get(LEGACY_ENABLED_KEY) === 'true'
    local.set(LEGACY_ENABLED_KEY, null)
    return enabled
  }
}

export function createSemanticSearchService(
  deps: SemanticSearchServiceDeps,
): SemanticSearchService {
  return new SemanticSearchServiceImpl(deps)
}
