import { errorMessage } from '../errors.ts'
import type { DirtyHint } from './dirty-set.ts'
import { createAssetReferences, type AssetReferences } from './asset-refs.ts'
import type { SkippedIndexedNote } from './index-store-service.ts'
import type { IndexingDeps, IndexWriteOutcome, IndexWriter } from './index-writer.ts'
import { PROJECTION_VERSION } from './indexed-note.ts'
import { INDEX_PASS_YIELD_EVERY } from './pacing.ts'

/**
 * The whole-graph index passes (Plan 04). A pass finds the files that may
 * differ from the index and marks them dirty; the {@link IndexWriter} reads,
 * parses, and writes them. The index is a rebuildable cache.
 *
 * Every write carries the writer's index generation, and every file read its
 * file generation. Rust no-ops a write whose generation is stale, so a pass
 * started for one graph can never mutate a newly-opened index. The
 * `AbortSignal` makes a superseded pass return early; the paths it marked
 * stay dirty and the writer still writes them.
 */

/**
 * The `index_meta` key holding the {@link PROJECTION_VERSION} the stored rows
 * were built with. Stamped after every full rebuild; `index_clear` preserves
 * `index_meta`, and the stamp is rewritten once the rebuild completes.
 */
export const PROJECTION_VERSION_KEY = 'projection_version'

export interface IndexPassOptions {
  /**
   * The writer of the index session the pass runs for. The pass scans at its
   * index generation, lists files at its file generation, and marks the files
   * to write in its dirty set.
   */
  writer: IndexWriter
  /**
   * Makes the pass return early when the active graph changes.
   */
  signal?: AbortSignal
  /**
   * Called when the writer cannot write one note's projection even alone. The
   * pass continues so one bad projection cannot leave the whole cache empty
   * after `index_clear`. If omitted, that failure is thrown once the writer
   * settled every file of the pass. A note that cannot be read never fails
   * the pass.
   */
  onSkippedNote?: (note: SkippedIndexedNote) => void
  /**
   * Called every {@link INDEX_PASS_YIELD_EVERY} settled files and once at the
   * end. `done` counts every file the pass moved past (skipped or settled),
   * `total` the files of the pass, and `worked` the files handed to the writer.
   * `worked` is zero for a repeat pass that finds nothing to do.
   */
  onFileProgress?: (done: number, total: number, worked: number) => void
  /**
   * Called at most once per pass, with a non-empty list of iCloud-evicted
   * notes whose content the index lacks: the files the pass skipped unread.
   * Once downloaded, they arrive as ordinary watcher upserts.
   */
  onStalePlaceholders?: ((paths: readonly string[]) => void) | undefined
}

/**
 * Finds the files the index is behind on and hands them to the index writer.
 */
export interface NoteIndexer {
  /**
   * Re-index every note referencing any of `assetPaths` (Plan 20). Asset
   * descriptions are generated after their notes are indexed, so this folds
   * the new description text into the notes' FTS documents. The note files
   * are unchanged, so each path is marked dirty with `force`. The writer
   * reports the re-applied notes like any other change. A failure is thrown
   * after the writer settled every note.
   */
  reindexNotesReferencing(assetPaths: readonly string[], writer: IndexWriter): Promise<void>
  /**
   * Full rebuild: wipe derived tables and mark every markdown file dirty.
   *
   * Like every pass, resolves `true` when it ran to completion and `false`
   * when it returned early (aborted, or the writer paused). An early return
   * leaves a partial index with no version stamp, which suits mobile
   * suspension: `index_clear` preserves metadata, so the next sync rebuilds
   * again for an old stamp or reconciles the missing rows for a current one.
   */
  rebuild(options: IndexPassOptions): Promise<boolean>
  /**
   * The open-path sync: reconcile when the stored rows were built by the
   * current {@link PROJECTION_VERSION}, full rebuild when they weren't (an
   * older app wrote them, or the index has never been stamped). Reconcile
   * compares content hashes only, so it can never refresh rows whose
   * *derivation* changed: without this gate, columns added by a migration
   * would keep their defaults forever on unchanged files.
   */
  sync(options: IndexPassOptions): Promise<boolean>
  /**
   * Reconcile the index with disk: mark the files whose mtime moved or that
   * have no row as dirty upserts, and the rows whose files vanished as dirty
   * removes.
   *
   * The comparison runs in Rust (`index_reconcile_scan`) in one IPC call,
   * which returns only the files that need a read (mtime moved, mtime too
   * fresh to trust, or no row) and the orphan rows. The writer keeps hashes
   * as the authority for content changes, and heals a vanished row plus an
   * arrived file with the same frontmatter id as a move (Plan 17).
   */
  reconcile(options: IndexPassOptions): Promise<boolean>
}

class NoteIndexerImpl implements NoteIndexer {
  readonly #deps: IndexingDeps
  readonly #assetReferences: AssetReferences

  constructor(deps: IndexingDeps) {
    this.#deps = deps
    this.#assetReferences = createAssetReferences(deps)
  }

  async reindexNotesReferencing(assetPaths: readonly string[], writer: IndexWriter): Promise<void> {
    const notePaths = new Set<string>()
    for (const assetPath of assetPaths) {
      for (const notePath of await this.#assetReferences.notePaths(assetPath)) {
        notePaths.add(notePath)
      }
    }
    const outcomes = await Promise.all(
      [...notePaths].map((path) => writer.write(path, { force: true })),
    )
    for (const outcome of outcomes) {
      if (outcome.status === 'failed') {
        throw outcome.error
      }
    }
  }

