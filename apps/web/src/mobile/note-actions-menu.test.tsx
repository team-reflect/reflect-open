import type { NoteRow } from '@reflect/types'
import type { ReactElement } from 'react'
import type { ShareService } from '@reflect/app'
import {
  frontmatterPatchToYaml,
  isOstensiblyEmptyNoteSource,
  upsertFrontmatter,
  type IndexQueryService,
  type NoteActionsService,
  type NoteDocumentService,
  AppError,
} from '@reflect/core'
import {
  createTestDatabaseService,
  createTestCoreServices,
  type TestCoreServices,
} from '@reflect/core/testing'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { act } from '@/test-utils/act.ts'
import { page } from 'vitest/browser'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { noop } from '@ocavue/utils'
import { createTestNativeChromeHost, type TestNativeChromeHost } from '@reflect/app/testing'
import { ChromeTopBar } from '@/mobile/chrome/chrome-top-bar.tsx'
import { lastChromeState, nativeChromeOptions } from '@/test-utils/native-chrome.tsx'
import { useNoteActions } from './note-actions-menu.tsx'
import {
  createTestToastController,
  withToastController,
  type TestToastController,
} from '@/test-utils/toast.tsx'

// What the app's fakes answer; each test sets them before `mount`.
const getNote = vi.fn<IndexQueryService['getNote']>()
const readNoteSource = vi.fn<NoteDocumentService['readSource']>()
const commitNoteFrontmatter = vi.fn<NoteDocumentService['commitFrontmatter']>()
const shareMock = vi.fn<(data: ShareData) => Promise<void>>()
const SHARED = { title: 'meeting', text: '# Meeting\n' }
const noteSource = { value: '# A\n' }

// The services of the rendered app; set by `mount`.
let core: TestCoreServices
let trash: MockInstance<NoteActionsService['trashOne']>
let noteContent: MockInstance<ShareService['noteContent']>

let currentNoteRow: NoteRow | null
let currentNoteRowSettled: boolean
let toasts: TestToastController

function noteRow(path: string, isPrivate: boolean, title = 'Meeting'): NoteRow {
  return {
    path,
    title,
    dailyDate: null,
    isPrivate,
    gistUrl: null,
    gistStale: false,
  }
}

beforeEach(() => {
  currentNoteRow = noteRow('notes/meeting.md', false)
  currentNoteRowSettled = true
  getNote.mockReset().mockImplementation(() => {
    return currentNoteRowSettled ? Promise.resolve(currentNoteRow ?? undefined) : new Promise(noop)
  })
  noteSource.value = '# A\n'
  readNoteSource.mockReset().mockImplementation(() => Promise.resolve(noteSource.value))
  commitNoteFrontmatter.mockReset().mockImplementation((_path, patch) => {
    return Promise.try(() => {
      const resolved = typeof patch === 'function' ? patch(noteSource.value) : patch
      if (resolved !== null) {
        noteSource.value = upsertFrontmatter(noteSource.value, frontmatterPatchToYaml(resolved))
      }
    })
  })
  shareMock.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'share', { configurable: true, value: shareMock })
})

afterEach(() => {
  Reflect.deleteProperty(navigator, 'share')
})

async function mount(
  path = 'notes/meeting.md',
  onDeleted = vi.fn(),
  nativeHost?: TestNativeChromeHost,
) {
  const created = createTestCoreServices({
    database: createTestDatabaseService(),
    noteDocuments: {
      readSource: readNoteSource,
      readExisting: async (notePath) => await readNoteSource(notePath),
      commitFrontmatter: commitNoteFrontmatter,
      commitSourceEdit: () => Promise.reject(new Error('commitSourceEdit is not stubbed')),
      isOstensiblyEmpty: isOstensiblyEmptyNoteSource,
    },
  })
  vi.spyOn(created.indexQuery, 'getNote').mockImplementation(getNote)
  vi.spyOn(created.indexQuery, 'getPinnedNotes').mockResolvedValue([])
  trash = vi.spyOn(created.noteActions, 'trashOne').mockResolvedValue()
  toasts = createTestToastController()
  const native = nativeHost === undefined ? undefined : nativeChromeOptions(nativeHost)
  const withToasts = withToastController(toasts)
  const view = await renderInApp(<NoteActions path={path} onDeleted={onDeleted} />, {
    appServices: native?.appServices,
    wrapper: (children) => withToasts(native?.wrapper?.(children) ?? children),
    core: created,
    graph: { root: '/g', name: 'g', generation: 7 },
  })
  core = view.core
  noteContent = vi.spyOn(view.appServices.share, 'noteContent').mockReturnValue(SHARED)
  return { view, onDeleted, client: view.queryClient }
}

