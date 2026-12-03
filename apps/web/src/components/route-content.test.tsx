import { page, userEvent } from 'vitest/browser'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { SingleNoteView } from '@/components/single-note-view.tsx'
import { act } from '@/test-utils/act.ts'
import {
  createTestDatabaseService,
  createTestCoreServices,
  createTestIdService,
  createTestNoteFileService,
  type TestNoteFileService,
} from '@reflect/core/testing'
import { PaletteProvider, usePalette } from '@/components/command-palette/palette-provider.tsx'
import { NoteTemplatesProvider } from '@/providers/note-templates-provider.tsx'
import { ShortcutsProvider } from '@/providers/shortcuts-provider.tsx'
import { UpdateProvider } from '@/providers/update-provider.tsx'
import { V1ImportProvider } from '@/providers/v1-import-provider.tsx'
import type { Route } from '@reflect/app'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import '@/test-utils/locator.ts'
import { RouteContent } from './route-content.tsx'

/**
 * The route → view seam (Plan 06): non-daily notes must be just as editable as
 * daily ones. These tests drive the real router → RouteContent → NotePane →
 * save-pipeline stack, real editor included, over the test services.
 */

/**
 * The note files a test seeds before it renders.
 */
let files: Record<string, string>
/**
 * The graph of the last render: the seeded files plus every write.
 */
let noteFile: TestNoteFileService
const NEW_NOTE_PATH = 'notes/01arz3ndektsv4rrffq69g5fav.md'

beforeEach(() => {
  files = {}
})

const editor = () => page.locate('.ProseMirror')

function PaletteProbe(): ReactElement {
  const { open, query } = usePalette()
  return <output data-testid="palette">{JSON.stringify({ open, query })}</output>
}

async function renderRoute(route: Route, ui: ReactElement = <RouteContent />) {
  noteFile = createTestNoteFileService({ files })
  const core = createTestCoreServices({
    database: createTestDatabaseService(),
    noteFile,
    // A seeded id service mints note ids that read as ULIDs, not as numbers.
    id: createTestIdService({ seed: 'route-content' }),
  })
  return await renderInApp(
    <PaletteProvider>
      {/* A bounded viewport, like the app shell's: the stream virtualizes its rows. */}
      <div style={{ height: 800 }}>{ui}</div>
      <PaletteProbe />
    </PaletteProvider>,
    {
      core,
      graph: { root: '/g', name: 'g', generation: 1 },
      settings: { editorMarkdownSyntax: 'hide', allNotesFilterTags: ['book', 'link', 'person'] },
      route,
      // The providers the settings screen reads.
      wrapper: (children) => (
        <UpdateProvider autoCheck={false}>
          <ShortcutsProvider>
            <NoteTemplatesProvider>
              <V1ImportProvider>{children}</V1ImportProvider>
            </NoteTemplatesProvider>
          </ShortcutsProvider>
        </UpdateProvider>
      ),
    },
  )
}

