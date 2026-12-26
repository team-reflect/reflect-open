import { page, type Locator } from 'vitest/browser'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDialogService, type TestDialogService } from '@reflect/app/testing'
import type { GraphImportSummary } from '@reflect/core'
import {
  createTestDatabaseService,
  createTestCoreServices,
  type TestCoreServices,
} from '@reflect/core/testing'
import { V1ImportProvider } from '@/providers/v1-import-provider.tsx'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { ImportSection } from './import-section.tsx'
import { noop } from '@ocavue/utils'

const IMPORT_COMMAND = 'graph_import_reflect_v1'

let dialog: TestDialogService

beforeEach(() => {
  dialog = createTestDialogService({ files: ['/Users/alex/Downloads/reflect-v1.zip'] })
})

/**
 * The section under the workspace's real Reflect Classic import. Without a
 * `result` the native import never finishes.
 */
async function renderSection(result?: GraphImportSummary): Promise<TestCoreServices> {
  const core = createTestCoreServices({ database: createTestDatabaseService() })
  core.ipc.onCommand(IMPORT_COMMAND, () => result ?? new Promise<never>(noop))
  await renderInApp(<ImportSection />, {
    core,
    appServices: { dialog },
    graph: { generation: 4 },
    wrapper: (children) => <V1ImportProvider>{children}</V1ImportProvider>,
  })
  return core
}

function importCalls(core: TestCoreServices): Record<string, unknown>[] {
  return core.ipc
    .calls()
    .filter((call) => call.command === IMPORT_COMMAND)
    .map((call) => call.args)
}

function importButton(): Locator {
  return page.getByRole('button', { name: 'Import zip...', includeHidden: true })
}

function folderButton(): Locator {
  return page.getByRole('button', { name: 'Import folder...', includeHidden: true })
}

describe('ImportSection', () => {
  it('hands the picked Reflect Classic zip to the import controller', async () => {
    const core = await renderSection()

    await importButton().click()

    await vi.waitFor(() => {
      expect(dialog.calls()).toEqual([
        {
          kind: 'files',
          options: {
            multiple: false,
            title: 'Import Reflect Classic export',
            filters: [{ name: 'Zip archives', extensions: ['zip'] }],
          },
        },
      ])
    })
    await vi.waitFor(() => {
      expect(importCalls(core)).toEqual([
        { path: '/Users/alex/Downloads/reflect-v1.zip', generation: 4 },
      ])
    })
  })

  it('hands a picked unzipped folder to the import controller', async () => {
    dialog.setFolder('/Users/alex/Downloads/reflect-v1')
    const core = await renderSection()

    await folderButton().click()

    await vi.waitFor(() => {
      expect(dialog.calls()).toEqual([
        { kind: 'folder', options: { title: 'Import Reflect Classic export' } },
      ])
      expect(importCalls(core)).toEqual([
        { path: '/Users/alex/Downloads/reflect-v1', generation: 4 },
      ])
    })
  })

  it('brings back the notes with missing attachments', async () => {
    await renderSection({
      importedFiles: 2,
      skippedFiles: 0,
      downloadedAssets: 0,
      failedAssetDownloads: 1,
      notesMissingAssets: [{ path: 'notes/kitchen.md', assets: ['plan'] }],
      renamedFiles: 0,
      mergedFiles: 0,
      changedPaths: ['notes/kitchen.md', 'notes/b.md'],
    })
    await importButton().click()
    await page.getByRole('button', { name: 'Done' }).click()

    await expect.element(page.getByText("1 attachment couldn't be downloaded.")).toBeVisible()
    await page.getByRole('button', { name: 'Show notes' }).click()

    await expect.element(page.getByRole('button', { name: 'kitchen 1 attachment' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Done' })).toHaveFocus()
  })

  it('does nothing when the picker is cancelled', async () => {
    dialog.setFiles(null)
    const core = await renderSection()

    await importButton().click()

    await vi.waitFor(() => expect(dialog.calls()).toHaveLength(1))
    expect(importCalls(core)).toEqual([])
  })

  it('is disabled while an import runs', async () => {
    await renderSection()

    await importButton().click()

    // The running import shows its modal dialog, which hides the section from
    // the accessibility tree.
    await expect.element(importButton()).toBeDisabled()
    await expect.element(folderButton()).toBeDisabled()
  })
})
