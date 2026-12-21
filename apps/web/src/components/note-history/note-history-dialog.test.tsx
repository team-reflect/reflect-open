import { page, userEvent } from 'vitest/browser'
import { describe, expect, it, vi } from 'vitest'
import type { NoteRevision } from '@reflect/core'
import {
  createTestCoreServices,
  createTestDatabaseService,
  createTestPlatformService,
} from '@reflect/core/testing'
import { NoteHistoryAction } from '@/components/context-sidebar/note-history-action.tsx'
import { NoteHistoryProvider } from '@/providers/note-history-provider.tsx'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { NoteHistoryDialog } from './note-history-dialog.tsx'

const PATH = 'notes/atlas.md'
const NEWER: NoteRevision = {
  oid: 'b2',
  path: PATH,
  timeMs: Date.UTC(2026, 9, 30, 12),
  summary: 'Update Atlas',
}
const OLDER: NoteRevision = {
  oid: 'a1',
  path: 'notes/01j.md',
  timeMs: Date.UTC(2026, 9, 29, 12),
  summary: 'Add Untitled',
}
const TEXT: Record<string, string> = {
  b2: '---\nid: 01j\n---\n# Atlas\n\nnewer words\n\n![plan](attachments/plan.png)\n\n![remote](https://example.com/r.png)\n',
  a1: '---\nid: 01j\n---\n# Untitled\n\nolder words\n',
}

async function renderHistory(options?: { nativeShell?: boolean; revisions?: NoteRevision[] }) {
  const core = createTestCoreServices({
    database: createTestDatabaseService(),
    platform: createTestPlatformService({ isNativeShell: options?.nativeShell ?? true }),
  })
  const revisions = vi.spyOn(core.noteHistory, 'revisions').mockResolvedValue({
    revisions: options?.revisions ?? [NEWER, OLDER],
    nextCursor: null,
  })
  vi.spyOn(core.noteHistory, 'revisionText').mockImplementation((revision) => {
    return Promise.resolve(TEXT[revision.oid] ?? '')
  })
  const restore = vi.spyOn(core.noteHistory, 'restore').mockResolvedValue()
  await renderInApp(
    <NoteHistoryProvider>
      <NoteHistoryAction path={PATH} />
      <NoteHistoryDialog />
    </NoteHistoryProvider>,
    { core, route: { kind: 'note', path: PATH } },
  )
  return { core, restore, revisions }
}

describe('NoteHistoryDialog', () => {
  it('offers note history only in the native app', async () => {
    await renderHistory({ nativeShell: false })

    await expect.element(page.getByRole('button', { name: 'Note history' })).not.toBeInTheDocument()
  })

  it('lists the revisions and previews the newest, then the one the arrow keys select', async () => {
    await renderHistory()

    await page.getByRole('button', { name: 'Note history' }).click()

    await expect.element(page.getByRole('option', { name: /Update Atlas/ })).toBeVisible()
    await expect.element(page.getByRole('option', { name: /Add Untitled/ })).toBeVisible()
    await expect.element(page.getByText('newer words')).toBeVisible()

    await userEvent.keyboard('{ArrowDown}')

    await expect.element(page.getByText('older words')).toBeVisible()
    await expect
      .element(page.getByRole('option', { name: /Add Untitled/ }))
      .toHaveAttribute('aria-selected', 'true')
  })

  it("shows the revision's images from the graph", async () => {
    await renderHistory()
    await userEvent.click(page.getByRole('button', { name: 'Note history' }))

    await expect
      .element(page.getByRole('dialog').getByRole('img', { name: 'plan' }))
      .toHaveAttribute('src', expect.stringContaining('reflect-asset://'))
  })

  it('loads no remote image in a revision', async () => {
    await renderHistory()
    await userEvent.click(page.getByRole('button', { name: 'Note history' }))

    await expect
      .element(page.getByRole('dialog').getByRole('img', { name: 'plan' }))
      .toBeInTheDocument()
    expect(document.querySelector('img[src^="https:"]')).toBeNull()
  })

  it('follows the note when a rename moves it', async () => {
    const { core, revisions } = await renderHistory()
    await userEvent.click(page.getByRole('button', { name: 'Note history' }))
    await expect.element(page.getByRole('option', { name: /Update Atlas/ })).toBeVisible()

    core.noteMove.followHealedMove(PATH, 'notes/atlas-renamed.md')

    await expect.poll(() => revisions.mock.calls.at(-1)?.[0]).toBe('notes/atlas-renamed.md')
  })

  it('restores the selected revision and closes', async () => {
    const { restore } = await renderHistory()
    await page.getByRole('button', { name: 'Note history' }).click()
    await page.getByRole('option', { name: /Add Untitled/ }).click()

    await page.getByRole('button', { name: 'Restore this version' }).click()

    expect(restore).toHaveBeenCalledWith(PATH, OLDER)
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
  })

  it('offers a retry when an older page fails to load', async () => {
    const { revisions } = await renderHistory()
    revisions
      .mockResolvedValueOnce({ revisions: [NEWER], nextCursor: NEWER.oid })
      .mockRejectedValueOnce(new Error('git failed'))
      .mockResolvedValueOnce({ revisions: [OLDER], nextCursor: null })

    await page.getByRole('button', { name: 'Note history' }).click()
    await page.getByRole('button', { name: /Couldn’t load older versions/ }).click()

    await expect.element(page.getByRole('option', { name: /Add Untitled/ })).toBeVisible()
  })

  it('explains an empty history', async () => {
    await renderHistory({ revisions: [] })

    await page.getByRole('button', { name: 'Note history' }).click()

    await expect.element(page.getByText(/No saved versions yet/)).toBeVisible()
  })
})
