import type { NoteRead } from '@reflect/types'
import type { MaybePromise } from '@reflect/utils'
import type { ClockService } from '../ports/clock-service.ts'
import type { GraphRole, GraphSession } from '../graph/graph-session.ts'
import type { LoggerService } from '../ports/logger-service.ts'
import type { PlatformFacts } from '../ports/platform-facts.ts'
import type { ActivityPort } from '../ports/activity-port.ts'
import type { ProgressPort } from '../ports/progress-port.ts'
import type { NoteFileService } from '../graph/note-file-service.ts'
import type { DatabaseService } from '../indexing/database-service.ts'
import type { FileChange, FileChangeService } from '../indexing/file-change-service.ts'
import { combineStores, WritableStore, type Store } from '../store.ts'
import {
  createIndexLifecycleService,
  type IndexAppliedEvent,
  type IndexFileProgress,
  type IndexLifecycleDeps,
  type IndexLifecycleProgress,
  type IndexLifecycleService,
  type IndexReconciledEvent,
} from '../indexing/index-lifecycle-service.ts'
import { createIndexQueryService, type IndexQueryService } from '../indexing/index-query-service.ts'
import type { WritableIndexStoreService } from '../indexing/index-store-service.ts'
import type { Unlisten } from '../unlisten.ts'
import type { XArchiveService } from '../embeds/x-archive-service.ts'
import { createTestXArchiveService } from './capture.ts'
import { createTestClockService } from './clock.ts'
import { createTestDatabaseService } from './database.ts'
import { createTestFileChangeService } from './file-change.ts'
import { createTestNoteFileService } from './graph.ts'
import { createTestIndexStoreService } from './index-store.ts'
import { createTestLoggerService } from './logger.ts'
import { createTestPlatformService } from './platform.ts'
import { createTestProgressPort } from './ports.ts'
import { createTestActivityPort } from './shell.ts'
import { noop } from '@ocavue/utils'

/**
 * The services a test lifecycle runs on; each defaults to a fresh test double.
 */
export interface TestIndexLifecycleServiceOptions {
  indexStore?: WritableIndexStoreService
  noteFile?: NoteFileService
  fileChanges?: FileChangeService
  /**
   * Read lazily, so the default (Node only) costs nothing until a pass reads rows.
   */
  database?: DatabaseService
  /**
   * Defaults to one over `database`.
   */
  indexQuery?: IndexQueryService
  xArchive?: XArchiveService
  clock?: ClockService
  logger?: LoggerService
  progress?: ProgressPort
  /**
   * Where `rebuildVisibly` reads the open graph from; defaults to no graph open.
   */
  graphSession?: IndexLifecycleDeps['graphSession']
  /**
   * Defaults to a visible app.
   */
  activity?: ActivityPort
  /**
   * Defaults to desktop, where the lifecycle never follows the activity.
   */
  platform?: PlatformFacts
  role?: GraphRole
}

export interface TestIndexLifecycleService extends IndexLifecycleService {
  /**
   * Publish file progress as a running pass would; `null` clears it.
   */
  setFileProgress(progress: IndexFileProgress | null): void
  /**
   * Report `progress` over the real one; `null` follows the real one again.
   */
  setProgress(progress: IndexLifecycleProgress | null): void
  /**
   * The index generation of every `rebuildVisibly` request with an open index, in order.
   */
  rebuilds(): readonly number[]
  /**
   * Report `changes` as applied at `generation` to this lifecycle's
   * `onApplied` listeners, as an applied watcher batch (or, with `null`, a
   * sync pass) does.
   */
  emitApplied(changes: readonly FileChange[] | null, generation: number): void
  /**
   * Report a completed sync pass that wrote `changes` at `generation` to this
   * lifecycle's `onReconciled` listeners.
   */
  emitReconciled(changes: readonly FileChange[], generation: number): void
}

function selectSeededProgress(
  real: IndexLifecycleProgress,
  seed: IndexLifecycleProgress | null,
): IndexLifecycleProgress {
  return seed ?? real
}

class TestIndexLifecycleServiceImpl implements TestIndexLifecycleService {
  readonly #inner: IndexLifecycleService
  readonly #graphSession: IndexLifecycleDeps['graphSession']
  readonly #rebuildLog: number[] = []
  readonly #appliedListeners = new Set<(event: IndexAppliedEvent) => void>()
  readonly #reconciledListeners = new Set<(event: IndexReconciledEvent) => MaybePromise<void>>()
  /**
   * The inner file progress, or a value seeded since it last changed.
   */
  readonly #fileProgress: WritableStore<IndexFileProgress | null>
  readonly fileProgress: Store<IndexFileProgress | null>
  readonly #progressSeed = new WritableStore<IndexLifecycleProgress | null>(null)
  readonly progress: Store<IndexLifecycleProgress>

