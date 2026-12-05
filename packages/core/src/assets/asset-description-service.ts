import type { AiCredentialService } from '../ai/ai-credential-service.ts'
import { base64ByteLength, base64ToUtf8, sha256Hex } from '@reflect/utils'
import type { AiProviderConfigService } from '../ai/ai-provider-config-service.ts'
import {
  isAssetDescriptionRejected,
  type AssetDescriberService,
} from '../ai/asset-describer-service.ts'
import type {
  BackgroundReconciler,
  BackgroundReconcilerFactory,
} from '../reconcile/background-reconciler.ts'
import type { ClockService } from '../ports/clock-service.ts'
import type { GraphSession, GraphSessionSource } from '../graph/graph-session.ts'
import type { LoggerService } from '../ports/logger-service.ts'
import type { ProgressPort } from '../ports/progress-port.ts'
import { isSilentStop, type ReconcileStop } from '../reconcile/reconcile.ts'
import { errorMessage, isAppError, toAppError } from '../errors.ts'
import type { AssetStoreService } from '../graph/asset-store-service.ts'
import type { NoteFileService, WritableNoteFileService } from '../graph/note-file-service.ts'
import { ASSETS_DIR, descriptionPathFor, isNotePath } from '../graph/paths.ts'
import type { FileMeta } from '../graph/schemas.ts'
import type { IndexLifecycleService } from '../indexing/index-lifecycle-service.ts'
import type { Unlisten } from '../unlisten.ts'
import { parseNote } from '../markdown/extract.ts'
import type { AiProviderConfig } from '../settings/schema.ts'
import {
  assetTypeFor,
  buildDescriptionSource,
  isEligibleAssetPath,
  readManagedDescription,
  type ManagedDescription,
} from './asset-description-helpers.ts'
import type { AssetPrivacyService } from './asset-privacy-service.ts'
import { returnNull } from '@ocavue/utils'

/**
 * Largest source sent to a provider. Bigger assets are skipped.
 */
const MAX_ASSET_BYTES = 20 * 1024 * 1024

export type AssetDescriptionMode = 'incremental' | 'backfill'

export interface ReconcileAssetDescriptionsInput {
  /**
   * `GraphInfo.generation`. Pins every read and write to the issuing graph.
   */
  generation: number
  /**
   * `incremental` processes `changed`; `backfill` enumerates every asset.
   */
  mode: AssetDescriptionMode
  /**
   * Incremental only: the eligible asset paths the watcher reported changed.
   */
  changed?: readonly string[]
  /**
   * Abort gate, checked between assets and after each slow await.
   */
  isStale?: () => boolean
  /**
   * Backfill progress: `(processed, total)` after each handled asset.
   */
  onProgress?: (processed: number, total: number) => void
}

export interface ReconcileAssetDescriptionsOutcome {
  /**
   * Eligible assets this pass considered.
   */
  pending: number
  described: number
  /**
   * A managed description already matched the source hash.
   */
  skippedUpToDate: number
  /**
   * Referenced by no public note. Also counts assets that vanished mid-pass.
   */
  skippedUnreferenced: number
  /**
   * Referenced by a private note (the hard block).
   */
  skippedPrivate: number
  /**
   * An existing description is user-authored and is never overwritten.
   */
  skippedUserAuthored: number
  skippedOversize: number
  /**
   * Permanent provider refusals. No description is written.
   */
  refused: number
  /**
   * Asset paths that got a description this pass. Their referencing notes
   * need a re-index to make the new text searchable.
   */
  describedAssetPaths: string[]
  /**
   * Why the pass ended early, or `null` when every asset was handled.
   */
  stopped: ReconcileStop | null
}

type AssetSkipReason =
  | 'up-to-date'
  | 'unreferenced'
  | 'private'
  | 'user-authored'
  | 'oversize'
  | 'gone'

/**
 * Per-asset result. `stop` ends the whole pass, everything else is a tally.
 */
type AssetStep =
  | { kind: 'described' }
  | { kind: 'skipped'; reason: AssetSkipReason }
  | { kind: 'refused' }
  | { kind: 'stop'; stopped: ReconcileStop }

interface AssetTally {
  described: number
  skippedUpToDate: number
  skippedUnreferenced: number
  skippedPrivate: number
  skippedUserAuthored: number
  skippedOversize: number
  refused: number
}

