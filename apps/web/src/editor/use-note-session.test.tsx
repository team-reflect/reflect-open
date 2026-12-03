import { act } from '@/test-utils/act.ts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { upsertFrontmatter, type FileChange } from '@reflect/core'
import {
  createTestDatabaseService,
  createTestCoreServices,
  createTestClockService,
  createTestIndexStoreService,
  createTestLoggerService,
  createTestNoteFileService,
  seedNotes,
  type TestClockService,
  type TestDatabaseService,
  type TestLoggerService,
  type TestNoteFileService,
  typeIntoSession,
} from '@reflect/core/testing'
import { renderHookInApp } from '@/test-utils/render-in-app.tsx'
import type { NoteEditorHandle } from './note-editor.tsx'
import { useNoteSession } from './use-note-session.ts'
import { noop, returnFalse } from '@ocavue/utils'

/**
 * Runs the save debounce and the rename quiet period.
 */
let clock: TestClockService
let logger: TestLoggerService
/**
 * The files of the graph, with a log of every write.
 */
let noteFile: TestNoteFileService
let core: ReturnType<typeof createCore>

/**
 * Run every pending timer, and the timers those arm.
 */
async function runAllTimers(): Promise<void> {
  await clock.advance(60_000)
}

const MANAGED_ID = '01hv3xq7c2dm8k4t9w5e6r1n98'

function managedNote(content: string): string {
  return upsertFrontmatter(content, { id: MANAGED_ID })
}

function fakeEditor(): NoteEditorHandle & { applied: string[] } {
  const applied: string[] = []
  return {
    applied,
    setMarkdown: (markdown) => {
      applied.push(markdown)
    },
    getMarkdown: () => '',
    insertMarkdown: noop,
    focus: noop,
    setSelection: noop,
    getSelection: noop,
    getSelectedText: () => '',
    openSelectionMenu: noop,
    startPendingReplacement: returnFalse,
    appendPendingReplacementText: noop,
    acceptPendingReplacement: noop,
    discardPendingReplacement: noop,
    findNext: noop,
    findPrevious: noop,
  }
}

/**
 * The app of one test: the real document services over `noteFile`, `clock` and `logger`.
 */
function createCore(database: TestDatabaseService) {
  const indexStore = createTestIndexStoreService()
  const moveIndexed = indexStore.moveIndexed.bind(indexStore)
  // Mirrors the Rust command for the paths these tests exercise: a free
  // destination renames (occupied ones refuse, but no test stages that).
  vi.spyOn(indexStore, 'moveIndexed').mockImplementation(async (from, to, generation) => {
    const contents = noteFile.files().get(from)
    if (contents !== undefined && !noteFile.files().has(to)) {
      noteFile.set(to, contents)
    }
    await noteFile.delete(from, generation)
    await moveIndexed(from, to, generation)
  })
  return createTestCoreServices({
    clock,
    logger,
    database,
    noteFile,
    indexStore,
  })
}

beforeEach(() => {
  clock = createTestClockService()
  logger = createTestLoggerService()
  noteFile = createTestNoteFileService({ files: { 'notes/a.md': '# Hello\n' } })
  core = createCore(createTestDatabaseService())
})

/**
 * Render `hook` in the app of the running test, whose graph is open on generation 1.
 */
function mount<Result, Props = undefined>(
  hook: (props?: Props) => Result,
  options?: { initialProps: Props },
) {
  return renderHookInApp(hook, { core, ...options })
}

/**
 * The contents of every note write so far, in order.
 */
function writes(): string[] {
  return noteFile.writes().map((write) => write.contents)
}

/**
 * The current contents of `path`, or `undefined` when no such file exists.
 */
function file(path: string): string | undefined {
  return noteFile.files().get(path)
}

/**
 * Deliver watcher changes to the open documents, and let the reads they start settle.
 */
async function emitChange(changes: FileChange[]): Promise<void> {
  core.fileChanges.emit({ changes, source: 'external' })
  // The test doubles answer in microtasks, so one task later nothing is pending.
  await new Promise((resolve) => setTimeout(resolve))
}

/**
 * The session of `path` and its snapshot, as an object.
 */
