import { page, userEvent } from 'vitest/browser'
import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import type { GraphImportProgress, GraphImportSummary, GraphInfo } from '@reflect/core'
import {
  createTestDatabaseService,
  createTestCoreServices,
  createTestGraphSessionService,
  createTestIpcBridgeService,
  seedNotes,
} from '@reflect/core/testing'
import { createTestWindowService } from '@reflect/app/testing'
import { expectLocatorToHaveCount } from '@/test-utils/expect.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { useStore } from '@/lib/use-store.ts'
import { useRouterState } from '@/routing/router.tsx'
import { useV1Import, V1ImportProvider } from './v1-import-provider.tsx'
import { noop, sleep, returnNull } from '@ocavue/utils'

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

const IMPORT_CALL = {
  command: 'graph_import_reflect_v1',
  args: { path: '/tmp/reflect-v1.zip', generation: 42 },
}

function RouteProbe(): ReactElement {
  const { route } = useRouterState()
  return <output data-testid="route">{JSON.stringify(route)}</output>
}

function Probe(): ReactElement {
  const { service, startImport } = useV1Import()
  const state = useStore(service)
  return (
    <button type="button" onClick={() => startImport('/tmp/reflect-v1.zip')}>
      start ({state.phase})
    </button>
  )
}

/**
 * The provider over test services with `GRAPH` open. The native import
 * answers `result`, or stays pending until `pendingImport` settles.
 */
async function renderProvider(result?: GraphImportSummary | Error) {
  const pendingImport = Promise.withResolvers<GraphImportSummary>()
  const ipc = createTestIpcBridgeService({
    commands: {
      graph_import_reflect_v1: () => {
        if (result instanceof Error) {
          throw result
        }
        return result ?? pendingImport.promise
      },
      graph_import_cancel: returnNull,
    },
  })
  const session = createTestGraphSessionService({ state: { status: 'ready', graph: GRAPH } })
  const refreshIndex = vi.spyOn(session, 'refreshIndex').mockImplementation(noop)
  const core = createTestCoreServices({
    database: createTestDatabaseService(),
    ipc,
    graphSession: session,
  })
  const view = await renderInApp(
    <V1ImportProvider>
      <Probe />
    </V1ImportProvider>,
    { core, servicesOnly: true },
  )
  return {
    view,
    ipc,
    session,
    refreshIndex,
    pendingImport,
    ownWrites: () => core.fileChanges.ownWrites(),
    commands: () => ipc.calls().map((call) => call.command),
    emitProgress: (progress: GraphImportProgress) => ipc.emit('import:progress', progress),
  }
}

function startButton() {
  return page.getByRole('button', { name: /start/ })
}