/**
 * `gone` (the asset vanished since it was observed, or an ineligible path
 * slipped in) counts as unreferenced: nothing was read, hashed, or sent.
 */
const SKIP_COUNTER: Readonly<Record<AssetSkipReason, keyof AssetTally>> = {
  'up-to-date': 'skippedUpToDate',
  unreferenced: 'skippedUnreferenced',
  gone: 'skippedUnreferenced',
  private: 'skippedPrivate',
  'user-authored': 'skippedUserAuthored',
  oversize: 'skippedOversize',
}

interface AssetContext {
  config: AiProviderConfig
  apiKey: string
  generation: number
  isStale: () => boolean
  /**
   * `assets/` file stats, for the size cap before a read.
   */
  statByPath: Map<string, FileMeta>
}

const STALE: ReconcileStop = { reason: 'stale', message: 'the graph session ended mid-pass' }

function basename(path: string): string {
  return path.split('/').pop() ?? path
}

interface AssetCandidates {
  paths: string[]
  /**
   * The `assets/` listing when the mode already fetched it (backfill), else null.
   */
  listing: FileMeta[] | null
}

/**
 * The automatic asset-description lifecycle for one graph session, built on
 * `BackgroundReconcilerFactory`.
 *
 * Triggers fire off `IndexLifecycleService.onApplied`, not the raw watcher
 * stream, so the privacy gate reads a settled index and cannot race the
 * indexing of a just-written private note. It describes new eligible assets
 * only. {@link AssetDescriptionService.backfillVisibly} handles existing ones.
 * A transient (auth/network) stop keeps the dirty set so the next trigger
 * retries. A clean pass clears it.
 */
export interface AssetDescriptionSession {
  /**
   * Attach the triggers (index-applied, focus, online). No launch backfill.
   */
  start(): void
  /**
   * Request a pass. Coalesces while one runs (at most one follow-up).
   */
  schedule(): void
  /**
   * Tear down triggers and abort an in-flight pass at its next gate.
   */
  dispose(): void
}

export interface AssetDescriptionSessionOptions {
  generation: number
  /**
   * The open graph's index generation, or `null` when its index failed to open.
   */
  indexGeneration: number | null
}

/**
 * Asset descriptions (Plan 20). For each eligible image/PDF under `assets/`
 * that only public notes reference, writes a managed `<asset>.reflect.md`
 * with an AI description and OCR, then re-indexes the referencing notes.
 *
 * Privacy is a hard block: an asset referenced by any private note is never
 * sent.
 */
export interface AssetDescriptionService {
  /**
   * Idempotent: a managed description whose source hash still matches is
   * skipped. Never throws. Auth and network failures stop the pass, and the
   * next trigger re-runs it. The caller serializes passes. The default
   * provider and its key are read at the start of every pass, so a provider
   * added in Settings mid-session takes effect on the next pass.
   */
  reconcile(input: ReconcileAssetDescriptionsInput): Promise<ReconcileAssetDescriptionsOutcome>
  /**
   * `dispose()` on the returned session is terminal.
   */
  openSession(options: AssetDescriptionSessionOptions): AssetDescriptionSession
  /**
   * The explicit backfill behind the Settings button, with user-visible
   * progress. Enumerates all of `assets/` under the same privacy and
   * idempotency rules as `reconcile`. Coalesces while a run for the open
   * graph is in flight. Without an open graph it returns a `noGraph` stop and
   * starts no operation.
   */
  backfillVisibly(): Promise<ReconcileAssetDescriptionsOutcome>
  /**
   * Fires after a pass re-indexed the notes referencing the assets it
   * described, even when that re-index failed partway. The re-index writes
   * search rows directly (not via the watcher), so holders of index-backed
   * caches refresh off this.
   */
  onDescriptionsIndexed(listener: () => void): Unlisten
}

export interface AssetDescriptionServiceDeps {
  readonly assetStore: AssetStoreService
  readonly noteFile: WritableNoteFileService
  readonly assetPrivacy: AssetPrivacyService
  readonly assetDescriber: AssetDescriberService
  readonly aiProviderConfig: AiProviderConfigService
  readonly aiCredentials: AiCredentialService
  readonly clock: ClockService
  readonly reconcilers: BackgroundReconcilerFactory
  readonly indexLifecycle: IndexLifecycleService
  readonly progress: ProgressPort
  readonly graphSession: GraphSessionSource
  readonly logger: LoggerService
}

