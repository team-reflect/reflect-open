import {
  isOstensiblyEmptyNoteSource,
  parseSearchQuery,
  type CoreServices,
  type FilteredSearchHit,
  type NoteDocumentService,
  WritableStore,
} from '@reflect/core'
import { createTestSystemPreferencesService } from '@reflect/app/testing'
import { createTestDatabaseService, createTestCoreServices } from '@reflect/core/testing'
import { queryKeys } from '@/lib/query-client.ts'
import { useQuery } from '@tanstack/react-query'
import { useNoteRows } from '@/hooks/note-row-overlay.ts'
import { useState, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mouse } from 'vitest-browser-commands/playwright'
import { useStore } from '@/lib/use-store.ts'
import { renderInApp, type InAppRenderResult } from '@/test-utils/render-in-app.tsx'
import { act } from '@/test-utils/act.ts'
import { scrollElement } from '@/test-utils/scroll.ts'
import { createTestToastController, withToastController } from '@/test-utils/toast.tsx'
import { NoteRowList } from './note-row-list.tsx'
import { SwipeableNoteRow, type NoteRowModel } from './swipeable-note-row.tsx'
import { noop } from '@ocavue/utils'

const commitNoteFrontmatter = vi.fn<NoteDocumentService['commitFrontmatter']>()

/**
 * Render `ui` in the graph `/g` with reduced motion, so a row closes at once.
 */
function mount(
  ui: ReactNode,
  toasts = createTestToastController(),
): Promise<InAppRenderResult<CoreServices>> {
  const readSource = (): Promise<string> => Promise.resolve('# A\n')
  const core = createTestCoreServices({
    database: createTestDatabaseService(),
    noteDocuments: {
      readSource,
      readExisting: readSource,
      commitFrontmatter: commitNoteFrontmatter,
      commitSourceEdit: () => Promise.reject(new Error('commitSourceEdit is not stubbed')),
      isOstensiblyEmpty: isOstensiblyEmptyNoteSource,
    },
  })
  return renderInApp(ui, {
    core,
    appServices: { systemPreferences: createTestSystemPreferencesService({ reducedMotion: true }) },
    graph: { root: '/g', name: 'g', generation: 1 },
    settings: { dateFormat: 'mdy', timeFormat: '12h' },
    wrapper: withToastController(toasts),
  })
}

/**
 * The scroll position of an open row: the width of its actions.
 */
function getOpenLeft(scroller: HTMLElement): number {
  return scroller.querySelector<HTMLElement>('[data-slot="swipe-row-actions"]')!.offsetWidth
}

async function fullSwipeRow(surface: Element): Promise<HTMLElement> {
  const scroller = surface.closest<HTMLElement>('[data-slot="swipe-row"]')!
  const box = scroller.getBoundingClientRect()
  await mouse.move(box.right - 20, box.top + 10)
  await mouse.down()
  await mouse.move(box.left + 20, box.top + 10, { steps: 10 })
  // Release only after the row has handled the drag.
  await vi.waitFor(() => expect(scroller).toHaveAttribute('data-active'))
  await new Promise((resolve) => requestAnimationFrame(resolve))
  await mouse.up()
  return scroller
}

/**
 * Swipe the row around `surface` open the way a finger leaves it.
 */
async function swipeRow(surface: Element): Promise<HTMLElement> {
  const scroller = surface.closest<HTMLElement>('[data-slot="swipe-row"]')!
  await scrollElement({ element: scroller, left: getOpenLeft(scroller), touch: true })
  return scroller
}

const onOpen = vi.fn()
const onTogglePin = vi.fn()
const onDelete = vi.fn()

function row(overrides: Partial<NoteRowModel> = {}): NoteRowModel {
  return {
    path: 'notes/alpha.md',
    titleSegments: [{ text: 'Alpha', highlighted: false }],
    mtime: new Date(2020, 0, 1).getTime(),
    isPinned: false,
    canDelete: true,
    snippet: [{ text: 'First line', highlighted: false }],
    ...overrides,
  }
}

function SwipeHarness({ note = row() }: { note?: NoteRowModel }): ReactElement {
  const [revealedRow] = useState(() => new WritableStore<string | null>(null))
  return (
    <div style={{ width: 360 }}>
      <SwipeableNoteRow
        row={note}
        revealedRow={revealedRow}
        onOpen={onOpen}
        onTogglePin={onTogglePin}
        onDelete={onDelete}
      />
    </div>
  )
}

const mobileKey = queryKeys.index.allNotesSearch('/g', parseSearchQuery(''), {
  hybrid: false,
  pinnedFirst: true,
})

