import { describe, expect, it, vi } from 'vitest'
import { createTestClockService } from '../testing/clock.ts'
import { createTestNoteMoveService } from '../testing/documents.ts'
import { createTestFileChangeService } from '../testing/file-change.ts'
import { createTestGraphSessionService } from '../testing/graph-session.ts'
import { createTestIpcBridgeService } from '../testing/ipc.ts'
import { createTestLoggerService } from '../testing/logger.ts'
import type { GraphInfo, GraphImportSummary } from './schemas.ts'
import type { MissingAssetsSummary } from '@reflect/types'
import {
  createV1ImportService,
  IMPORT_PROGRESS_EVENT,
  type V1ImportState,
} from './v1-import-service.ts'
import { sleep, returnNull } from '@ocavue/utils'

const GRAPH: GraphInfo = { root: '/graphs/notes', name: 'Notes', generation: 42 }

function summary(overrides: Partial<GraphImportSummary> = {}): GraphImportSummary {
  return {
    importedFiles: 2,
    skippedFiles: 1,
    downloadedAssets: 0,
    failedAssetDownloads: 0,
    notesMissingAssets: [],
    renamedFiles: 0,
    mergedFiles: 0,
    changedPaths: ['notes/a.md', 'daily/2026-07-04.md'],
    ...overrides,
  }
}

const INCOMPLETE = summary({
  failedAssetDownloads: 2,
  notesMissingAssets: [
    { path: 'notes/a.md', assets: ['plan', 'photo'] },
    { path: 'daily/2026-07-04.md', assets: ['photo'] },
  ],
})

/**
 * A service whose latest native import stays pending until `resolveImport` or
 * `rejectImport`.
 */
function setup(options?: { graph?: GraphInfo | null; cancel?: () => Promise<null> }) {
  let pendingImport = Promise.withResolvers<GraphImportSummary>()
  let pendingRetry = Promise.withResolvers<MissingAssetsSummary>()
  const ipc = createTestIpcBridgeService({
    commands: {
      graph_import_reflect_v1: () => {
        pendingImport = Promise.withResolvers<GraphImportSummary>()
        return pendingImport.promise
      },
      graph_import_missing_assets: () => {
        pendingRetry = Promise.withResolvers<MissingAssetsSummary>()
        return pendingRetry.promise
      },
      graph_import_cancel: options?.cancel ?? returnNull,
    },
  })
  const fileChanges = createTestFileChangeService()
  const clock = createTestClockService({ now: 1_000 })
  const logger = createTestLoggerService()
  const graphSession = createTestGraphSessionService({
    graph: options?.graph === undefined ? GRAPH : options.graph,
  })
  const noteMove = createTestNoteMoveService()
  let refreshes = 0
  vi.spyOn(graphSession, 'refreshIndex').mockImplementation(() => {
    refreshes += 1
  })
  const service = createV1ImportService({
    ipc,
    fileChanges,
    graphSession,
    noteMove,
    clock,
    logger,
  })
  const states: V1ImportState[] = []
  service.subscribe(() => {
    states.push(service.get())
  })
  return {
    service,
    ipc,
    fileChanges,
    logger,
    noteMove,
    resolveImport: (result: GraphImportSummary) => {
      pendingImport.resolve(result)
    },
    rejectImport: (cause: Error) => {
      pendingImport.reject(cause)
    },
    /**
     * Settle the pending try at the missing attachments.
     */
    settleRetry: async (result: MissingAssetsSummary | Error) => {
      if (result instanceof Error) {
        pendingRetry.reject(result)
      } else {
        pendingRetry.resolve(result)
      }
      await settle()
    },
    /**
     * Run the import of `path` to its end.
     */
    finish: async (path: string, result: GraphImportSummary | Error) => {
      service.start(path)
      if (result instanceof Error) {
        pendingImport.reject(result)
      } else {
        pendingImport.resolve(result)
      }
      await settle()
    },
    states,
    refreshes: () => refreshes,
    setGraph: (next: GraphInfo | null) => {
      graphSession.setGraph(next)
    },
    commands: () => ipc.calls().map((call) => call.command),
  }
}

/**
 * Let the import's settle handlers and the listener registration run.
 */
async function settle(): Promise<void> {
  await sleep(0)
}