interface AssetDescriptionSessionDeps {
  readonly noteFile: NoteFileService
  readonly indexLifecycle: IndexLifecycleService
  readonly reconcilers: BackgroundReconcilerFactory
  readonly logger: LoggerService
  readonly reconcile: (
    input: ReconcileAssetDescriptionsInput,
  ) => Promise<ReconcileAssetDescriptionsOutcome>
  readonly emitDescriptionsIndexed: () => void
}

class AssetDescriptionSessionImpl implements AssetDescriptionSession {
  readonly #deps: AssetDescriptionSessionDeps
  readonly #options: AssetDescriptionSessionOptions
  readonly #loop: BackgroundReconciler
  /**
   * Eligible assets observed changed and not yet successfully reconciled.
   */
  readonly #dirty = new Set<string>()
  #started = false
  /**
   * Last logged stop message — retries must not re-log it.
   */
  #loggedStop: string | null = null

  constructor(deps: AssetDescriptionSessionDeps, options: AssetDescriptionSessionOptions) {
    this.#deps = deps
    this.#options = options
    this.#loop = deps.reconcilers.create({ pass: this.#pass })
  }

  start(): void {
    const { indexLifecycle } = this.#deps
    const { indexGeneration } = this.#options
    if (this.#started || this.#loop.isStale()) {
      return
    }
    this.#started = true
    this.#loop.retryOnWake()
    // When this fires, the batch's note rows (privacy flags, `assets`) are
    // already in the index. Note upserts matter too: they may newly
    // reference an asset.
    this.#loop.onDispose(
      indexLifecycle.onApplied((event) => {
        if (event.generation !== indexGeneration || event.changes === null) {
          return // a delayed emit from a previous graph, or a sync pass
        }
        const newAssets: string[] = []
        const changedNotes: string[] = []
        for (const change of event.changes) {
          if (change.kind !== 'upsert') {
            continue
          }
          if (isEligibleAssetPath(change.path)) {
            newAssets.push(change.path)
          } else if (isNotePath(change.path)) {
            changedNotes.push(change.path)
          }
        }
        if (newAssets.length > 0) {
          this.#markDirty(newAssets)
        }
        if (changedNotes.length > 0) {
          void this.#markAssetsFromNotes(changedNotes)
        }
      }),
    )
  }

  schedule(): void {
    this.#loop.schedule()
  }

  dispose(): void {
    this.#loop.dispose()
  }

  #surfaceStop(stopped: ReconcileStop | null): void {
    if (stopped === null) {
      this.#loggedStop = null
      return
    }
    // Background work never toasts. The Settings backfill surfaces errors.
    // Unexpected stops (for example io) are logged once for diagnosis.
    if (isSilentStop(stopped) || this.#loggedStop === stopped.message) {
      return
    }
    this.#loggedStop = stopped.message
    this.#deps.logger.warn(`asset description stopped (${stopped.reason}): ${stopped.message}`)
  }

  /**
   * Returns `'stop'` on a transient or config stop so the loop keeps the
   * batch for the next trigger instead of spinning.
   */
  readonly #pass = async (isStale: () => boolean): Promise<void | 'stop'> => {
    const { indexLifecycle, logger, reconcile, emitDescriptionsIndexed } = this.#deps
    const { generation, indexGeneration } = this.#options
    if (this.#dirty.size === 0) {
      return
    }
    const batch = [...this.#dirty]
    const outcome = await reconcile({
      generation,
      mode: 'incremental',
      changed: batch,
      isStale,
    })
    this.#surfaceStop(outcome.stopped)
    if (isStale()) {
      return 'stop'
    }
    // Runs even on a stop, since the written descriptions are real. A failed
    // re-index is only logged: search catches up on the next re-index. The
    // re-index emits `onApplied`, which re-marks the notes' assets. The next
    // pass skips them as up-to-date and writes nothing, so this cannot loop.
    if (outcome.describedAssetPaths.length > 0 && indexGeneration !== null) {
      try {
        await indexLifecycle.reindexNotesReferencing(outcome.describedAssetPaths, {
          generation: indexGeneration,
          fileGeneration: generation,
        })
      } catch (cause) {
        logger.warn('asset-description re-index failed:', cause)
      }
      // The re-index bypasses the watcher, so index-backed caches need this.
      emitDescriptionsIndexed()
    }
    if (isStale()) {
      return 'stop'
    }
    if (outcome.stopped !== null) {
      return 'stop' // transient/config stop: keep the batch, wait for the next trigger
    }
    for (const path of batch) {
      this.#dirty.delete(path)
    }
  }

  #markDirty(paths: readonly string[]): void {
    let added = false
    for (const path of paths) {
      if (!this.#dirty.has(path)) {
        this.#dirty.add(path)
        added = true
      }
    }
    if (added) {
      this.#loop.schedule()
    }
  }

  /**
   * A note edit can newly make an existing asset public, so the assets it
   * references get re-marked. Already-described assets pass the hash check.
   */
  async #markAssetsFromNotes(notePaths: readonly string[]): Promise<void> {
    const referenced = new Set<string>()
    for (const notePath of notePaths) {
      if (this.#loop.isStale()) {
        return
      }
      let source: string
      try {
        source = await this.#deps.noteFile.read(notePath, this.#options.generation)
      } catch {
        continue // deleted/unreadable since the change — nothing to re-evaluate
      }
      for (const asset of parseNote({ path: notePath, source }).assets) {
        if (isEligibleAssetPath(asset.path)) {
          referenced.add(asset.path)
        }
      }
    }
    if (referenced.size > 0 && !this.#loop.isStale()) {
      this.#markDirty([...referenced])
    }
  }
}

