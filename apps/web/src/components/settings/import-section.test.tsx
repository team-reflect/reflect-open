import { page, type Locator } from 'vitest/browser'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDialogService, type TestDialogService } from '@reflect/app/testing'
import {
  createTestDatabaseService,
  createTestCoreServices,
  type TestCoreServices,
} from '@reflect/core/testing'
import { V1ImportProvider } from '@/providers/v1-import-provider.tsx'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { ImportSection } from './import-section.tsx'
import { noop } from '@ocavue/utils'

const IMPORT_COMMAND = 'graph_import_reflect_v1_zip'

let dialog: TestDialogService

beforeEach(() => {
  dialog = createTestDialogService({ files: ['/Users/alex/Downloads/reflect-v1.zip'] })
})

/**
 * The section under the workspace's real Reflect Classic import, whose native import never finishes.
 */
async function renderSection(): Promise<TestCoreServices> {
  const core = createTestCoreServices({ database: createTestDatabaseService() })
  core.ipc.onCommand(IMPORT_COMMAND, () => new Promise<never>(noop))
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
  return page.getByRole('button', { name: /import/i })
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
    await expect
      .element(page.getByRole('button', { name: 'Importing...', includeHidden: true }))
      .toBeDisabled()
  })
})