function NoteActions({ path, onDeleted }: { path: string; onDeleted: () => void }): ReactElement {
  const actions = useNoteActions(path, onDeleted)
  return (
    <ChromeTopBar
      trailing={[
        { id: 'note-actions', title: 'Note actions', icon: 'ellipsis', menu: actions.items },
      ]}
      onAction={actions.runAction}
      title="Note"
    />
  )
}

async function openActions(): Promise<void> {
  await page.getByRole('button', { name: 'Note actions' }).click()
}

/**
 * The note actions through the web menu of the top bar: privacy
 * parity against mocked index state and canonical toggle helpers, so
 * close/reopen and failure rollback are exercised directly. The graph comes
 * from a mutable store so the no-graph failure path can be exercised too.
 */
describe('useNoteActions', () => {
  it('offers Lock Note for a public note, toggles canonically, and closes the menu', async () => {
    const { view } = await mount()

    await openActions()
    await expect.element(view.getByRole('menuitem', { name: 'Lock Note' })).toBeInTheDocument()

    await view.getByRole('menuitem', { name: 'Lock Note' }).click()

    await vi.waitFor(() => {
      expect(commitNoteFrontmatter).toHaveBeenCalledWith('notes/meeting.md', { private: true }, 7)
    })
    await expect.element(view.getByRole('menuitem', { name: 'Lock Note' })).not.toBeInTheDocument()
  })

  it('offers Unlock Note for a private daily note and toggles canonically', async () => {
    currentNoteRow = noteRow('daily/2026-06-10.md', true, 'June 10th, 2026')
    noteSource.value = '---\nprivate: true\n---\n# A\n'
    const { view } = await mount('daily/2026-06-10.md')

    await openActions()
    await expect.element(view.getByRole('menuitem', { name: 'Unlock Note' })).toBeInTheDocument()

    await view.getByRole('menuitem', { name: 'Unlock Note' }).click()

    await vi.waitFor(() => {
      expect(commitNoteFrontmatter).toHaveBeenCalledWith(
        'daily/2026-06-10.md',
        { private: false },
        7,
      )
    })
  })

  it('bridges the privacy label from the toggle result while the index is stale', async () => {
    const { view } = await mount()

    await openActions()
    await view.getByRole('menuitem', { name: 'Lock Note' }).click()
    await vi.waitFor(() => expect(commitNoteFrontmatter).toHaveBeenCalledTimes(1))

    await openActions()
    await expect.element(view.getByRole('menuitem', { name: 'Unlock Note' })).toBeInTheDocument()

    noteSource.value = '---\nprivate: true\n---\n# A\n'
    await view.getByRole('menuitem', { name: 'Unlock Note' }).click()
    await vi.waitFor(() => expect(commitNoteFrontmatter).toHaveBeenCalledTimes(2))

    await openActions()
    await expect.element(view.getByRole('menuitem', { name: 'Lock Note' })).toBeInTheDocument()
  })

  it('shows shared privacy on reopening while a menu write is still pending', async () => {
    const write = Promise.withResolvers<void>()
    commitNoteFrontmatter.mockReturnValueOnce(write.promise)
    const { view } = await mount()
    await openActions()
    await view.getByRole('menuitem', { name: 'Lock Note' }).click()
    await openActions()
    await expect.element(view.getByRole('menuitem', { name: 'Unlock Note' })).toBeInTheDocument()
    write.resolve()
    await write.promise
  })

  it('rolls back stale optimistic privacy state and surfaces failures for retry', async () => {
    commitNoteFrontmatter.mockRejectedValueOnce(new AppError('io', 'disk on fire'))
    const { view } = await mount()

    await openActions()
    await view.getByRole('menuitem', { name: 'Lock Note' }).click()

    await vi.waitFor(() => {
      expect(core.progress.findByLabel('Updating privacy')).toMatchObject({
        status: 'failed',
        message: 'disk on fire',
      })
    })
    await expect.element(view.getByRole('menuitem', { name: 'Lock Note' })).not.toBeInTheDocument()

    await openActions()
    await expect.element(view.getByRole('menuitem', { name: 'Lock Note' })).toBeInTheDocument()
  })

  it('disables the privacy action until the note row query settles', async () => {
    currentNoteRow = null
    currentNoteRowSettled = false
    const { view } = await mount()

    await openActions()
    await expect
      .element(view.getByRole('menuitem', { name: 'Loading Privacy…' }))
      .toHaveAttribute('aria-disabled', 'true')
    expect(commitNoteFrontmatter).not.toHaveBeenCalled()
  })

  it('offers Lock Note for a visible note with no indexed row yet', async () => {
    currentNoteRow = null
    const { view } = await mount()

    await openActions()
    await view.getByRole('menuitem', { name: 'Lock Note' }).click()

    await vi.waitFor(() => {
      expect(commitNoteFrontmatter).toHaveBeenCalledWith('notes/meeting.md', { private: true }, 7)
    })
  })

  it('shows Unpin on reopening while the pin write is still pending', async () => {
    const write = Promise.withResolvers<void>()
    commitNoteFrontmatter.mockReturnValueOnce(write.promise)
    const { view } = await mount()
    await openActions()
    await view.getByRole('menuitem', { name: 'Pin', exact: true }).click()
    await vi.waitFor(() => {
      expect(view.core.noteRows.get().get('notes/meeting.md')).toMatchObject({
        isPinned: true,
      })
    })
    await openActions()
    await expect
      .element(view.getByRole('menuitem', { name: 'Unpin', exact: true }))
      .toBeInTheDocument()
    write.resolve()
    await write.promise
  })

  it('keeps the pin action intact and closes the menu', async () => {
    const { view } = await mount()

    await openActions()
    await view.getByRole('menuitem', { name: 'Pin' }).click()

    await vi.waitFor(() => {
      expect(commitNoteFrontmatter).toHaveBeenCalledWith('notes/meeting.md', { pinned: 1024 }, 7)
    })
    await expect.element(view.getByRole('menuitem', { name: 'Pin' })).not.toBeInTheDocument()
  })

  it('keeps the share action intact and closes the menu', async () => {
    const { view } = await mount()

    await openActions()
    await view.getByRole('menuitem', { name: 'Share' }).click()

    await vi.waitFor(() => expect(shareMock).toHaveBeenCalledWith(SHARED))
    expect(noteContent).toHaveBeenCalledWith('notes/meeting.md')
    await expect.element(view.getByRole('menuitem', { name: 'Share' })).not.toBeInTheDocument()
  })

  it('deletes after confirmation and notifies the screen', async () => {
    const { view, onDeleted } = await mount()
    view.appServices.dialog.setConfirm(true)

    await openActions()
    await view.getByRole('menuitem', { name: 'Delete' }).click()

    await vi.waitFor(() => expect(trash).toHaveBeenCalledWith('notes/meeting.md'))
    expect(view.appServices.dialog.calls()).toMatchObject([
      { kind: 'confirm', options: { title: 'Delete this note?', destructive: true } },
    ])
    expect(onDeleted).toHaveBeenCalledOnce()
  })

  it('shows a toast when a delete from the native menu fails', async () => {
    const host = createTestNativeChromeHost()
    const { onDeleted } = await mount('notes/meeting.md', vi.fn(), host)
    trash.mockRejectedValue(new Error('disk full'))

    await vi.waitFor(() => expect(lastChromeState(host)?.trailing).toHaveLength(1))
    host.sendIntent({ type: 'action', entryId: lastChromeState(host)?.entryId, id: 'delete' })

    await vi.waitFor(() => {
      expect(toasts.open()).toEqual([
        expect.objectContaining({
          type: 'error',
          title: 'Could not delete the note',
          description: 'disk full',
        }),
      ])
    })
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('reports when the graph disappears before delete confirmation', async () => {
    const { view, onDeleted } = await mount()
    const answer = Promise.withResolvers<boolean>()
    vi.spyOn(view.appServices.dialog, 'confirm').mockReturnValue(answer.promise)

    await openActions()
    await view.getByRole('menuitem', { name: 'Delete' }).click()

    // The real trash reports the missing graph.
    trash.mockRestore()
    await act(() => core.graphSession.setGraph(null))
    answer.resolve(true)

    await vi.waitFor(() => {
      expect(toasts.open()).toMatchObject([
        { type: 'error', title: 'Could not delete the note', description: 'No graph is open.' },
      ])
    })
    expect(onDeleted).not.toHaveBeenCalled()
  })
})
