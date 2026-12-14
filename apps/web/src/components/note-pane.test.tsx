import { page, userEvent } from 'vitest/browser'
import { Activity, startTransition, useState, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { upsertFrontmatter } from '@reflect/core'
import type { ResolvedArchivedPost } from '@reflect/core/x-archive'
import {
  createTestDatabaseService,
  createTestClockService,
  createTestCoreServices,
  createTestIdService,
  createTestNoteFileService,
  seedNotes,
  type TestCoreServices,
} from '@reflect/core/testing'
import { PaletteProvider } from '@/components/command-palette/palette-provider.tsx'
import { noteEditorHandleFor } from '@/editor/editor-handle-registry.ts'
import { queryClient } from '@/lib/query-client.ts'
import { act } from '@/test-utils/act.ts'
import '@/test-utils/locator.ts'
import { hover, unhover } from '@/test-utils/mouse.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { NotePane } from './note-pane.tsx'
import { noop, sleep } from '@ocavue/utils'

const NEW_NOTE_PATH = 'notes/01arz3ndektsv4rrffq69g5fav.md'

function note(title: string): string {
  return `# ${title}\n\n${title} body\n`
}

function privateNote(title: string): string {
  return `---\nprivate: true\n---\n\n${note(title)}`
}

function archivedPost(id: string, text: string): ResolvedArchivedPost {
  return {
    archive: {
      kind: 'x-post',
      capturedAt: '2026-09-14T00:00:00Z',
      data: {
        id,
        createdAt: '2026-09-14T00:00:00Z',
        author: { name: 'Jack', handle: 'jack' },
        body: [{ type: 'text', text }],
      },
    },
    resources: [],
  }
}

const editor = () => page.locate('.ProseMirror')

interface RenderPaneOptions {
  files: Record<string, string>
  path: string
  /**
   * Files that also have an index row. Default: every file.
   */
  indexed?: readonly string[] | undefined
  autoFocus?: boolean | undefined
  /**
   * Spies go here: the providers read services during the first render.
   */
  prepare?: ((core: TestCoreServices) => void) | undefined
}

async function renderPane(options: RenderPaneOptions) {
  const { files, path, indexed = Object.keys(files), autoFocus, prepare } = options
  const clock = createTestClockService()
  const noteFile = createTestNoteFileService({ files })
  const database = createTestDatabaseService()
  seedNotes(
    database,
    indexed.map((indexedPath) => ({ path: indexedPath, markdown: files[indexedPath] ?? '' })),
  )
  const core = createTestCoreServices({
    database,
    noteFile,
    clock,
    id: createTestIdService({ seed: 'note-pane' }),
  })
  prepare?.(core)
  let setPath: (path: string) => void = noop
  let setPaneHidden: (hidden: boolean) => void = noop
  function Pane(): ReactElement {
    const [panePath, setPanePath] = useState(path)
    const [hidden, setHidden] = useState(false)
    setPath = setPanePath
    setPaneHidden = setHidden
    return (
      <Activity mode={hidden ? 'hidden' : 'visible'}>
        <NotePane path={panePath} autoFocus={autoFocus} />
      </Activity>
    )
  }
  await renderInApp(
    <PaletteProvider>
      <Pane />
    </PaletteProvider>,
    {
      core,
      queryClient,
      graph: { root: '/g', name: 'g', generation: 1 },
      settings: { editorMarkdownSyntax: 'hide' },
    },
  )
  // Switches in a transition, as router navigation does.
  const switchTo = async (nextPath: string, title: string): Promise<void> => {
    startTransition(() => setPath(nextPath))
    await expect.element(page.getByText(`${title} body`)).toBeVisible()
  }
  const hide = async (hidden: boolean): Promise<void> => {
    await act(() => setPaneHidden(hidden))
  }
  return { core, noteFile, clock, switchTo, hide }
}

describe('NotePane', () => {
  describe('note switch', () => {
    it('shows the note it opened, and edits there never take another note’s body', async () => {
      const { noteFile, clock, switchTo } = await renderPane({
        files: {
          'notes/alpha.md': note('Alpha'),
          'notes/beta.md': note('Beta'),
          'notes/gamma.md': note('Gamma'),
        },
        path: 'notes/alpha.md',
        // With no index rows yet, the switch races each note's load.
        indexed: [],
      })
      await expect.element(page.getByText('Alpha body')).toBeVisible()

      await switchTo('notes/beta.md', 'Beta')
      await switchTo('notes/gamma.md', 'Gamma')
      await expect.element(page.getByText('Beta body')).not.toBeInTheDocument()

      const gammaEditor = noteEditorHandleFor(window, 'notes/gamma.md')
      expect(gammaEditor).not.toBeNull()
      // Flush pending effects first: the editor registers its change listener in one.
      await act(noop)
      gammaEditor?.insertMarkdown('typed ')
      await clock.advance(2000)

      const gamma = noteFile.files().get('notes/gamma.md')
      expect(gamma).toContain('typed ')
      expect(gamma).toContain('Gamma body')
      expect(gamma).not.toContain('Beta body')
      expect(noteFile.files().get('notes/beta.md')).toBe(note('Beta'))
    })

    it('shows what was typed when the pane returns to a note', async () => {
      const { noteFile, clock, switchTo } = await renderPane({
        files: { 'notes/alpha.md': note('Alpha'), 'notes/beta.md': note('Beta') },
        path: 'notes/alpha.md',
      })
      await expect.element(page.getByText('Alpha body')).toBeVisible()
      await act(noop)
      const alphaEditor = noteEditorHandleFor(window, 'notes/alpha.md')
      alphaEditor?.setSelection('end')
      alphaEditor?.insertMarkdown('typed ')

      // The switch lands before the save debounce: the edit is still unsaved.
      await switchTo('notes/beta.md', 'Beta')
      await switchTo('notes/alpha.md', 'Alpha')

      expect(editor().element().textContent).toContain('typed')
      await clock.advance(2000)
      expect(noteFile.files().get('notes/alpha.md')).toContain('typed ')
      expect(noteFile.files().get('notes/beta.md')).toBe(note('Beta'))
    })

    it('keeps the next note out of AI until its own privacy is known', async () => {
      const { core, switchTo } = await renderPane({
        files: { 'notes/alpha.md': note('Alpha'), 'notes/beta.md': privateNote('Beta') },
        path: 'notes/alpha.md',
        // Beta is not indexed yet (mid-index, or just synced): its row never resolves.
        indexed: ['notes/alpha.md'],
      })
      await expect.element(page.getByText('Alpha body')).toBeVisible()
      await core.aiProviderConfig.add({
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        apiKey: 'sk-ant-test-1234',
        isDefault: true,
      })
      const transform = vi.spyOn(core.selectionTransform, 'transform')
      const sentFrom = (): unknown[] => {
        return transform.mock.calls.map(([request]) => request.note)
      }
      const runPromptOnSelection = async (): Promise<void> => {
        await editor().click()
        await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}')
        await userEvent.keyboard('{ControlOrMeta>}{Shift>}j{/Shift}{/ControlOrMeta}')
        await userEvent.keyboard('Summarise')
      }

      // The public note offers the menu, and a prompt runs on its text.
      await runPromptOnSelection()
      await expect.element(page.getByText('Run as a prompt')).toBeVisible()
      await userEvent.keyboard('{Enter}')
      await vi.waitFor(() => {
        expect(sentFrom()).toEqual([{ path: 'notes/alpha.md', isPrivate: false }])
      })

      // With no row yet the private note fails closed: no menu, nothing sent.
      await switchTo('notes/beta.md', 'Beta')
      await runPromptOnSelection()
      await expect.element(page.getByText('Run as a prompt')).not.toBeInTheDocument()
      expect(sentFrom()).toHaveLength(1)
    })
  })

  it('shows the selection AI button only when it is on and a provider is set up', async () => {
    const { core } = await renderPane({
      files: { 'notes/alpha.md': note('Alpha') },
      path: 'notes/alpha.md',
    })
    await expect.element(page.getByText('Alpha body')).toBeVisible()
    await core.aiProviderConfig.add({
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      apiKey: 'sk-ant-test-1234',
      isDefault: true,
    })
    const button = page.getByTestId('selection-menu-affordance')
    await editor().click()
    await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}')
    await expect.element(button).toBeVisible()

    await act(() => core.settings.update({ editorSelectionAiButton: false }))
    await expect.element(button).not.toBeInTheDocument()
    await userEvent.keyboard('{ControlOrMeta>}{Shift>}j{/Shift}{/ControlOrMeta}')
    await userEvent.keyboard('Summarise')
    await expect.element(page.getByText('Run as a prompt')).toBeVisible()
    await userEvent.keyboard('{Escape}')

    await act(() => core.settings.update({ editorSelectionAiButton: true }))
    await editor().click()
    await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}')
    await expect.element(button).toBeVisible()
    await act(() => core.aiProviderConfig.remove(core.aiProviderConfig.defaultProvider()?.id ?? ''))
    await expect.element(button).not.toBeInTheDocument()
  })

  describe('hidden pane', () => {
    it('keeps the undo history while it is hidden', async () => {
      const { hide } = await renderPane({
        files: { 'notes/alpha.md': note('Alpha') },
        path: 'notes/alpha.md',
      })
      await expect.element(page.getByText('Alpha body')).toBeVisible()
      await act(noop)
      await editor().click()
      await userEvent.keyboard('typed')
      expect(editor().element().textContent).toContain('typed')

      await hide(true)
      await hide(false)

      await editor().click()
      await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}')
      expect(editor().element().textContent).toBe('AlphaAlpha body')
    })

    it('shows an edit that the session took while the pane was hidden', async () => {
      const { core, noteFile, hide } = await renderPane({
        files: { 'notes/alpha.md': '# Alpha\n\n- [ ] task\n' },
        path: 'notes/alpha.md',
      })
      await expect.element(editor().getByRole('checkbox')).not.toBeChecked()
      const session = core.noteSessions.sessionFor('notes/alpha.md')

      await hide(true)
      await act(() => session.commitSourceEdit((source) => source.replace('[ ]', '[x]')))
      await hide(false)

      await expect.element(editor().getByRole('checkbox')).toBeChecked()
      await editor().click()
      await userEvent.keyboard('typed')
      await act(() => core.noteSessions.flushAll())
      const written = noteFile.files().get('notes/alpha.md')
      expect(written).toContain('[x] ')
      expect(written).toContain('typed')
    })
  })

  describe('initial caret', () => {
    it('starts at the end of the title, so Enter starts the body below it', async () => {
      const path = 'notes/hello.md'
      const { core, noteFile } = await renderPane({
        files: { [path]: '# Hello\n\nWorld\n' },
        path,
        autoFocus: true,
      })
      await expect.element(editor()).toHaveFocus()

      await userEvent.keyboard('{Enter}Body')
      await act(() => core.noteSessions.flushAll())

      expect(noteFile.files().get(path)).toBe('# Hello\n\n- Body\n\nWorld\n')
    })

    it('starts at the document start in a daily note with a leading heading', async () => {
      const path = 'daily/2026-01-05.md'
      const { core, noteFile } = await renderPane({
        files: { [path]: '# Plan\n' },
        path,
        autoFocus: true,
      })
      await expect.element(editor()).toHaveFocus()

      await userEvent.keyboard('My ')
      await act(() => core.noteSessions.flushAll())

      expect(noteFile.files().get(path)).toBe('# My Plan\n')
    })
  })

  describe('lazy creation', () => {
    it('opens a missing new note seeded with an empty focused title, writing nothing', async () => {
      const { core, noteFile } = await renderPane({
        files: {},
        path: NEW_NOTE_PATH,
        autoFocus: true,
      })

      // The caret lands in the seed's empty H1, ghosted "Untitled".
      await expect.element(editor().locate('h1')).toHaveTextContent('')
      await expect.element(editor()).toHaveFocus()
      await act(() => core.noteSessions.flushAll())
      expect(noteFile.writes()).toEqual([])
    })

    it('creates the file once the user types into the seeded note', async () => {
      const { core, noteFile } = await renderPane({
        files: {},
        path: NEW_NOTE_PATH,
        autoFocus: true,
      })
      await expect.element(editor()).toHaveFocus()

      await userEvent.keyboard('Manifesto')
      await act(() => core.noteSessions.flushAll())

      // The file is born with the seed's `id:` frontmatter plus what the user typed.
      expect(noteFile.files().get(NEW_NOTE_PATH)).toMatch(
        /^---\nid: [0-9a-z]{26}\n---\n\n# Manifesto\n$/,
      )
    })

    it('never recreates an arbitrary missing vault path', async () => {
      const { core, noteFile } = await renderPane({
        files: {},
        path: 'Projects/missing.md',
      })

      await expect
        .element(
          page.getByText(/Couldn’t open Projects\/missing\.md: Projects\/missing\.md not found/),
        )
        .toBeVisible()
      await expect.element(editor()).not.toBeInTheDocument()
      await act(() => core.noteSessions.flushAll())
      expect(noteFile.writes()).toEqual([])
    })
  })

  it('tracks an adopted nested note retitle while keeping its path', async () => {
    const path = 'Projects/exist.md'
    const { core, noteFile } = await renderPane({
      files: { [path]: '# Old Title\n' },
      path,
      autoFocus: true,
    })
    await expect.element(editor()).toHaveFocus()

    await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}')
    await userEvent.keyboard('# New Title')
    await act(() => core.noteSessions.flushAll())

    expect(noteFile.files().get(path)).toBe(
      upsertFrontmatter('# New Title\n', { aliases: ['Old Title'] }),
    )
    expect(noteFile.files().get('notes/new-title.md')).toBeUndefined()
  })

  it('previews a linked note when its wiki link is hovered', async () => {
    await renderPane({
      files: {
        'notes/exist.md': '# Hello\n\nWorld [[Other]].\n',
        'notes/other.md': '# Other\n\nOther body\n',
      },
      path: 'notes/exist.md',
    })
    // Park the mouse first: an editor that mounts under it misses the first hover.
    await unhover()
    await hover(editor().getByTestId('wikilink'))
    await expect.element(page.getByText('Other body'), { timeout: 5_000 }).toBeVisible()
  })

  describe('X post preload', () => {
    function resolveArchiveWith(resolve: (postId: string) => Promise<ResolvedArchivedPost | null>) {
      return (core: TestCoreServices): void => {
        vi.spyOn(core.xArchive, 'resolve').mockImplementation(
          async (_generation, postId) => await resolve(postId),
        )
      }
    }

    // Every rendered state is observed before it can paint.
    function watchLoadingCards(): { seen: boolean; stop: () => void } {
      const watch = { seen: false, stop: () => observer.disconnect() }
      const observer = new MutationObserver(() => {
        if (document.querySelector('post-embed-x-post [data-pending]')) watch.seen = true
      })
      observer.observe(document.body, { subtree: true, childList: true, attributes: true })
      return watch
    }

    it('renders archived X posts in the first frame of the editor', async () => {
      const loadingCards = watchLoadingCards()
      await renderPane({
        files: { 'notes/tweets.md': '![](https://x.com/jack/status/101)\n' },
        path: 'notes/tweets.md',
        prepare: resolveArchiveWith(async (postId) => {
          await sleep(50)
          return archivedPost(postId, 'Archived first')
        }),
      })

      await expect.element(page.getByText('Archived first')).toBeVisible()
      loadingCards.stop()
      expect(loadingCards.seen).toBe(false)
    })

    it('mounts the editor once the wait runs out for a slow archive', async () => {
      await renderPane({
        files: { 'notes/slow.md': 'Slow note\n\n![](https://x.com/jack/status/102)\n' },
        path: 'notes/slow.md',
        prepare: resolveArchiveWith(() => new Promise(noop)),
      })

      await expect.element(page.getByText('Slow note')).toBeVisible()
      await expect.element(page.getByText('Loading this post…')).toBeVisible()
    })
  })
})