describe('V1ImportProvider', () => {
  it('runs the import and reports the outcome in the dialog', async () => {
    const context = await renderProvider()

    await startButton().click()

    await expect.element(page.getByText('Importing from Reflect Classic')).toBeInTheDocument()
    await expect.element(page.getByText('Reading the export…')).toBeInTheDocument()
    expect(context.ipc.calls()).toEqual([IMPORT_CALL])

    context.emitProgress({
      stage: 'downloading',
      done: 3,
      total: 8,
      downloadedBytes: 0,
      retrying: 0,
    })
    await expect.element(page.getByText('Downloading attachments… 3 of 8')).toBeInTheDocument()

    context.emitProgress({
      stage: 'writing',
      done: 10,
      total: 40,
      downloadedBytes: 0,
      retrying: 0,
    })
    await expect.element(page.getByText('Adding notes… 10 of 40')).toBeInTheDocument()

    context.pendingImport.resolve(summary({ mergedFiles: 1, renamedFiles: 1 }))
    await expect.element(page.getByText('Import complete')).toBeInTheDocument()
    await expect
      .element(
        page.getByText(
          '2 files imported, 1 daily note merged, 1 renamed to avoid a name clash, 1 already present.',
        ),
      )
      .toBeInTheDocument()
    expect(context.ownWrites()).toEqual([['notes/a.md'], ['daily/2026-07-04.md']])
    expect(context.refreshIndex).toHaveBeenCalledTimes(1)

    await page.getByRole('button', { name: 'Done' }).click()
    await expectLocatorToHaveCount(page.getByText('Import complete'), 0)
  })

  it('cannot be dismissed while the import runs', async () => {
    await renderProvider()

    await startButton().click()
    await expect.element(page.getByRole('dialog')).toBeInTheDocument()

    expect(page.getByRole('button', { name: 'Close' }).query()).toBeNull()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByText('Importing from Reflect Classic')).toBeInTheDocument()
  })

  it('cancels the running import and settles back to idle', async () => {
    const context = await renderProvider()

    await startButton().click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()

    expect(context.commands()).toEqual(['graph_import_reflect_v1', 'graph_import_cancel'])
    await expect.element(page.getByRole('button', { name: 'Cancelling…' })).toBeInTheDocument()

    context.pendingImport.reject(new Error('import cancelled'))
    await expectLocatorToHaveCount(page.getByRole('dialog'), 0)
    expect(page.getByText('Import failed').query()).toBeNull()
    expect(context.ownWrites()).toEqual([])
  })

  it('hides Cancel once writing starts (nothing can be aborted safely)', async () => {
    const context = await renderProvider()

    await startButton().click()
    await expect
      .element(page.getByRole('button', { name: 'Cancel', exact: true }))
      .toBeInTheDocument()

    context.emitProgress({
      stage: 'writing',
      done: 1,
      total: 4,
      downloadedBytes: 0,
      retrying: 0,
    })
    await expectLocatorToHaveCount(page.getByRole('button', { name: 'Cancel' }), 0)
  })

  it('surfaces failures with the native message', async () => {
    const context = await renderProvider(new Error('could not read the zip'))

    await startButton().click()

    await expect.element(page.getByText('Import failed')).toBeInTheDocument()
    await expect.element(page.getByText('could not read the zip')).toBeInTheDocument()
    expect(context.refreshIndex).not.toHaveBeenCalled()

    await page.getByRole('button', { name: 'Close' }).click()
    await expectLocatorToHaveCount(page.getByRole('dialog'), 0)
  })

  it('drops the result when the graph switched mid-import', async () => {
    const context = await renderProvider()

    await startButton().click()
    await expect.element(page.getByRole('dialog')).toBeInTheDocument()

    context.session.setState({ graph: { root: '/graphs/other', name: 'Other', generation: 43 } })
    context.pendingImport.resolve(summary())

    await expectLocatorToHaveCount(page.getByRole('dialog'), 0)
    expect(context.ownWrites()).toEqual([])
    expect(context.refreshIndex).not.toHaveBeenCalled()
  })

  it('cancels and drops the result when the workspace unmounts mid-import', async () => {
    const context = await renderProvider()

    await startButton().click()
    await expect.element(page.getByRole('dialog')).toBeInTheDocument()

    await context.view.unmount()
    expect(context.commands()).toEqual(['graph_import_reflect_v1', 'graph_import_cancel'])

    context.pendingImport.resolve(summary())
    await sleep(0)
    expect(context.ownWrites()).toEqual([])
    expect(context.refreshIndex).not.toHaveBeenCalled()
  })

  it('shows movement while a large attachment downloads', async () => {
    const context = await renderProvider()
    await startButton().click()
    const progress = { stage: 'downloading', done: 41, total: 1280 } as const

    context.emitProgress({ ...progress, downloadedBytes: 0, retrying: 0 })
    await expect.element(page.getByText('Downloading attachments… 41 of 1,280')).toBeVisible()
    await expect.element(page.getByText('Connecting…')).toBeVisible()

    context.emitProgress({ ...progress, downloadedBytes: 312 * 1024 * 1024, retrying: 0 })
    await expect.element(page.getByText('312 MB downloaded')).toBeVisible()

    context.emitProgress({ ...progress, downloadedBytes: 313 * 1024 * 1024, retrying: 2 })
    await expect.element(page.getByText('Retrying 2 attachments…')).toBeVisible()
    await expect.element(page.getByText('313 MB downloaded')).toBeVisible()
  })

  it('tries a failed import again with the same export', async () => {
    const context = await renderProvider(new Error('offline'))
    await startButton().click()

    await expect.element(page.getByRole('button', { name: 'Try again' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')

    await vi.waitFor(() => {
      expect(context.ipc.calls()).toEqual([IMPORT_CALL, IMPORT_CALL])
    })
  })

  it('lists the notes with missing attachments and opens them', async () => {
    const result = summary({
      importedFiles: 1204,
      skippedFiles: 0,
      downloadedAssets: 124,
      failedAssetDownloads: 3,
      notesMissingAssets: [
        { path: 'notes/kitchen-2.md', assets: ['plan', 'quote'] },
        { path: 'daily/2024-03-04.md', assets: ['lunch'] },
        { path: 'notes/not-indexed.md', assets: ['plan'] },
      ],
    })
    const database = createTestDatabaseService()
    seedNotes(database, [
      { path: 'notes/kitchen-2.md', markdown: '# Kitchen renovation\n' },
      { path: 'daily/2024-03-04.md', markdown: 'Monday\n' },
    ])
    const core = createTestCoreServices({ database })
    core.ipc.onCommand('graph_import_reflect_v1', () => result)
    await renderInApp(
      <V1ImportProvider>
        <Probe />
        <RouteProbe />
      </V1ImportProvider>,
      { core, graph: { generation: 42 } },
    )

    await startButton().click()

    await expect
      .element(page.getByText('1,204 files imported, 124 attachments downloaded.'))
      .toBeVisible()
    await expect
      .element(
        page.getByText("3 attachments couldn't be downloaded and still link to Reflect Classic:"),
      )
      .toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Done' })).toHaveFocus()
    const list = page.getByRole('list', { name: 'Notes with missing attachments' })
    await expect
      .element(list.getByRole('button', { name: 'Kitchen renovation 2 attachments' }))
      .toBeVisible()
    await expect.element(list.getByRole('button', { name: /March 4th, 2024/ })).toBeVisible()
    await expect.element(list.getByRole('button', { name: /not-indexed/ })).toBeVisible()

    core.ipc.onCommand('graph_import_missing_assets', () => {
      throw new Error('offline')
    })
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.element(page.getByText('Download failed')).toBeVisible()

    core.ipc.onCommand('graph_import_missing_assets', () => {
      return {
        downloadedAssets: 2,
        notesMissingAssets: [{ path: 'notes/kitchen-2.md', assets: ['quote'] }],
        notesNotFound: [],
        changedPaths: [],
      }
    })
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect
      .element(page.getByText('1,204 files imported, 126 attachments downloaded.'))
      .toBeVisible()
    await expectLocatorToHaveCount(list.getByRole('button'), 1)

    await list.getByRole('button', { name: /Kitchen renovation/ }).click()
    await expectLocatorToHaveCount(page.getByRole('dialog'), 0)
    await expect
      .element(page.getByTestId('route'))
      .toHaveTextContent('{"kind":"note","path":"notes/kitchen-2.md"}')
  })

  it('keeps the list up for a note in a new window, unless it opens in this one', async () => {
    const openNoteWindow = vi.fn<(deepLink: string) => Promise<boolean>>()
    const core = createTestCoreServices({ database: createTestDatabaseService() })
    core.ipc.onCommand('graph_import_reflect_v1', () => {
      return summary({
        failedAssetDownloads: 1,
        notesMissingAssets: [{ path: 'notes/a.md', assets: ['plan'] }],
      })
    })
    await renderInApp(
      <V1ImportProvider>
        <Probe />
        <RouteProbe />
      </V1ImportProvider>,
      {
        core,
        graph: { generation: 42 },
        appServices: { window: createTestWindowService({ openNoteWindow }) },
      },
    )
    await startButton().click()
    const note = page
      .getByRole('list', { name: 'Notes with missing attachments' })
      .getByRole('button')

    openNoteWindow.mockResolvedValue(true)
    await note.click({ modifiers: ['ControlOrMeta'] })
    await vi.waitFor(() => {
      expect(openNoteWindow).toHaveBeenCalledExactlyOnceWith('reflect://note/notes%2Fa.md')
    })
    await sleep(0)
    await expect.element(note).toBeVisible()

    openNoteWindow.mockResolvedValue(false)
    await note.click({ modifiers: ['ControlOrMeta'] })
    await expectLocatorToHaveCount(page.getByRole('dialog'), 0)
    await expect
      .element(page.getByTestId('route'))
      .toHaveTextContent('{"kind":"note","path":"notes/a.md"}')
  })
})