describe('V1ImportService', () => {
  it('imports through the generation-pinned native command and applies the result', async () => {
    const context = setup()
    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })

    context.service.start('/tmp/reflect-v1.zip')

    expect(context.service.get()).toEqual({
      phase: 'running',
      task: 'export',
      progress: null,
      cancelling: false,
    })
    expect(context.ipc.calls()).toEqual([
      {
        command: 'graph_import_reflect_v1',
        args: { path: '/tmp/reflect-v1.zip', generation: 42 },
      },
    ])

    const result = summary({ mergedFiles: 1, renamedFiles: 1 })
    context.resolveImport(result)
    await settle()

    expect(context.service.get()).toEqual({ phase: 'done', summary: result })
    // The imported files are this device's own writes, one report per path.
    expect(context.fileChanges.ownWrites()).toEqual([['notes/a.md'], ['daily/2026-07-04.md']])
    expect(context.refreshes()).toBe(1)

    context.service.dismiss()
    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })
  })

  it('stops notifying after unsubscribe', () => {
    const context = setup()
    const listener = vi.fn()
    const unlisten = context.service.subscribe(listener)
    unlisten()
    context.service.start('/tmp/reflect-v1.zip')

    expect(listener).not.toHaveBeenCalled()
    expect(context.states).toHaveLength(1)
  })

  it('surfaces validated progress ticks and drops malformed ones', async () => {
    const context = setup()
    context.service.start('/tmp/reflect-v1.zip')
    await settle()

    const progress = { done: 1, total: 4, downloadedBytes: 2048, retrying: 1 }
    context.ipc.emit(IMPORT_PROGRESS_EVENT, { stage: 'downloading', ...progress })
    context.ipc.emit(IMPORT_PROGRESS_EVENT, { stage: 'launching', ...progress })

    expect(context.service.get()).toEqual({
      phase: 'running',
      task: 'export',
      progress: { stage: 'downloading', ...progress },
      cancelling: false,
    })
    expect(context.logger.getErrors().map((entry) => entry.message)).toEqual([
      'invalid import:progress payload:',
    ])
  })

  it('stops following progress once the import settled', async () => {
    const context = setup()
    context.service.start('/tmp/reflect-v1.zip')
    await settle()
    context.resolveImport(summary())
    await settle()
    const settled = context.states.length

    context.ipc.emit(IMPORT_PROGRESS_EVENT, {
      stage: 'writing',
      done: 1,
      total: 4,
      downloadedBytes: 0,
      retrying: 0,
    })

    expect(context.states).toHaveLength(settled)
    expect(context.service.get().phase).toBe('done')
  })

  it('ignores a second start while one runs', () => {
    const context = setup()
    context.service.start('/tmp/reflect-v1.zip')
    context.service.start('/tmp/other.zip')

    expect(context.commands()).toEqual(['graph_import_reflect_v1'])
  })

  it('ignores a start while no graph is open', () => {
    const context = setup({ graph: null })
    context.service.start('/tmp/reflect-v1.zip')

    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })
    expect(context.commands()).toEqual([])
  })

  it('cannot be dismissed while the import runs', () => {
    const context = setup()
    context.service.start('/tmp/reflect-v1.zip')

    context.service.dismiss()

    expect(context.service.get().phase).toBe('running')
  })

  it('cancels the running import once and settles back to idle', async () => {
    const context = setup()
    context.service.cancel() // nothing runs: no native call
    expect(context.commands()).toEqual([])

    context.service.start('/tmp/reflect-v1.zip')
    context.service.cancel()
    context.service.cancel()

    expect(context.commands()).toEqual(['graph_import_reflect_v1', 'graph_import_cancel'])
    expect(context.service.get()).toEqual({
      phase: 'running',
      task: 'export',
      progress: null,
      cancelling: true,
    })

    context.rejectImport(new Error('import cancelled'))
    await settle()

    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })
    expect(context.fileChanges.ownWrites()).toEqual([])
  })

  it('logs a cancel that the native side rejects', async () => {
    const context = setup({ cancel: () => Promise.reject(new Error('bridge down')) })

    context.service.start('/tmp/reflect-v1.zip')
    context.service.cancel()
    await settle()

    expect(context.logger.getWarnings().map((entry) => entry.message)).toEqual([
      'cancelling the import failed:',
    ])
  })

  it('surfaces failures with the native message', async () => {
    const context = setup()
    context.service.start('/tmp/reflect-v1.zip')

    context.rejectImport(new Error('could not read the zip'))
    await settle()

    expect(context.service.get()).toEqual({
      phase: 'failed',
      task: 'export',
      message: 'could not read the zip',
    })
    expect(context.refreshes()).toBe(0)

    context.service.dismiss()
    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })
  })

  it('retries a failed import from the same export', async () => {
    const context = setup()
    context.service.retry() // nothing finished: no native call
    await context.finish('/tmp/export', new Error('offline'))

    context.service.retry()

    expect(context.service.get().phase).toBe('running')
    expect(context.ipc.calls().map((call) => call.args)).toEqual([
      { path: '/tmp/export', generation: 42 },
      { path: '/tmp/export', generation: 42 },
    ])

    context.resolveImport(summary())
    await settle()
    expect(context.service.get()).toEqual({ phase: 'done', summary: summary() })
  })

  it('keeps an import with missing attachments until one completes', async () => {
    const context = setup()
    await context.finish('/tmp/first.zip', INCOMPLETE)
    context.service.dismiss()
    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: INCOMPLETE })

    await context.finish('/tmp/broken.zip', new Error('could not read the zip'))
    context.service.dismiss()
    context.service.showIncomplete()
    expect(context.service.get()).toEqual({ phase: 'done', summary: INCOMPLETE })
    context.service.dismiss()

    await context.finish('/tmp/second.zip', summary())
    context.service.dismiss()
    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })
    context.service.showIncomplete()
    expect(context.service.get().phase).toBe('idle')
  })

  it('downloads only the missing attachments after a finished import', async () => {
    const context = setup()
    await context.finish('/tmp/reflect-v1.zip', INCOMPLETE)
    const ownWrites = context.fileChanges.ownWrites().length

    context.service.retry()

    expect(context.service.get()).toEqual({
      phase: 'running',
      task: 'attachments',
      progress: null,
      cancelling: false,
    })
    expect(context.ipc.calls().at(-1)).toEqual({
      command: 'graph_import_missing_assets',
      args: { paths: ['notes/a.md', 'daily/2026-07-04.md'], generation: 42 },
    })

    await context.settleRetry({
      downloadedAssets: 1,
      notesMissingAssets: [{ path: 'notes/a.md', assets: ['plan'] }],
      notesNotFound: [],
      changedPaths: ['assets/photo.png', 'daily/2026-07-04.md'],
    })

    // Still the summary of the import, with the attachments brought up to date.
    const updated = {
      ...INCOMPLETE,
      downloadedAssets: 1,
      failedAssetDownloads: 1,
      notesMissingAssets: [{ path: 'notes/a.md', assets: ['plan'] }],
    }
    expect(context.service.get()).toEqual({ phase: 'done', summary: updated })
    expect(context.fileChanges.ownWrites().slice(ownWrites)).toEqual([
      ['assets/photo.png'],
      ['daily/2026-07-04.md'],
    ])
    expect(context.refreshes()).toBe(2)

    context.service.retry()
    await context.settleRetry({
      downloadedAssets: 1,
      notesMissingAssets: [],
      notesNotFound: [],
      changedPaths: ['assets/plan.pdf', 'notes/a.md'],
    })
    context.service.dismiss()
    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })
  })

  it('keeps the list when another try at the attachments fails', async () => {
    const context = setup()
    await context.finish('/tmp/reflect-v1.zip', INCOMPLETE)

    context.service.retry()
    await context.settleRetry(new Error('offline'))
    expect(context.service.get()).toEqual({
      phase: 'failed',
      task: 'attachments',
      message: 'offline',
    })

    context.service.retry()
    expect(context.ipc.calls().at(-1)?.command).toBe('graph_import_missing_assets')
    context.service.cancel()
    await context.settleRetry(new Error('import cancelled'))
    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: INCOMPLETE })
  })

  it('keeps a note that moves before its attachments are updated', async () => {
    const context = setup()
    const detach = context.service.attach()
    await context.finish('/tmp/reflect-v1.zip', INCOMPLETE)

    context.service.retry()
    context.noteMove.followHealedMove('notes/a.md', 'notes/kitchen.md')
    await context.settleRetry({
      downloadedAssets: 0,
      notesMissingAssets: [{ path: 'daily/2026-07-04.md', assets: ['photo'] }],
      notesNotFound: ['notes/a.md'],
      changedPaths: [],
    })

    // Most missing attachments first, and the shared one counts once.
    expect(context.service.get()).toEqual({
      phase: 'done',
      summary: {
        ...INCOMPLETE,
        failedAssetDownloads: 2,
        notesMissingAssets: [
          { path: 'notes/kitchen.md', assets: ['plan', 'photo'] },
          { path: 'daily/2026-07-04.md', assets: ['photo'] },
        ],
      },
    })
    detach()
  })

  it('follows a note that moves between its update and the result', async () => {
    const context = setup()
    const detach = context.service.attach()
    await context.finish('/tmp/reflect-v1.zip', INCOMPLETE)

    context.service.retry()
    context.noteMove.followHealedMove('notes/a.md', 'notes/kitchen.md')
    await context.settleRetry({
      downloadedAssets: 1,
      notesMissingAssets: [{ path: 'notes/a.md', assets: ['plan'] }],
      notesNotFound: [],
      changedPaths: ['assets/photo.png', 'notes/a.md', 'daily/2026-07-04.md'],
    })

    expect(context.service.get()).toEqual({
      phase: 'done',
      summary: {
        ...INCOMPLETE,
        downloadedAssets: 1,
        failedAssetDownloads: 1,
        notesMissingAssets: [{ path: 'notes/kitchen.md', assets: ['plan'] }],
      },
    })

    // And once the result is in.
    context.noteMove.followHealedMove('notes/kitchen.md', 'notes/renovation.md')
    expect(context.service.get()).toMatchObject({
      phase: 'done',
      summary: { notesMissingAssets: [{ path: 'notes/renovation.md', assets: ['plan'] }] },
    })
    detach()
  })

  it('drops a note that was deleted', async () => {
    const context = setup()
    await context.finish('/tmp/reflect-v1.zip', INCOMPLETE)

    context.service.retry()
    await context.settleRetry({
      downloadedAssets: 0,
      notesMissingAssets: [{ path: 'daily/2026-07-04.md', assets: ['photo'] }],
      notesNotFound: ['notes/a.md'],
      changedPaths: [],
    })

    expect(context.service.get()).toMatchObject({
      phase: 'done',
      summary: {
        failedAssetDownloads: 1,
        notesMissingAssets: [{ path: 'daily/2026-07-04.md', assets: ['photo'] }],
      },
    })
  })

  it('follows a note with missing attachments when its file moves', async () => {
    const context = setup()
    const detach = context.service.attach()
    await context.finish('/tmp/reflect-v1.zip', INCOMPLETE)
    const moved = [
      { path: 'notes/kitchen.md', assets: ['plan', 'photo'] },
      { path: 'daily/2026-07-04.md', assets: ['photo'] },
    ]

    context.noteMove.followHealedMove('notes/a.md', 'notes/kitchen.md')
    context.noteMove.followHealedMove('notes/other.md', 'notes/else.md')

    expect(context.service.get()).toEqual({
      phase: 'done',
      summary: { ...INCOMPLETE, notesMissingAssets: moved },
    })
    context.service.dismiss()
    expect(context.service.get()).toEqual({
      phase: 'idle',
      incomplete: { ...INCOMPLETE, notesMissingAssets: moved },
    })
    detach()
  })

  it('drops the result when the graph switched mid-import', async () => {
    const context = setup()
    context.service.start('/tmp/reflect-v1.zip')

    context.setGraph({ root: '/graphs/other', name: 'Other', generation: 43 })
    context.resolveImport(summary())
    await settle()

    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })
    expect(context.fileChanges.ownWrites()).toEqual([])
    expect(context.refreshes()).toBe(0)
  })

  it('drops the result when the same graph was reopened mid-import', async () => {
    const context = setup()
    context.service.start('/tmp/reflect-v1.zip')

    context.setGraph({ ...GRAPH, generation: 43 })
    context.resolveImport(summary())
    await settle()

    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })
    expect(context.fileChanges.ownWrites()).toEqual([])
  })

  it('cancels and drops the result when its workspace goes away mid-import', async () => {
    const context = setup()
    const detach = context.service.attach()
    context.service.start('/tmp/reflect-v1.zip')

    detach()
    expect(context.commands()).toEqual(['graph_import_reflect_v1', 'graph_import_cancel'])

    context.resolveImport(summary())
    await settle()

    expect(context.service.get()).toEqual({ phase: 'idle', incomplete: null })
    expect(context.fileChanges.ownWrites()).toEqual([])
    expect(context.refreshes()).toBe(0)
  })

  it('cancels nothing when its workspace goes away while idle', () => {
    const context = setup()
    context.service.attach()()

    expect(context.commands()).toEqual([])
  })
})