class AssetDescriptionServiceImpl implements AssetDescriptionService {
  readonly #deps: AssetDescriptionServiceDeps
  readonly #indexedListeners = new Set<() => void>()
  #backfillInFlight: {
    generation: number
    promise: Promise<ReconcileAssetDescriptionsOutcome>
  } | null = null

  constructor(deps: AssetDescriptionServiceDeps) {
    this.#deps = deps
  }

  async reconcile(
    input: ReconcileAssetDescriptionsInput,
  ): Promise<ReconcileAssetDescriptionsOutcome> {
    const { aiProviderConfig, aiCredentials } = this.#deps
    const tally: AssetTally = {
      described: 0,
      skippedUpToDate: 0,
      skippedUnreferenced: 0,
      skippedPrivate: 0,
      skippedUserAuthored: 0,
      skippedOversize: 0,
      refused: 0,
    }
    const describedAssetPaths: string[] = []
    const outcome = (
      pending: number,
      stopped: ReconcileStop | null,
    ): ReconcileAssetDescriptionsOutcome => ({ pending, ...tally, describedAssetPaths, stopped })

    let candidate: AssetCandidates
    try {
      candidate = await this.#candidateAssets(input)
    } catch (cause) {
      return outcome(0, { reason: toAppError(cause).kind, message: errorMessage(cause) })
    }

    const total = candidate.paths.length
    if (total === 0) {
      return outcome(0, null)
    }

    // Re-resolved every pass so a provider added mid-session takes effect.
    // Unlike capture there is no non-AI fallback, so the pass stops.
    const config = aiProviderConfig.defaultProvider()
    if (config === null) {
      return outcome(total, { reason: 'config', message: 'No AI provider is configured.' })
    }
    const apiKey = await aiCredentials.read(config).catch(returnNull)
    if (apiKey === null) {
      return outcome(total, {
        reason: 'config',
        message: `The API key for the configured ${config.provider} model is missing from the keychain.`,
      })
    }

    const ctx: AssetContext = {
      config,
      apiKey,
      generation: input.generation,
      isStale: () => input.isStale?.() === true,
      statByPath: await this.#statMap(input, candidate.listing),
    }

    let processed = 0
    for (const assetPath of candidate.paths) {
      if (ctx.isStale()) {
        return outcome(total, STALE)
      }
      let step: AssetStep
      try {
        step = await this.#processAsset(assetPath, ctx)
      } catch (cause) {
        return outcome(total, { reason: toAppError(cause).kind, message: errorMessage(cause) })
      }
      if (step.kind === 'stop') {
        return outcome(total, step.stopped)
      }
      if (step.kind === 'described') {
        tally.described += 1
        describedAssetPaths.push(assetPath)
      } else if (step.kind === 'refused') {
        tally.refused += 1
      } else {
        tally[SKIP_COUNTER[step.reason]] += 1
      }
      processed += 1
      input.onProgress?.(processed, total)
    }
    return outcome(total, null)
  }

  openSession(options: AssetDescriptionSessionOptions): AssetDescriptionSession {
    const { noteFile, indexLifecycle, reconcilers, logger } = this.#deps
    return new AssetDescriptionSessionImpl(
      {
        noteFile,
        indexLifecycle,
        reconcilers,
        logger,
        reconcile: (input) => this.reconcile(input),
        emitDescriptionsIndexed: () => {
          this.#emitDescriptionsIndexed()
        },
      },
      options,
    )
  }

  backfillVisibly(): Promise<ReconcileAssetDescriptionsOutcome> {
    const { session } = this.#deps.graphSession.get()
    if (session === null) {
      return Promise.resolve({
        pending: 0,
        described: 0,
        skippedUpToDate: 0,
        skippedUnreferenced: 0,
        skippedPrivate: 0,
        skippedUserAuthored: 0,
        skippedOversize: 0,
        refused: 0,
        describedAssetPaths: [],
        stopped: { reason: 'noGraph', message: 'No graph is open.' },
      })
    }
    const { generation } = session
    if (this.#backfillInFlight !== null && this.#backfillInFlight.generation === generation) {
      return this.#backfillInFlight.promise
    }
    const promise = this.#runBackfill(session).finally(() => {
      if (this.#backfillInFlight !== null && this.#backfillInFlight.promise === promise) {
        this.#backfillInFlight = null
      }
    })
    this.#backfillInFlight = { generation, promise }
    return promise
  }

  onDescriptionsIndexed(listener: () => void): Unlisten {
    const deliver = (): void => {
      listener()
    }
    this.#indexedListeners.add(deliver)
    return () => {
      this.#indexedListeners.delete(deliver)
    }
  }

  #emitDescriptionsIndexed(): void {
    for (const listener of this.#indexedListeners) {
      listener()
    }
  }

  async #readDescriptionSource(path: string, generation: number): Promise<string | null> {
    try {
      return await this.#deps.noteFile.read(path, generation)
    } catch (cause) {
      if (isAppError(cause) && cause.kind === 'notFound') {
        return null
      }
      throw cause
    }
  }

  /**
   * Throws on a transient (auth/network) failure to stop the pass.
   */
  async #processAsset(assetPath: string, ctx: AssetContext): Promise<AssetStep> {
    const { assetStore, noteFile, assetPrivacy, assetDescriber, clock } = this.#deps
    const assetType = assetTypeFor(assetPath)
    if (assetType === null) {
      return { kind: 'skipped', reason: 'gone' } // an ineligible path slipped in
    }

    // Gate first on the notes index, so private and unreferenced assets are
    // never read, hashed, or sent to a provider.
    const verdict = await assetPrivacy.classifyAsset(assetPath, ctx.generation)
    if (ctx.isStale()) {
      return { kind: 'stop', stopped: STALE }
    }
    if (verdict === 'skip-private') {
      return { kind: 'skipped', reason: 'private' }
    }
    if (verdict === 'skip-unreferenced') {
      return { kind: 'skipped', reason: 'unreferenced' }
    }

    // The up-to-date check uses the content hash below, never mtime or size:
    // an mtime-preserving replacement (`cp -p`, a restore, a sync) would cause
    // a false skip. The stat serves only the pre-read size cap.
    const stat = ctx.statByPath.get(assetPath)
    const descriptionPath = descriptionPathFor(assetPath)
    const existing = await this.#readDescriptionSource(descriptionPath, ctx.generation)
    let managed: ManagedDescription | null = null
    if (existing !== null) {
      managed = readManagedDescription(existing)
      if (managed === null) {
        return { kind: 'skipped', reason: 'user-authored' }
      }
    }

    // Cap before reading so an oversize file never loads into memory.
    if (stat !== undefined && stat.size > MAX_ASSET_BYTES) {
      return { kind: 'skipped', reason: 'oversize' }
    }

    let base64: string
    try {
      base64 = await assetStore.readBase64(assetPath, ctx.generation)
    } catch (cause) {
      if (isAppError(cause) && cause.kind === 'notFound') {
        return { kind: 'skipped', reason: 'gone' }
      }
      throw cause
    }

    const sourceSize = base64ByteLength(base64)
    if (sourceSize > MAX_ASSET_BYTES) {
      return { kind: 'skipped', reason: 'oversize' } // when no stat was available
    }

    const sourceHash = await sha256Hex(base64)
    if (managed !== null && managed.sourceHash === sourceHash) {
      return { kind: 'skipped', reason: 'up-to-date' }
    }

    if (ctx.isStale()) {
      return { kind: 'stop', stopped: STALE }
    }

    let body: string
    try {
      body = await assetDescriber.describe({
        config: ctx.config,
        apiKey: ctx.apiKey,
        kind: assetType.kind,
        mediaType: assetType.mediaType,
        data: assetType.kind === 'svg' ? base64ToUtf8(base64) : base64,
        filename: basename(assetPath),
      })
    } catch (cause) {
      if (isAssetDescriptionRejected(cause)) {
        return { kind: 'refused' }
      }
      throw cause // auth/network: stop the pass, retry on the next trigger
    }
    if (ctx.isStale()) {
      return { kind: 'stop', stopped: STALE }
    }
    if (body === '') {
      return { kind: 'refused' } // an empty description is as useless as a refusal
    }

    await noteFile.write(
      descriptionPath,
      buildDescriptionSource(
        {
          source: assetPath,
          sourceHash,
          sourceSize,
          provider: ctx.config.provider,
          model: ctx.config.model,
          generatedAt: new Date(clock.now()).toISOString(),
        },
        body,
      ),
      ctx.generation,
    )
    return { kind: 'described' }
  }

  async #candidateAssets(input: ReconcileAssetDescriptionsInput): Promise<AssetCandidates> {
    const { noteFile } = this.#deps
    if (input.mode === 'backfill') {
      const listing = await noteFile.listDir(ASSETS_DIR, input.generation)
      return {
        // iCloud-evicted assets are unreadable until downloaded, so a later
        // pass describes them.
        paths: listing
          .filter((file) => file.placeholder !== true)
          .map((file) => file.path)
          .filter(isEligibleAssetPath),
        listing,
      }
    }
    const unique = new Set<string>()
    for (const path of input.changed ?? []) {
      if (isEligibleAssetPath(path)) {
        unique.add(path)
      }
    }
    return { paths: [...unique], listing: null }
  }

  /**
   * Reuses the backfill listing. Incremental lists `assets/` best-effort: on
   * failure the size cap runs only after the read.
   */
  async #statMap(
    input: ReconcileAssetDescriptionsInput,
    listing: FileMeta[] | null,
  ): Promise<Map<string, FileMeta>> {
    const files =
      listing ?? (await this.#deps.noteFile.listDir(ASSETS_DIR, input.generation).catch(() => []))
    return new Map(files.map((file) => [file.path, file]))
  }

  async #runBackfill(session: GraphSession): Promise<ReconcileAssetDescriptionsOutcome> {
    const { progress, indexLifecycle, logger } = this.#deps
    const { generation, indexGeneration } = session
    const operation = progress.start('Describing assets')
    let outcome: ReconcileAssetDescriptionsOutcome
    try {
      outcome = await this.reconcile({
        generation,
        mode: 'backfill',
        onProgress: (done, total) => operation.progress(done, total),
      })
    } catch (cause) {
      // `reconcile` never throws by contract. This keeps an unexpected failure
      // from stranding a "running" entry in the operations UI.
      operation.fail('Failed to describe assets.')
      throw cause
    }
    // A failed re-index does not fail the backfill: the descriptions are
    // written, and search folds them in on the next re-index.
    if (outcome.describedAssetPaths.length > 0 && indexGeneration !== null) {
      try {
        await indexLifecycle.reindexNotesReferencing(outcome.describedAssetPaths, {
          generation: indexGeneration,
          fileGeneration: generation,
        })
      } catch (cause) {
        logger.warn('asset-description re-index failed:', cause)
      }
      // The re-index bypasses the watcher, so index-backed caches need this.
      this.#emitDescriptionsIndexed()
    }
    if (outcome.stopped === null || outcome.stopped.reason === 'stale') {
      operation.done()
    } else if (outcome.stopped.reason === 'config') {
      operation.warn('Add an AI provider in Settings to describe assets.')
    } else if (outcome.stopped.reason === 'network') {
      operation.warn('Some assets could not be described — check your connection and try again.')
    } else {
      operation.fail(outcome.stopped.message)
    }
    return outcome
  }
}

export function createAssetDescriptionService(
  deps: AssetDescriptionServiceDeps,
): AssetDescriptionService {
  return new AssetDescriptionServiceImpl(deps)
}