describe('RouteContent', () => {
  it('renders the daily stream for the today route', async () => {
    const view = await renderRoute({ kind: 'today' })
    await expect.element(page.getByTestId('daily-stream')).toBeInTheDocument()
    await view.unmount()
  })

  it('renders the daily stream for a daily route, surviving a malformed date', async () => {
    const view = await renderRoute({ kind: 'daily', date: '2026-02-31' })
    await expect.element(page.getByTestId('daily-stream')).toBeInTheDocument()
    await view.unmount()
  })

  it('renders an existing non-daily note as an editable pane, not the stream', async () => {
    files['notes/exist.md'] = '# Hello\n\nWorld.\n'
    const view = await renderRoute({ kind: 'note', path: 'notes/exist.md' })

    await expect.element(page.getByLabelText('Editing notes/exist.md')).toBeVisible()
    await expect.element(page.getByTestId('daily-stream')).not.toBeInTheDocument()
    await expect.element(editor().locate('h1')).toHaveTextContent('Hello')

    // The navigated-to note takes focus on mount.
    await expect.element(editor()).toHaveFocus()

    await userEvent.keyboard('{Enter}Body')
    await act(() => view.core.noteSessions.flushAll())
    expect(noteFile.files().get('notes/exist.md')).toBe('# Hello\n\n- Body\n\nWorld.\n')
    await view.unmount()
  })

  it('keeps daily notes in SingleNoteView at document start even when they start with an H1', async () => {
    const path = 'daily/2026-12-03.md'
    files[path] = '# Morning Plan\n\nItem.\n'
    const view = await renderRoute(
      { kind: 'daily', date: '2026-12-03' },
      <SingleNoteView path={path} dailyDate="2026-12-03" />,
    )

    await expect.element(editor()).toHaveFocus()
    await userEvent.keyboard('X ')
    await act(() => view.core.noteSessions.flushAll())
    expect(noteFile.files().get(path)).toBe('# X Morning Plan\n\nItem.\n')
    await view.unmount()
  })

  it('preserves the restored scroll offset when navigating back to a scrolled note', async () => {
    const paragraphs = Array.from({ length: 60 }, (_, index) => `Line ${index}`).join('\n\n')
    files['notes/long.md'] = `# Long\n\n${paragraphs}\n`
    files['notes/other.md'] = '# Other\n\nShort body.\n'
    files['notes/third.md'] = '# Third\n\nThird body.\n'
    const view = await renderRoute({ kind: 'note', path: 'notes/long.md' })

    await expect.element(page.getByText('Line 0')).toBeVisible()
    const scrollContainer = editor().element().closest('.overflow-auto') as HTMLElement
    expect(scrollContainer.scrollHeight).toBeGreaterThan(scrollContainer.clientHeight)

    scrollContainer.scrollTop = 400
    scrollContainer.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => {
      expect(view.appServices.navigation.savedScroll()).toBe(400)
    })

    await act(() => view.appServices.navigation.navigate({ kind: 'note', path: 'notes/other.md' }))
    await expect.element(page.getByText('Short body.')).toBeVisible()

    await act(() => view.appServices.navigation.back())
    await expect.element(page.getByText('Line 0')).toBeVisible()
    await vi.waitFor(() => {
      expect(scrollContainer.scrollTop).toBe(400)
    })
    await expect.element(editor()).not.toHaveFocus()

    // A fresh navigation after Back re-enables autofocus at the title end.
    await act(() => view.appServices.navigation.navigate({ kind: 'note', path: 'notes/third.md' }))
    await expect.element(page.getByText('Third body.')).toBeVisible()
    await expect.element(editor()).toHaveFocus()
    await userEvent.keyboard('{Enter}Added')
    await act(() => view.core.noteSessions.flushAll())
    expect(noteFile.files().get('notes/third.md')).toBe('# Third\n\n- Added\n\nThird body.\n')
    await view.unmount()
  })

  it('opens a missing note seeded with an empty focused title, writing nothing', async () => {
    const view = await renderRoute({ kind: 'note', path: NEW_NOTE_PATH })

    await expect.element(page.getByLabelText(`Editing ${NEW_NOTE_PATH}`)).toBeVisible()
    // The seed is an empty H1: the caret lands in it (plain focus, no text
    // to select) and the title placeholder ghosts "Untitled" over the line.
    await expect.element(editor().locate('h1')).toHaveTextContent('')
    await expect.element(editor()).toHaveFocus()

    // Opening never litters the graph — even a forced flush writes nothing.
    await act(() => view.core.noteSessions.flushAll())
    expect(noteFile.writes()).toEqual([])
    expect(noteFile.files().get(NEW_NOTE_PATH)).toBeUndefined()
    await view.unmount()
  })

  it('renders the settings screen for the settings route', async () => {
    const view = await renderRoute({ kind: 'settings', page: 'main' })
    await expect.element(page.getByTestId('settings-screen')).toBeInTheDocument()
    await view.unmount()
  })

  it('renders the chat screen for the chat route, not the stream', async () => {
    const view = await renderRoute({ kind: 'chat', conversationId: null })
    await expect.element(page.getByTestId('chat-screen')).toBeInTheDocument()
    await expect.element(page.getByTestId('daily-stream')).not.toBeInTheDocument()
    await view.unmount()
  })

  it('renders the All Notes screen for the allNotes route, not the stream', async () => {
    const view = await renderRoute({ kind: 'allNotes', tag: null })
    await expect.element(page.getByLabelText('All notes')).toBeVisible()
    await expect.element(page.getByTestId('daily-stream')).not.toBeInTheDocument()
    // The pinned filter tabs come from settings; the table header renders
    // once the (empty) index query settles.
    await expect.element(page.getByRole('button', { name: '#book' })).toBeVisible()
    await expect.element(page.getByText('Subject')).toBeVisible()
    await expect.element(page.getByText('No notes yet.')).toBeVisible()
    await view.unmount()
  })
})