function CachedNoteList(): ReactElement {
  const { data } = useQuery<FilteredSearchHit[]>({
    queryKey: mobileKey,
    queryFn: () => [],
    enabled: false,
  })
  const hits = useNoteRows(data) ?? []
  return <NoteRowList rows={hits.map((hit) => row({ isPinned: hit.isPinned }))} onOpen={onOpen} />
}

function StoreNoteList({ store }: { store: WritableStore<NoteRowModel[]> }): ReactElement {
  return (
    <div style={{ width: 360, height: 300, display: 'flex' }}>
      <NoteRowList rows={useStore(store)} onOpen={onOpen} />
    </div>
  )
}

function createRowStore(): WritableStore<NoteRowModel[]> {
  return new WritableStore([
    row({ path: 'notes/alpha.md' }),
    row({ path: 'notes/beta.md', titleSegments: [{ text: 'Beta', highlighted: false }] }),
  ])
}

beforeEach(() => {
  onOpen.mockReset()
  onTogglePin.mockReset()
  onDelete.mockReset()
  commitNoteFrontmatter.mockReset().mockResolvedValue(undefined)
})

describe('NoteRowList', () => {
  it('a swipe pin updates the row marker through the overlay while persistence is pending', async () => {
    const write = Promise.withResolvers<void>()
    commitNoteFrontmatter.mockReturnValueOnce(write.promise)
    const view = await mount(
      <div style={{ width: 360, height: 300, display: 'flex' }}>
        <CachedNoteList />
      </div>,
    )
    const client = view.queryClient
    client.setQueryData<FilteredSearchHit[]>(mobileKey, [
      {
        path: 'notes/alpha.md',
        title: 'Alpha',
        highlightedTitle: 'Alpha',
        dailyDate: null,
        snippet: null,
        preview: '',
        mtime: 0,
        isPinned: false,
        isPrivate: false,
        tags: [],
      },
    ])
    await expect
      .element(view.getByRole('button', { name: /Alpha.*First line/ }))
      .toBeInTheDocument()
    const surface = view.getByRole('button', { name: /Alpha.*First line/ }).element()
    await swipeRow(surface)
    await view.getByRole('button', { name: 'Pin Alpha', exact: true }).click()
    await vi.waitFor(() => {
      expect(view.core.noteRows.get().get('notes/alpha.md')).toMatchObject({
        isPinned: true,
      })
    })
    await expect.element(view.getByText('Pinned', { exact: true })).toBeInTheDocument()
    expect(commitNoteFrontmatter).toHaveBeenCalledWith('notes/alpha.md', { pinned: 1024 }, 1)
    write.resolve()
    await write.promise
  })

  it('renders title search matches with the snippet highlight treatment', async () => {
    const row: NoteRowModel = {
      path: 'notes/tim-maccaw.md',
      titleSegments: [
        { text: 'Tim Mac', highlighted: true },
        { text: 'Caw', highlighted: false },
      ],
      mtime: new Date(2020, 0, 1).getTime(),
      isPinned: false,
      canDelete: true,
      snippet: [],
    }

    const view = await mount(<NoteRowList rows={[row]} onOpen={noop} />)
    const match = view.getByText('Tim Mac')

    await expect.element(match).toBeInTheDocument()
    await vi.waitFor(() => expect(match.element().tagName).toBe('MARK'))
    await expect.element(match).toHaveClass('bg-primary/15')
    await expect.element(view.getByRole('button')).toMatchTextContent('Tim MacCaw')
  })

  it('closes an open row when its note surface is tapped', async () => {
    const view = await mount(<SwipeHarness />)
    const surface = view.getByRole('button', { name: /Alpha.*First line/ }).element()
    const scroller = await swipeRow(surface)
    // A tap leaves the row where it is; a locator click would scroll it into view first.
    await act(() => (surface as HTMLElement).click())

    await vi.waitFor(() => {
      expect(view.getByRole('button', { name: 'Delete Alpha' }).query()).toBeNull()
    })
    expect(scroller.scrollLeft).toBe(0)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('runs the revealed delete action without opening the note', async () => {
    const view = await mount(<SwipeHarness />)
    const surface = view.getByRole('button', { name: /Alpha.*First line/ }).element()
    await swipeRow(surface)
    // In place, like a tap: a locator click scrolls the button into view first.
    const remove = view.getByRole('button', { name: 'Delete Alpha' }).element() as HTMLElement
    await act(() => remove.click())

    expect(onDelete).toHaveBeenCalledOnce()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('does not offer delete for a daily note', async () => {
    const view = await mount(
      <SwipeHarness note={row({ path: 'daily/2026-08-15.md', canDelete: false })} />,
    )
    const surface = view.getByRole('button', { name: /Alpha.*First line/ }).element()
    await swipeRow(surface)

    await expect.element(view.getByRole('button', { name: 'Pin Alpha' })).toBeInTheDocument()
    expect(view.getByRole('button', { name: 'Delete Alpha' }).query()).toBeNull()
  })

  it('closes an open row when the list scrolls', async () => {
    const rows = Array.from({ length: 20 }, (_, index) => {
      return row({
        path: `notes/n${index}.md`,
        titleSegments: [{ text: `Note ${index}`, highlighted: false }],
      })
    })
    const view = await mount(
      <div style={{ width: 360, height: 300, display: 'flex' }}>
        <NoteRowList rows={rows} onOpen={onOpen} />
      </div>,
    )
    await expect.element(view.getByRole('button', { name: /Note 0/ })).toBeInTheDocument()
    const surface = view.getByRole('button', { name: /Note 0/ }).element()
    const scroller = await swipeRow(surface)
    await expect.element(view.getByRole('button', { name: 'Delete Note 0' })).toBeInTheDocument()

    await scrollElement({ element: scroller.closest('ul')!.parentElement!, top: 40 })

    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0))
    expect(view.getByRole('button', { name: 'Delete Note 0' }).query()).toBeNull()
  })
  it('asks before a full swipe delete, and keeps the note on Cancel', async () => {
    const view = await mount(<StoreNoteList store={createRowStore()} />)
    const trashOne = vi.spyOn(view.core.noteActions, 'trashOne').mockResolvedValue(undefined)
    await expect.element(view.getByRole('button', { name: /Alpha/ })).toBeInTheDocument()
    const scroller = await fullSwipeRow(view.getByRole('button', { name: /Alpha/ }).element())

    await vi.waitFor(() => {
      expect(view.appServices.dialog.calls()).toMatchObject([
        { kind: 'confirm', options: { title: 'Delete this note?', destructive: true } },
      ])
    })
    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0))
    expect(trashOne).not.toHaveBeenCalled()
  })

  it('does not full swipe a daily note', async () => {
    const view = await mount(
      <SwipeHarness note={row({ path: 'daily/2026-08-15.md', canDelete: false })} />,
    )
    const scroller = await fullSwipeRow(
      view.getByRole('button', { name: /Alpha.*First line/ }).element(),
    )

    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(getOpenLeft(scroller)))
    expect(onTogglePin).not.toHaveBeenCalled()
  })

  it('animates a deleted row out, and removes it once the delete is done', async () => {
    const store = createRowStore()
    const view = await mount(<StoreNoteList store={store} />)
    view.appServices.dialog.setConfirm(true)
    const deleted = Promise.withResolvers<void>()
    const trashOne = vi
      .spyOn(view.core.noteActions, 'trashOne')
      .mockImplementation(async (path) => {
        store.set(store.get().filter((note) => note.path !== path))
        await deleted.promise
      })
    await expect.element(view.getByRole('button', { name: /Alpha/ })).toBeInTheDocument()
    const surface = view.getByRole('button', { name: /Alpha/ }).element()
    const item = surface.closest('li')!
    await fullSwipeRow(surface)

    await vi.waitFor(() => expect(item).toHaveAttribute('data-leaving'))
    await vi.waitFor(() => expect(trashOne).toHaveBeenCalledWith('notes/alpha.md'))
    // The list keeps the row while the delete runs.
    expect(item.isConnected).toBe(true)

    deleted.resolve()
    await vi.waitFor(() => expect(item.isConnected).toBe(false))
    await expect.element(view.getByRole('button', { name: /Beta/ })).toBeInTheDocument()
  })

  it('puts the row back and shows a toast when the delete fails', async () => {
    const toasts = createTestToastController()
    const view = await mount(<StoreNoteList store={createRowStore()} />, toasts)
    view.appServices.dialog.setConfirm(true)
    vi.spyOn(view.core.noteActions, 'trashOne').mockRejectedValue(new Error('Disk full'))
    await expect.element(view.getByRole('button', { name: /Alpha/ })).toBeInTheDocument()
    const surface = view.getByRole('button', { name: /Alpha/ }).element()
    const item = surface.closest('li')!
    await fullSwipeRow(surface)

    await vi.waitFor(() => {
      expect(toasts.open()).toMatchObject([
        { type: 'error', title: 'Could not delete the note', description: 'Disk full' },
      ])
    })
    expect(item.isConnected).toBe(true)
    expect(item).not.toHaveAttribute('data-leaving')
    expect(item.parentElement).not.toHaveAttribute('data-leave-list')
  })
})