function useSessionAndSnapshot(path: string) {
  const [session, snapshot] = useNoteSession(path)
  return { session, snapshot }
}

async function readyHook() {
  const hook = await mount(() => useSessionAndSnapshot('notes/a.md'))
  await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('ready'))
  return hook
}

/**
 * Replace the files of the graph with `files`, and index the notes in `indexed`.
 */
function seedGraph(files: Record<string, string>, indexed: readonly string[] = []): void {
  for (const path of noteFile.files().keys()) {
    void noteFile.delete(path, 1)
  }
  for (const [path, contents] of Object.entries(files)) {
    noteFile.set(path, contents)
  }
  seedNotes(
    core.database,
    indexed.map((path) => ({ path, markdown: files[path] ?? '' })),
  )
}

describe('useNoteSession', () => {
  it('loads the note and seeds the editor content', async () => {
    const { result } = await readyHook()
    expect(result.current.snapshot.loadedContent).toBe('# Hello\n')
    expect(result.current.snapshot.dirty).toBe(false)
  })

  it('debounces edits into an atomic write and clears dirty', async () => {
    const hook = await mount(() => useSessionAndSnapshot('notes/a.md'))
    await act(() => clock.advance(0))
    expect(hook.result.current.snapshot.status).toBe('ready')

    await act(() => typeIntoSession(hook.result.current.session, '# Hello edited\n'))
    expect(hook.result.current.snapshot.dirty).toBe(true)
    expect(writes()).toEqual([])

    await act(() => clock.advance(1000))
    expect(writes()).toEqual(['# Hello edited\n'])
    expect(hook.result.current.snapshot.dirty).toBe(false)
  })

  it('flushAll persists a pending edit without waiting out the debounce (quit path)', async () => {
    const hook = await mount(() => useSessionAndSnapshot('notes/a.md'))
    await act(() => clock.advance(0))
    expect(hook.result.current.snapshot.status).toBe('ready')

    await act(() => typeIntoSession(hook.result.current.session, '# Hello\n\nQuitting\n'))
    expect(writes()).toEqual([]) // still inside the 800ms debounce window

    // The quit path: the registry flush settles only once the write has
    // landed — no timer advance, the way a ⌘Q teardown would run it.
    await act(() => core.noteSessions.flushAll())
    expect(writes()).toEqual(['# Hello\n\nQuitting\n'])
    expect(hook.result.current.snapshot.dirty).toBe(false)
  })

  it('reconciles pending editor input before the editor handle unbinds', async () => {
    const hook = await readyHook()
    const editor = fakeEditor()
    const getMarkdown = vi.fn(() => {
      hook.result.current.session.editorChanged(editor)
      return '# Hello\n\n🧠 Business ideas\n'
    })
    editor.getMarkdown = getMarkdown

    const detachEditor = hook.result.current.session.attachEditor(
      editor,
      hook.result.current.session.editorRevision(),
    )
    await act(() => detachEditor())
    await act(() => core.noteSessions.flushAll())

    expect(getMarkdown).toHaveBeenCalledOnce()
    expect(writes()).toEqual(['# Hello\n\n🧠 Business ideas\n'])
    await hook.unmount()
  })

  it('unmounting flushes the edit and keeps the session for the next mount', async () => {
    const hook = await readyHook()
    const { session } = hook.result.current
    await act(() => typeIntoSession(session, '# Hello\n\nEdited\n'))
    await hook.unmount()
    await act(async () => {})
    expect(writes()).toEqual(['# Hello\n\nEdited\n'])

    const again = await mount(() => useSessionAndSnapshot('notes/a.md'))

    // The first render already holds the note: no loading state.
    expect(again.result.current.session).toBe(session)
    expect(again.result.current.snapshot.status).toBe('ready')
    expect(again.result.current.session.editorSeed()).toBe('# Hello\n\nEdited\n')
    await act(() => clock.advance(1000))
    expect(again.result.current.snapshot.dirty).toBe(false)
  })

  it('takes a new session when the service closed the one it holds', async () => {
    const hook = await readyHook()
    const first = hook.result.current.session

    await act(() => core.noteSessions.releaseAll())
    const second = hook.result.current.session
    expect(second).not.toBe(first)
    await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('ready'))

    await act(() => core.noteSessions.releaseAll())
    expect(hook.result.current.session).not.toBe(second)
    await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('ready'))
    await hook.unmount()
  })

  it('a settled title change rewrites inbound links and records the alias (Plan 07b)', async () => {
    seedGraph(
      {
        'notes/a.md': managedNote('# Old Title\n'),
        'notes/src.md': 'see [[Old Title]]\n',
      },
      ['notes/a.md', 'notes/src.md'],
    )

    const hook = await mount(() => useSessionAndSnapshot('notes/a.md'))
    await act(() => clock.advance(0))
    expect(hook.result.current.snapshot.status).toBe('ready')

    await act(() => typeIntoSession(hook.result.current.session, '# New Title\n'))
    await act(() => clock.advance(1000)) // the rename save lands

    // A settle point (window blur): the rewrite fires without waiting out the
    // quiet period, then the alias lands through the normal save pipeline.
    await act(() => core.noteSessions.flushAll())
    await act(() => runAllTimers())

    expect(file('notes/src.md')).toBe('see [[New Title]]\n')
    // The file followed its title (Plan 17): alias and content move along.
    expect(file('notes/a.md')).toBeUndefined()
    expect(file('notes/new-title.md')).toContain('aliases:')
    expect(file('notes/new-title.md')).toContain('Old Title')
    expect(file('notes/new-title.md')!.endsWith('# New Title\n')).toBe(true)
  })

  it('the pane keeps its moved session when the route follows a move (Plan 17)', async () => {
    seedGraph({ 'notes/a.md': managedNote('# Old Title\n') })

    const hook = await mount(
      ({ path }: { path: string } = { path: 'notes/a.md' }) => {
        return useSessionAndSnapshot(path)
      },
      { initialProps: { path: 'notes/a.md' } },
    )
    await act(() => clock.advance(0))
    expect(hook.result.current.snapshot.status).toBe('ready')
    const sessionBefore = hook.result.current.session

    await act(() => typeIntoSession(hook.result.current.session, '# New Title\n'))
    await act(() => clock.advance(1000)) // save lands
    await act(() => runAllTimers()) // quiet period → rename + move

    expect(core.noteMove.moved()).toEqual([['notes/a.md', 'notes/new-title.md']])
    // Alias frontmatter (the rename's breadcrumb) + content, at the slug path.
    expect(file('notes/new-title.md')).toContain('Old Title')
    expect(file('notes/new-title.md')).toContain('# New Title\n')
    expect(file('notes/a.md')).toBeUndefined()

    // The router (subscribed to the note moves) re-renders the pane with the
    // new path; the hook keeps the moved session — no reload, the same
    // id, so the live editor (and its cursor) survives.
    await hook.rerender({ path: 'notes/new-title.md' })
    await act(async () => {})
    expect(hook.result.current.snapshot.status).toBe('ready')
    expect(hook.result.current.session).toBe(sessionBefore)
    // The privacy subject follows at once, before any edit: a Lock or an
    // external `private: true` that changes no body must still be seen.
    expect(hook.result.current.snapshot.path).toBe('notes/new-title.md')

    // Subsequent edits land on the new path only — nothing resurrects a.md.
    await act(() => typeIntoSession(hook.result.current.session, '# New Title\n\nmore\n'))
    await act(() => clock.advance(1000))
    expect(file('notes/new-title.md')).toContain('# New Title\n\nmore\n')
    expect(file('notes/a.md')).toBeUndefined()

    // Lock reaches the session under its new path, and the privacy subject the
    // pane gates AI on follows it there.
    const locked = await act(() => core.noteActions.togglePrivate('notes/new-title.md'))
    expect(locked).toEqual({ status: 'done', isPrivate: true })
    expect(file('notes/new-title.md')).toContain('private: true')
    expect(hook.result.current.snapshot.path).toBe('notes/new-title.md')
    expect(hook.result.current.snapshot.isPrivate).toBe(true)
    await hook.unmount()
  })

  it('reloads a clean buffer on a real external change', async () => {
    const { result } = await readyHook()
    const editor = fakeEditor()
    result.current.session.attachEditor(editor, result.current.session.editorRevision())

    noteFile.set('notes/a.md', '# Changed outside\n')
    await act(() => emitChange([{ path: 'notes/a.md', kind: 'upsert' }]))
    await vi.waitFor(() => expect(editor.applied).toEqual(['# Changed outside\n']))
    expect(result.current.snapshot.dirty).toBe(false)
  })

  it('flushes the previous note when the path switches (final-flush snapshot)', async () => {
    noteFile.set('notes/b.md', '# Hello\n')

    const hook = await mount(
      ({ path }: { path: string } = { path: 'notes/a.md' }) => useSessionAndSnapshot(path),
      {
        initialProps: { path: 'notes/a.md' },
      },
    )
    await act(() => clock.advance(0))

    // Dirty edit, then switch notes before the debounce fires: the unmount
    // flush must persist the OLD note's buffer to the OLD path.
    await act(() => typeIntoSession(hook.result.current.session, '# Unsaved on A\n'))
    await hook.rerender({ path: 'notes/b.md' })
    await act(() => clock.advance(2000))

    expect(noteFile.getWrites('notes/a.md')).toContain('# Unsaved on A\n')
    expect(noteFile.getWrites('notes/b.md')).toEqual([])
  })

  it('a note switch gives the next note another session id, so its editor remounts', async () => {
    noteFile.set('notes/b.md', '# B\n')
    const hook = await mount(
      ({ path }: { path: string } = { path: 'notes/a.md' }) => useSessionAndSnapshot(path),
      { initialProps: { path: 'notes/a.md' } },
    )
    await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('ready'))
    const idOnA = hook.result.current.session.id

    await hook.rerender({ path: 'notes/b.md' })
    await vi.waitFor(() => expect(hook.result.current.snapshot.loadedContent).toBe('# B\n'))

    // The editor is keyed on the id: reusing A's would leave A's text on
    // screen, wired to B's session.
    expect(hook.result.current.session.id).not.toBe(idOnA)
  })

  it('every render pairs the content shown with the note it belongs to', async () => {
    noteFile.set('notes/b.md', '# B\n')
    const renders: { route: string; editorPath: string | null; content: string | null }[] = []
    const hook = await mount(
      ({ path }: { path: string } = { path: 'notes/a.md' }) => {
        const document = useSessionAndSnapshot(path)
        renders.push({
          route: path,
          editorPath: document.snapshot.path,
          content: document.snapshot.status === 'ready' ? document.snapshot.loadedContent : null,
        })
        return document
      },
      { initialProps: { path: 'notes/a.md' } },
    )
    await vi.waitFor(() => expect(hook.result.current.snapshot.status).toBe('ready'))
    await hook.rerender({ path: 'notes/b.md' })
    await vi.waitFor(() => expect(hook.result.current.snapshot.loadedContent).toBe('# B\n'))

    const owner: Record<string, string> = { '# Hello\n': 'notes/a.md', '# B\n': 'notes/b.md' }
    for (const render of renders) {
      if (render.content !== null) {
        expect(render.editorPath).toBe(owner[render.content])
      }
    }
  })

  it('a same-graph generation bump keeps unsaved edits and saves with the new generation', async () => {
    const hook = await mount(() => useSessionAndSnapshot('notes/a.md'))
    await act(() => clock.advance(0))

    // Reopening the same graph bumps the generation without remounting the
    // pane. The dirty buffer must survive (no dispose/reload-from-disk) and
    // the pending save must carry the NEW generation — a stale one would be
    // rejected by Rust and the edit silently lost.
    await act(() => typeIntoSession(hook.result.current.session, '# Unsaved\n'))
    await act(() => core.graphSession.setGraph({ generation: 2 }))
    expect(hook.result.current.snapshot.dirty).toBe(true)

    await act(() => clock.advance(1000))
    expect(noteFile.writes()).toEqual([
      { path: 'notes/a.md', contents: '# Unsaved\n', generation: 2 },
    ])
    expect(hook.result.current.snapshot.dirty).toBe(false)
  })
})