  async rebuild(options: IndexPassOptions): Promise<boolean> {
    const { indexStore: store, noteFile } = this.#deps
    const { writer, signal, onSkippedNote, onFileProgress, onStalePlaceholders } = options
    if (signal?.aborted) {
      return false // don't wipe the current index for an already-cancelled pass
    }
    await writer.clear()
    if (signal?.aborted) {
      return false
    }
    const files = await noteFile.listNotes(writer.fileGeneration)
    if (signal?.aborted) {
      return false
    }
    // Notes evicted to iCloud are unreadable until downloaded. The wipe dropped
    // their rows, so surface them for a download and index them on arrival.
    const evicted = files.filter((file) => file.placeholder === true).map((file) => file.path)
    const readable = files.filter((file) => file.placeholder !== true)
    const outcomes = await this.#writePaths(
      writer,
      readable.map((file) => [file.path, { modifiedMs: file.modifiedMs, bulk: true }]),
      signal,
      (worked) => {
        onFileProgress?.(evicted.length + worked, files.length, worked)
      },
    )
    if (outcomes === null) {
      return false
    }
    this.#skipFailures(outcomes, onSkippedNote)
    onFileProgress?.(files.length, files.length, readable.length)
    if (evicted.length > 0) {
      onStalePlaceholders?.(evicted)
    }
    // Stamp the projection so `sync` reconciles from here on. A superseded pass
    // stamps into a stale generation, which Rust drops, so the next open rebuilds.
    await store.setMeta(PROJECTION_VERSION_KEY, String(PROJECTION_VERSION), writer.generation)
    return true
  }

  async reconcile(options: IndexPassOptions): Promise<boolean> {
    const { indexStore: store } = this.#deps
    const { writer, signal, onSkippedNote, onFileProgress, onStalePlaceholders } = options
    const scan = await store.reconcileScan(writer.generation)
    if (signal?.aborted) {
      return false
    }
    if (scan.stalePlaceholders.length > 0) {
      // Request the downloads now so the files arrive while the writer works
      // through the readable candidates.
      onStalePlaceholders?.(scan.stalePlaceholders)
    }
    const total = scan.candidates.length
    const outcomes = await this.#writePaths(
      writer,
      [
        ...scan.candidates.map((candidate): [string, DirtyHint] => {
          return [candidate.path, { modifiedMs: candidate.modifiedMs, bulk: true }]
        }),
        ...scan.orphans.map((orphan): [string, DirtyHint] => {
          return [orphan.path, { kind: 'remove', bulk: true }]
        }),
      ],
      signal,
      (settled) => {
        const done = Math.min(settled, total)
        onFileProgress?.(done, total, done)
      },
    )
    if (outcomes === null) {
      return false
    }
    this.#skipFailures(outcomes, onSkippedNote)
    onFileProgress?.(total, total, total)
    return true
  }

  async sync(options: IndexPassOptions): Promise<boolean> {
    const { indexStore: store, logger } = this.#deps
    const stamped = await store.getMeta(PROJECTION_VERSION_KEY)
    if (stamped === String(PROJECTION_VERSION)) {
      return await this.reconcile(options)
    }
    // Warn on purpose: a rebuild is expected once per projection bump or new
    // graph. A warning on every open means the stamp does not persist.
    logger.warn(
      `index: stored projection version ${stamped === null ? 'none' : `"${stamped}"`} ≠ ${PROJECTION_VERSION} — full rebuild`,
    )
    return await this.rebuild(options)
  }

  /**
   * Skip the notes of a pass that failed. A note that cannot be read is
   * logged, and the next pass reads it again. A note that cannot be written
   * goes to `onSkippedNote`, or is thrown without one.
   */
  #skipFailures(
    outcomes: ReadonlyMap<string, IndexWriteOutcome>,
    onSkippedNote: ((note: SkippedIndexedNote) => void) | undefined,
  ): void {
    for (const [path, outcome] of outcomes) {
      if (outcome.status !== 'failed') {
        continue
      }
      if (outcome.stage === 'read') {
        this.#deps.logger.warn(`index: skipped unreadable ${path}:`, outcome.error)
        continue
      }
      if (onSkippedNote === undefined) {
        throw outcome.error
      }
      onSkippedNote({ path, message: errorMessage(outcome.error) })
    }
  }

  /**
   * Mark each of `marks` dirty and wait until the writer settled it. Resolves
   * with the outcome of every path, or with `null` when the pass cannot
   * complete: `signal` aborted, or the writer deferred a path. `onSettled`
   * receives the number of settled paths every {@link INDEX_PASS_YIELD_EVERY}
   * paths.
   */
  async #writePaths(
    writer: IndexWriter,
    marks: ReadonlyArray<readonly [path: string, hint: DirtyHint]>,
    signal: AbortSignal | undefined,
    onSettled: ((settled: number) => void) | undefined,
  ): Promise<Map<string, IndexWriteOutcome> | null> {
    const outcomes = new Map<string, IndexWriteOutcome>()
    const aborted = Promise.withResolvers<null>()
    const stopWaiting = new AbortController()
    signal?.addEventListener(
      'abort',
      () => {
        aborted.resolve(null)
      },
      { signal: stopWaiting.signal },
    )
    const settled = Promise.all(
      marks.map(async ([path, hint]) => {
        const outcome = await writer.write(path, hint)
        outcomes.set(path, outcome)
        if (outcomes.size % INDEX_PASS_YIELD_EVERY === 0 && signal?.aborted !== true) {
          onSettled?.(outcomes.size)
        }
      }),
    )
    try {
      if (signal?.aborted === true || (await Promise.race([settled, aborted.promise])) === null) {
        return null
      }
    } finally {
      stopWaiting.abort()
    }
    for (const outcome of outcomes.values()) {
      if (outcome.status === 'deferred') {
        return null
      }
    }
    return outcomes
  }
}

export function createNoteIndexer(deps: IndexingDeps): NoteIndexer {
  return new NoteIndexerImpl(deps)
}