  constructor(inner: IndexLifecycleService, graphSession: IndexLifecycleDeps['graphSession']) {
    this.#inner = inner
    this.progress = combineStores([inner.progress, this.#progressSeed], selectSeededProgress)
    this.#graphSession = graphSession
    this.#fileProgress = new WritableStore(inner.fileProgress.get())
    this.fileProgress = this.#fileProgress
    inner.fileProgress.subscribe(() => {
      this.#fileProgress.set(inner.fileProgress.get())
    })
  }

  open(): Promise<number | null> {
    return this.#inner.open()
  }

  sync(session: GraphSession): void {
    this.#inner.sync(session)
  }

  refresh(session: GraphSession): void {
    this.#inner.refresh(session)
  }

  stop(): Promise<void> {
    return this.#inner.stop()
  }

  settled(): Promise<void> {
    return this.#inner.settled()
  }

  close(): Promise<void> {
    return this.#inner.close()
  }

  suspend(): void {
    this.#inner.suspend()
  }

  resume(session: GraphSession | null): void {
    this.#inner.resume(session)
  }

  setSuspendGuard(shouldSuspend: (() => boolean) | null): void {
    this.#inner.setSuspendGuard(shouldSuspend)
  }

  followActivity(): Unlisten {
    return this.#inner.followActivity()
  }

  onApplied(listener: (event: IndexAppliedEvent) => void): Unlisten {
    const unlisten = this.#inner.onApplied(listener)
    this.#appliedListeners.add(listener)
    return () => {
      unlisten()
      this.#appliedListeners.delete(listener)
    }
  }

  onReconciled(listener: (event: IndexReconciledEvent) => MaybePromise<void>): Unlisten {
    const unlisten = this.#inner.onReconciled(listener)
    this.#reconciledListeners.add(listener)
    return () => {
      unlisten()
      this.#reconciledListeners.delete(listener)
    }
  }

  markDirty(changes: readonly FileChange[], generation: number, fileGeneration: number): void {
    this.#inner.markDirty(changes, generation, fileGeneration)
  }

  drained(): Promise<void> {
    return this.#inner.drained()
  }

  onMoved(listener: (from: string, to: string) => void): Unlisten {
    return this.#inner.onMoved(listener)
  }

  onStalePlaceholders(listener: (paths: readonly string[]) => void): Unlisten {
    return this.#inner.onStalePlaceholders(listener)
  }

  rebuildVisibly(): Promise<void> {
    const generation = this.#graphSession.get().session?.indexGeneration ?? null
    if (generation !== null) {
      this.#rebuildLog.push(generation)
    }
    return this.#inner.rebuildVisibly()
  }

  indexNote(
    path: string,
    options: {
      generation: number
      fileGeneration: number
      note?: NoteRead | undefined
      mtime?: number | undefined
    },
  ): Promise<number | null> {
    return this.#inner.indexNote(path, options)
  }

  reindexNotesReferencing(
    assetPaths: readonly string[],
    options: { generation: number; fileGeneration: number },
  ): Promise<void> {
    return this.#inner.reindexNotesReferencing(assetPaths, options)
  }

  setFileProgress(progress: IndexFileProgress | null): void {
    this.#fileProgress.set(progress)
  }

  setProgress(progress: IndexLifecycleProgress | null): void {
    this.#progressSeed.set(progress)
  }

  rebuilds(): readonly number[] {
    return [...this.#rebuildLog]
  }

  emitApplied(changes: readonly FileChange[] | null, generation: number): void {
    for (const listener of this.#appliedListeners) {
      listener({ generation, changes })
    }
  }

  emitReconciled(changes: readonly FileChange[], generation: number): void {
    for (const listener of this.#reconciledListeners) {
      void listener({ generation, fileGeneration: 1, source: 'sync', changes })
    }
  }
}

/**
 * The real {@link IndexLifecycleService} over test doubles, plus seeding and a rebuild log.
 */
export function createTestIndexLifecycleService(
  options?: TestIndexLifecycleServiceOptions,
): TestIndexLifecycleService {
  const database = options?.database ?? createTestDatabaseService()
  const clock = options?.clock ?? createTestClockService()
  const graphSession = options?.graphSession ?? {
    get: () => ({ session: null }),
    subscribe: () => noop,
  }
  const inner = createIndexLifecycleService({
    indexStore: options?.indexStore ?? createTestIndexStoreService(),
    noteFile: options?.noteFile ?? createTestNoteFileService(),
    fileChanges: options?.fileChanges ?? createTestFileChangeService(),
    indexQuery: options?.indexQuery ?? createIndexQueryService({ database }),
    database,
    xArchive: options?.xArchive ?? createTestXArchiveService(),
    clock,
    logger: options?.logger ?? createTestLoggerService(),
    progress: options?.progress ?? createTestProgressPort(),
    graphSession,
    activity: options?.activity ?? createTestActivityPort(),
    platform: options?.platform ?? createTestPlatformService(),
    role: options?.role ?? 'main',
  })
  return new TestIndexLifecycleServiceImpl(inner, graphSession)
}
