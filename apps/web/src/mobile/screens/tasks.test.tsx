import { useState, type ReactNode } from 'react'
import { page, userEvent, type Locator } from 'vitest/browser'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  createTestDatabaseService,
  createTestCoreServices,
  makeOpenTask as task,
  TestTaskIndex,
  type TestCoreServices,
  type TestHapticsService,
  type TestStorageService,
} from '@reflect/core/testing'
import type { OpenTask } from '@reflect/core'
import { createTestSystemPreferencesService } from '@reflect/app/testing'
import { useRouterActions, useRouterState } from '@/routing/router.tsx'
import { swipeDrawerClosed } from '@/test-utils/drawer.ts'
import '@/test-utils/locator.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { spyOnTaskWrites, type TaskAction, type TaskWriteSpies } from '@/test-utils/task-writes.ts'
import { act } from '@/test-utils/act.ts'
import { scrollElement } from '@/test-utils/scroll.ts'
import { MobileTasks } from './tasks.tsx'
import { noop, returnFalse, sleep } from '@ocavue/utils'

let haptics: TestHapticsService

/**
 * The mobile Tasks tab (V1 mobile's third tab over Plan 18 data): desktop's
 * groups and guarded write-backs with a touch surface — checkbox toggles,
 * the quick-edit sheet (edit / schedule / complete / convert / open note /
 * delete), the filter sheet, and "+" add. The task service's reads and writes
 * are spied, like the desktop screen's tests; the sheet's markdown
 * editor is a textarea stand-in; grouping/merge
 * rules are unit-tested in task-visibility.test.ts.
 */

const editorProbe = vi.hoisted(() => ({ focusCalls: 0 }))

// The sheet hosts the real markdown editor (desktop's inline task-editor
// surface), which is covered separately. This stand-in is a
// textarea over the same NoteEditor contract: uncontrolled seed from
// `initialContent`, `onDocChange` on each edit, a **silent** `setMarkdown`
// (no `onDocChange` echo, matching meowdown), plus probes for focus and wiki-link
// clicks. Children (the Enter keymap) need the ProseKit context, so they are
// not rendered.
vi.mock('@/editor/note-editor.tsx', async () => {
  const { useEffect, useRef } = await import('react')
  return {
    NoteEditor: ({
      initialContent,
      onDocChange,
      onWikiLinkClick,
      handleRef,
    }: {
      initialContent: string
      onDocChange?: () => void
      onWikiLinkClick?: (options: { target: string; openInNewWindow: boolean }) => void
      handleRef?: (
        handle: import('@/editor/note-editor.tsx').NoteEditorHandle | null,
      ) => void | (() => void)
    }) => {
      const areaRef = useRef<HTMLTextAreaElement | null>(null)
      useEffect(() => {
        const cleanup = handleRef?.({
          getMarkdown: () => areaRef.current?.value ?? '',
          setMarkdown: (markdown) => {
            if (areaRef.current !== null) {
              areaRef.current.value = markdown
            }
          },
          insertMarkdown: noop,
          focus: () => {
            editorProbe.focusCalls += 1
          },
          setSelection: noop,
          getSelectedText: () => '',
          openSelectionMenu: noop,
          startPendingReplacement: returnFalse,
          appendPendingReplacementText: noop,
          acceptPendingReplacement: noop,
          discardPendingReplacement: noop,
          findNext: noop,
          findPrevious: noop,
        })
        return () => {
          if (typeof cleanup === 'function') {
            cleanup()
          } else {
            handleRef?.(null)
          }
        }
      }, [handleRef])
      return (
        <>
          <textarea
            ref={areaRef}
            aria-label="Task text"
            defaultValue={initialContent}
            onChange={() => onDocChange?.()}
          />
          {onWikiLinkClick !== undefined ? (
            <button
              type="button"
              onClick={() => onWikiLinkClick({ target: 'Other Note', openInNewWindow: false })}
            >
              fake-wikilink
            </button>
          ) : null}
        </>
      )
    },
  }
})

// The screen runs on the real `TaskService` of the test app services. Each
// test supplies the rows the index returns through `getOpenTasks` and
// `getCompletedTasks`, and steers the writes through the spies.
let getOpenTasks: Mock<() => Promise<OpenTask[]>>
let getCompletedTasks: Mock<() => Promise<OpenTask[]>>
let writeTask: TaskWriteSpies['writeTask']
let insertTask: TaskWriteSpies['insertTask']

type TaskActionKind = TaskAction['kind']

function isWrite(actions: readonly TaskAction[], kinds: readonly TaskActionKind[]): boolean {
  return actions.length === kinds.length && actions.every((action, i) => action.kind === kinds[i])
}

/**
 * The `writeTask` calls whose actions are exactly `kinds`, e.g. `('setMarkdown', 'toggle')`.
 */
function writesOf(...kinds: TaskActionKind[]): unknown[][] {
  return writeTask.mock.calls.filter((call) => isWrite(call[1], kinds))
}

/**
 * Narrow a queried element to the editor stub's textarea so `.value` typechecks.
 */
function asTextArea(element: Element): HTMLTextAreaElement {
  if (!(element instanceof HTMLTextAreaElement)) {
    throw new TypeError('expected a textarea')
  }
  return element
}

function RouteProbe(): ReactNode {
  const { route } = useRouterState()
  return <output data-testid="route">{JSON.stringify(route)}</output>
}

/**
 * A button that navigates to the Tasks route again.
 */
function ArriveAgain(): ReactNode {
  const { navigate } = useRouterActions()
  return (
    <button type="button" onClick={() => navigate({ kind: 'tasks' })}>
      Arrive again
    </button>
  )
}

/**
 * The scroll container of the task list.
 */
function getScroller(view: { getByRole: (role: 'list') => Locator }): HTMLElement {
  return view.getByRole('list').element().parentElement!
}

/**
 * Holds the search text the way the shell does.
 */
function ShellTasks(): ReactNode {
  const [query, setQuery] = useState('')
  return <MobileTasks query={query} onQueryChange={setQuery} />
}

/**
 * The screen under a button that unmounts and mounts it again.
 */
function RemountableTasks(): ReactNode {
  const [shown, setShown] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setShown((value) => !value)}>
        Remount
      </button>
      {shown ? <ShellTasks /> : null}
    </>
  )
}

function renderScreen(screen: ReactNode = <ShellTasks />) {
  return renderInApp(
    <>
      {screen}
      <RouteProbe />
    </>,
    {
      core,
      // Reduced motion: a row closes with an instant scroll, not a smooth one.
      appServices: {
        systemPreferences: createTestSystemPreferencesService({ reducedMotion: true }),
      },
      graph: { root: '/g', name: 'g', generation: 1 },
      settings: {
        dateFormat: 'mdy',
        weekStartDay: 'monday',
        editorMarkdownSyntax: 'hide',
        editorSpellCheck: false,
      },
    },
  ).then((view) => {
    const find = async (locator: Locator): Promise<Element> => {
      await expect.element(locator).toBeInTheDocument()
      return locator.element()
    }
    return Object.assign(view, {
      findAllByText: async (...args: Parameters<typeof view.getByText>) => {
        const locator = view.getByText(...args)
        await expect.poll(() => locator.elements().length).toBeGreaterThan(0)
        return locator.elements()
      },
      findByRole: (...args: Parameters<typeof view.getByRole>) => find(view.getByRole(...args)),
      findByText: (...args: Parameters<typeof view.getByText>) => find(view.getByText(...args)),
      getAllByText: (...args: Parameters<typeof view.getByText>) => {
        return view.getByText(...args).elements()
      },
      queryByLabelText: (...args: Parameters<typeof view.getByLabelText>) => {
        return view.getByLabelText(...args).query()
      },
      queryByRole: (...args: Parameters<typeof view.getByRole>) => view.getByRole(...args).query(),
      queryByText: (...args: Parameters<typeof view.getByText>) => view.getByText(...args).query(),
    })
  })
}

const waitFor = vi.waitFor

/**
 * Swipe a row open the way a finger leaves it, and return its scroller.
 */
async function revealSwipeActions(
  view: Awaited<ReturnType<typeof renderScreen>>,
  label: string,
): Promise<HTMLElement> {
  const body = await view.findByRole('button', { name: `Edit: ${label}` })
  const scroller = body.closest<HTMLElement>('[data-slot="swipe-row"]')!
  await scrollElement({ element: scroller, left: getOpenLeft(scroller), touch: true })
  return scroller
}

/**
 * The scroll position of an open row: the width of its actions.
 */
function getOpenLeft(scroller: HTMLElement): number {
  return scroller.querySelector<HTMLElement>('[data-slot="swipe-row-actions"]')!.offsetWidth
}

let storage: TestStorageService

let core: TestCoreServices

beforeEach(async () => {
  await page.viewport(375, 700)
  // A fresh service per test, so its recently-completed set starts empty.
  core = createTestCoreServices({
    database: createTestDatabaseService(),
  })
  const { tasks } = core
  getOpenTasks = vi.fn<() => Promise<OpenTask[]>>().mockResolvedValue([])
  getCompletedTasks = vi.fn<() => Promise<OpenTask[]>>().mockResolvedValue([])
  const taskIndex = new TestTaskIndex(core.database, getOpenTasks, getCompletedTasks)
  const spies = spyOnTaskWrites(tasks.commands, taskIndex)
  writeTask = spies.writeTask
  insertTask = spies.insertTask
  storage = core.storage
  haptics = core.mobile.haptics
  // Today is 2026-06-14.
  core.clock.setNow(new Date(2026, 5, 14, 12).getTime())
  // A wiki-link tap resolves to this note.
  vi.spyOn(core.noteCreation, 'resolveOrCreateNoteWithTitle').mockResolvedValue({
    kind: 'resolved',
    path: 'notes/other.md',
  })
  editorProbe.focusCalls = 0
})

describe('MobileTasks', () => {
  it('renders desktop’s groups with counts and source dates', async () => {
    getOpenTasks.mockResolvedValue([
      task({
        text: 'jotted today',
        dailyDate: '2026-06-14',
        notePath: 'daily/2026-06-14.md',
        astPath: [0],
      }),
      task({
        text: 'late',
        dueDate: '2026-06-01',
        dailyDate: '2026-06-01',
        notePath: 'daily/2026-06-01.md',
        astPath: [0],
      }),
      task({ text: 'undated', astPath: [0] }),
    ])
    const view = await renderScreen()

    await view.findByText('Current')
    view.getByText('Overdue')
    // The undated task groups under its source note's title.
    view.getByRole('button', { name: 'N' })
    // Date buckets show the source note's compact date on the row.
    view.getByText('6/1/2026')
    await view.unmount()
  })

  it('renders one read-only breadcrumb per consecutive task context', async () => {
    getOpenTasks.mockResolvedValue([
      task({ astPath: [2], text: 'first', breadcrumbs: ['Project', 'Release'] }),
      task({ astPath: [20], text: 'second', breadcrumbs: ['Project', 'Release'] }),
      task({ astPath: [40], text: 'third', breadcrumbs: ['Project', 'Later'] }),
      task({ astPath: [60], text: 'fourth', breadcrumbs: ['Project', 'Release'] }),
    ])
    const view = await renderScreen()

    expect(await view.findAllByText('Project → Release')).toHaveLength(2)
    expect(view.getAllByText('Project → Later')).toHaveLength(1)
    expect(view.queryByRole('button', { name: 'Project → Release' })).toBeNull()
    await view.unmount()
  })

  it('shows the full heading chain and hides only a lone Tasks parent', async () => {
    getOpenTasks.mockResolvedValue([
      task({ astPath: [2], text: 'chore task', breadcrumbs: ['Home', 'House chore'] }),
      task({ astPath: [5], text: 'project task', breadcrumbs: ['Tasks', 'Kitchen'] }),
      task({ astPath: [8], text: 'lone task', breadcrumbs: ['Tasks'] }),
    ])
    const view = await renderScreen()

    await view.findByText('Home → House chore')
    await view.findByText('Tasks → Kitchen')
    await view.findByText('lone task')
    expect(view.getAllByText('Tasks', { exact: true })).toHaveLength(0)
    await view.unmount()
  })

  it('keeps matching heading contexts separate across source notes in date buckets', async () => {
    getOpenTasks.mockResolvedValue([
      task({
        notePath: 'notes/a.md',
        astPath: [1],
        text: 'tidy desk',
        dailyDate: '2026-06-14',
        breadcrumbs: ['House chore'],
      }),
      task({
        notePath: 'notes/b.md',
        astPath: [1],
        text: 'water plants',
        dailyDate: '2026-06-14',
        breadcrumbs: ['House chore'],
      }),
    ])
    const view = await renderScreen()

    await view.findByText('water plants')
    expect(view.getAllByText('House chore')).toHaveLength(2)
    await view.unmount()
  })

  it('toggles a task from its checkbox and keeps it struck until archived', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Complete: buy milk' }))

    expect(haptics.impacts()).toBe(1)
    expect(writesOf('toggle')).toHaveLength(1)
    // V1's middle state: the completed row stays visible, struck, reopenable.
    await view.findByRole('button', { name: 'Reopen: buy milk' })

    // Archive hides this session's completed rows.
    await user.click(view.getByRole('button', { name: 'Archive 1 completed' }))
    expect(haptics.impacts()).toBe(2)
    await waitFor(() => expect(view.queryByText('buy milk')).toBeNull())
    await view.unmount()
  })

  it('fires light haptics for task list controls', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    expect(haptics.impacts()).toBe(1)

    await swipeDrawerClosed()
    await user.click(view.getByRole('button', { name: 'Task filters' }))
    expect(haptics.impacts()).toBe(2)

    await user.click(view.getByRole('checkbox', { name: 'Current' }))
    expect(haptics.impacts()).toBe(3)

    await swipeDrawerClosed()
    await user.click(view.getByRole('button', { name: 'New task' }))
    expect(haptics.impacts()).toBe(4)
    await view.unmount()
  })

  it('commits an edited draft when the quick-edit sheet is dismissed', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    const input = asTextArea(view.getByRole('textbox', { name: 'Task text' }).element())
    expect(input.value).toBe('buy milk')

    await user.clear(input)
    await user.type(input, 'buy oat milk')
    await swipeDrawerClosed()

    expect(writesOf('setMarkdown')).toHaveLength(1)
    expect(writeTask).toHaveBeenCalledWith(expect.anything(), [
      { kind: 'setMarkdown', markdown: 'buy oat milk' },
    ])
    await view.unmount()
  })

  it('does not write when the sheet closes with an untouched draft', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    await swipeDrawerClosed()

    expect(writesOf('setMarkdown')).toHaveLength(0)
    expect(writesOf('remove')).toHaveLength(0)
    await view.unmount()
  })

  it('deletes the task when the sheet is dismissed with an emptied draft', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    await user.clear(view.getByRole('textbox', { name: 'Task text' }))
    await swipeDrawerClosed()

    expect(writesOf('remove')).toHaveLength(1)
    expect(writesOf('setMarkdown')).toHaveLength(0)
    await view.unmount()
  })

  it('schedules by editing the draft’s date link, committing one write', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    await user.click(view.getByRole('button', { name: 'Tomorrow' }))
    expect(asTextArea(view.getByRole('textbox', { name: 'Task text' }).element()).value).toBe(
      'buy milk [[2026-06-15]]',
    )

    await swipeDrawerClosed()
    expect(writesOf('setMarkdown')).toHaveLength(1)
    expect(writeTask).toHaveBeenCalledWith(expect.anything(), [
      { kind: 'setMarkdown', markdown: 'buy milk [[2026-06-15]]' },
    ])
    await view.unmount()
  })

  it('schedules a date picked from the native date input', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    const picker = view.getByLabelText('Pick date')
    await expect.element(picker).toHaveValue('2026-06-14')
    await user.fill(picker, '2026-06-20')
    expect(asTextArea(view.getByRole('textbox', { name: 'Task text' }).element()).value).toBe(
      'buy milk [[2026-06-20]]',
    )
    await view.unmount()
  })

  it('fires light haptics for task sheet scheduling and actions', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    haptics.reset()

    await user.click(view.getByRole('button', { name: 'Tomorrow' }))
    expect(haptics.impacts()).toBe(1)

    await user.click(view.getByRole('button', { name: 'Clear' }))
    expect(haptics.impacts()).toBe(2)

    await user.click(view.getByRole('button', { name: 'Convert to bullet' }))
    expect(haptics.impacts()).toBe(3)
    await waitFor(() => expect(writesOf('toBullet')).toHaveLength(1))
    await view.unmount()
  })

  it('clears the due date from the schedule row', async () => {
    getOpenTasks.mockResolvedValue([
      task({ text: 'late [[2026-06-01]]', markdown: 'late [[2026-06-01]]', dueDate: '2026-06-01' }),
    ])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: /^Edit: late/ }))
    await user.click(view.getByRole('button', { name: 'Clear' }))
    expect(asTextArea(view.getByRole('textbox', { name: 'Task text' }).element()).value).toBe(
      'late',
    )
    await view.unmount()
  })

  it('completes from the sheet, saving a changed draft first', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    const input = view.getByRole('textbox', { name: 'Task text' })
    await user.clear(input)
    await user.type(input, 'buy oat milk')
    await user.click(view.getByRole('button', { name: 'Complete', exact: true }))

    await waitFor(() => expect(writesOf('setMarkdown', 'toggle')).toHaveLength(1))
    expect(writeTask).toHaveBeenCalledWith(expect.anything(), [
      { kind: 'setMarkdown', markdown: 'buy oat milk' },
      { kind: 'toggle' },
    ])
    // One write: dismissal must not commit again after the action closed the
    // sheet, and the draft is not saved separately.
    expect(writesOf('setMarkdown')).toHaveLength(0)
    expect(writesOf('toggle')).toHaveLength(0)
    await view.unmount()
  })

  it('commits edits from a sheet re-opened after an action closed it', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    // First visit ends through an action button (Complete), which skips the
    // dismissal commit. The sheet stays mounted for the same task afterwards.
    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    await user.click(view.getByRole('button', { name: 'Complete', exact: true }))
    await waitFor(() => expect(writesOf('toggle')).toHaveLength(1))

    // Second visit (the struck row): its edits must still commit on dismiss.
    await user.click(view.getByRole('button', { name: 'Edit: buy milk' }))
    const input = asTextArea(view.getByRole('textbox', { name: 'Task text' }).element())
    await user.clear(input)
    await user.type(input, 'buy oat milk')
    await swipeDrawerClosed()

    expect(writesOf('setMarkdown')).toHaveLength(1)
    expect(writeTask).toHaveBeenCalledWith(expect.anything(), [
      { kind: 'setMarkdown', markdown: 'buy oat milk' },
    ])
    await view.unmount()
  })

  it('converts to a bullet from the sheet', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    await user.click(view.getByRole('button', { name: 'Convert to bullet' }))

    await waitFor(() => expect(writesOf('toBullet')).toHaveLength(1))
    await view.unmount()
  })

  it('deletes an emptied draft on Complete instead of resurrecting the text', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    await user.clear(view.getByRole('textbox', { name: 'Task text' }))
    await user.click(view.getByRole('button', { name: 'Complete', exact: true }))

    await waitFor(() => expect(writesOf('remove')).toHaveLength(1))
    expect(writesOf('toggle')).toHaveLength(0)
    await view.unmount()
  })

  it('deletes an emptied draft on Convert instead of resurrecting the text', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    await user.clear(view.getByRole('textbox', { name: 'Task text' }))
    await user.click(view.getByRole('button', { name: 'Convert to bullet' }))

    await waitFor(() => expect(writesOf('remove')).toHaveLength(1))
    expect(writesOf('toBullet')).toHaveLength(0)
    await view.unmount()
  })

  it('keeps open tasks visible while the archived history is still loading', async () => {
    storage.session.set('reflect.tasks.filter.archived', 'true')
    getOpenTasks.mockResolvedValue([task({ text: 'still open' })])
    getCompletedTasks.mockReturnValue(new Promise<OpenTask[]>(noop))
    const view = await renderScreen()

    // The open groups render; the pending completed query must not blank them.
    await view.findByText('still open')
    expect(view.queryByLabelText('Loading tasks')).toBeNull()
    await view.unmount()
  })

  it('opens the source note from the sheet', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    await user.click(view.getByRole('button', { name: 'Open note' }))

    expect(view.getByTestId('route').element().textContent).toContain('notes/n.md')
    await view.unmount()
  })

  it('opens the source note of an untouched empty task without deleting it', async () => {
    getOpenTasks.mockResolvedValue([task({ text: '', markdown: '' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: Empty task' }))
    await user.click(view.getByRole('button', { name: 'Open note' }))

    // Navigates to the line's note — deleting it out from under the visit
    // would be wrong; only dismissal treats an abandoned empty row as delete.
    expect(view.getByTestId('route').element().textContent).toContain('notes/n.md')
    expect(writesOf('remove')).toHaveLength(0)
    await view.unmount()
  })

  it('deletes from the sheet', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    await user.click(view.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(writesOf('remove')).toHaveLength(1))
    await view.unmount()
  })

  it('adds a task to today’s daily from the Current group and opens its sheet', async () => {
    getOpenTasks.mockResolvedValue([
      task({ text: 'jotted today', dailyDate: '2026-06-14', notePath: 'daily/2026-06-14.md' }),
    ])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Add a task to today' }))

    // The new (empty) task's quick-edit sheet opens to type into; nothing is written yet.
    const input = asTextArea(await view.findByRole('textbox', { name: 'Task text' }))
    expect(input.value).toBe('')
    expect(insertTask).not.toHaveBeenCalled()

    await user.type(input, 'new thing')
    await swipeDrawerClosed()
    await waitFor(() => {
      expect(insertTask.mock.calls).toEqual([
        ['daily/2026-06-14.md', { markdown: 'new thing', checked: false }],
      ])
    })
    await expect.element(view.getByText('new thing')).toBeInTheDocument()
    expect(writeTask).not.toHaveBeenCalled()
    await view.unmount()
  })

  it('adds a task to today’s daily from the floating plus button', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await view.findByText('buy milk')
    await user.click(view.getByRole('button', { name: 'New task' }))

    const input = asTextArea(await view.findByRole('textbox', { name: 'Task text' }))
    expect(input.value).toBe('')
    await user.type(input, 'new thing')
    await user.click(view.getByRole('button', { name: 'Complete' }))
    await waitFor(() => {
      expect(insertTask.mock.calls).toEqual([
        ['daily/2026-06-14.md', { markdown: 'new thing', checked: true }],
      ])
    })
    await view.unmount()
  })

  it('focuses the editor when "+" adds a new task', async () => {
    getOpenTasks.mockResolvedValue([
      task({ text: 'jotted today', dailyDate: '2026-06-14', notePath: 'daily/2026-06-14.md' }),
    ])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Add a task to today' }))
    await view.findByRole('textbox', { name: 'Task text' })

    // The new task is empty — typing is the next step, so the keyboard rises.
    await waitFor(() => expect(editorProbe.focusCalls).toBeGreaterThan(0))
    await view.unmount()
  })

  it('leaves focus alone when a row tap opens the sheet', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    view.getByRole('textbox', { name: 'Task text' })

    // A row tap is usually after an action button — the keyboard would bury them.
    expect(editorProbe.focusCalls).toBe(0)
    await view.unmount()
  })

  it('commits the draft before a wiki link inside it navigates', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    const input = view.getByRole('textbox', { name: 'Task text' })
    await user.clear(input)
    await user.type(input, 'buy oat milk')
    await user.click(view.getByRole('button', { name: 'fake-wikilink' }))

    // Commit-then-navigate, like "Open note": the edit lands exactly once, and
    // the resolved target opens.
    expect(writesOf('setMarkdown')).toHaveLength(1)
    expect(writeTask).toHaveBeenCalledWith(expect.anything(), [
      { kind: 'setMarkdown', markdown: 'buy oat milk' },
    ])
    await waitFor(() => {
      expect(view.getByTestId('route').element().textContent).toContain('notes/other.md')
    })
    await view.unmount()
  })

  it('drops a "+"-added task left empty, with no write', async () => {
    getOpenTasks.mockResolvedValue([
      task({ text: 'jotted today', dailyDate: '2026-06-14', notePath: 'daily/2026-06-14.md' }),
    ])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Add a task to today' }))
    await view.findByRole('textbox', { name: 'Task text' })
    // The sheet hides the list behind it from the accessibility tree.
    await expect
      .element(view.getByRole('button', { name: 'Edit: Empty task', includeHidden: true }))
      .toBeInTheDocument()
    await swipeDrawerClosed()

    await waitFor(() => expect(view.queryByRole('button', { name: 'Edit: Empty task' })).toBeNull())
    expect(insertTask).not.toHaveBeenCalled()
    expect(writeTask).not.toHaveBeenCalled()
    await view.unmount()
  })

  it('flushes an edited draft when the screen unmounts under an open sheet', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Edit: buy milk' }))
    const input = view.getByRole('textbox', { name: 'Task text' })
    await user.clear(input)
    await user.type(input, 'buy oat milk')

    // A tab switch unmounts the whole screen — no dismissal callback fires.
    await view.unmount()

    await waitFor(() => expect(writesOf('setMarkdown')).toHaveLength(1))
    expect(writeTask).toHaveBeenCalledWith(expect.anything(), [
      { kind: 'setMarkdown', markdown: 'buy oat milk' },
    ])
  })

  it('writes a "+"-added task with text when the screen unmounts', async () => {
    getOpenTasks.mockResolvedValue([
      task({ text: 'jotted today', dailyDate: '2026-06-14', notePath: 'daily/2026-06-14.md' }),
    ])
    const user = userEvent
    const view = await renderScreen()

    await user.click(await view.findByRole('button', { name: 'Add a task to today' }))
    await user.type(await view.findByRole('textbox', { name: 'Task text' }), 'new thing')
    await view.unmount()

    await waitFor(() => {
      expect(insertTask.mock.calls).toEqual([
        ['daily/2026-06-14.md', { markdown: 'new thing', checked: false }],
      ])
    })
  })

  it('hides buckets through the filter sheet', async () => {
    getOpenTasks.mockResolvedValue([
      task({ text: 'jotted today', dailyDate: '2026-06-14', notePath: 'daily/2026-06-14.md' }),
      task({ text: 'undated' }),
    ])
    const user = userEvent
    const view = await renderScreen()

    await view.findByText('Current')
    await user.click(view.getByRole('button', { name: 'Task filters' }))
    await user.click(view.getByRole('checkbox', { name: 'Current' }))

    await waitFor(() => expect(view.queryByText('jotted today')).toBeNull())
    view.getByText('undated')
    await view.unmount()
  })

  it('reveals the completed history behind “Show archived”', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'still open' })])
    getCompletedTasks.mockResolvedValue([
      task({ text: 'long done', astPath: [40], checked: true, markdown: 'long done' }),
    ])
    const user = userEvent
    const view = await renderScreen()

    await view.findByText('still open')
    expect(view.queryByText('long done')).toBeNull()

    await user.click(view.getByRole('button', { name: 'Task filters' }))
    await user.click(view.getByRole('checkbox', { name: 'Show archived' }))

    await view.findByText('long done')
    await view.unmount()
  })

  it('filters rows by the search text', async () => {
    getOpenTasks.mockResolvedValue([
      task({ text: 'buy milk', astPath: [0] }),
      task({ text: 'call mum', astPath: [10] }),
    ])
    const user = userEvent
    const view = await renderScreen()

    await view.findByText('buy milk')
    const search = view.getByRole('searchbox', { name: 'Search tasks' })
    await user.type(search, 'milk')

    await waitFor(() => expect(view.queryByText('call mum')).toBeNull())
    view.getByText('buy milk')

    await user.click(view.getByRole('button', { name: 'Clear search' }))

    expect((search.element() as HTMLInputElement).value).toBe('')
    expect(document.activeElement).toBe(search.element())
    await view.findByText('call mum')
    await view.unmount()
  })

  it('shows an empty state whose button adds to today’s daily', async () => {
    getOpenTasks.mockResolvedValue([])
    const user = userEvent
    const view = await renderScreen()

    await view.findByText('No tasks to show')
    await user.click(view.getByRole('button', { name: 'Add a task' }))

    await view.findByRole('textbox', { name: 'Task text' })
    // The sheet hides the list behind it from the accessibility tree.
    await expect
      .element(view.getByRole('heading', { name: /Current/, includeHidden: true }))
      .toBeInTheDocument()
    await view.unmount()
  })

  it('shows no error for a failed read and lists the tasks once a read lands', async () => {
    getOpenTasks
      .mockRejectedValueOnce(new Error('no index'))
      .mockResolvedValue([task({ text: 'buy milk' })])
    const view = await renderScreen()
    await waitFor(() => expect(getOpenTasks).toHaveBeenCalledTimes(1))
    expect(view.queryByRole('alert')).toBeNull()

    await act(() => core.clock.advance(250))
    await view.findByText('buy milk')
    await view.unmount()
  })

  it('reveals note and delete actions with a leftward swipe', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const view = await renderScreen()

    const scroller = await revealSwipeActions(view, 'buy milk')

    await expect
      .element(view.getByRole('button', { name: 'Open note: buy milk' }))
      .toBeInTheDocument()
    await expect.element(view.getByRole('button', { name: 'Delete: buy milk' })).toBeInTheDocument()
    expect(Math.abs(scroller.scrollLeft - getOpenLeft(scroller))).toBeLessThan(1)
    expect(page.getByRole('dialog').query()).toBeNull()
    await view.unmount()
  })

  it('deletes a task from its swipe action without a dialog', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const view = await renderScreen()

    await revealSwipeActions(view, 'buy milk')
    await view.getByRole('button', { name: 'Delete: buy milk' }).click()

    await waitFor(() => expect(writesOf('remove')).toHaveLength(1))
    // Optimistic removal: the row leaves the list before the reindex.
    await waitFor(() => expect(view.queryByRole('button', { name: 'Edit: buy milk' })).toBeNull())
    expect(page.getByRole('dialog').query()).toBeNull()
    await view.unmount()
  })

  it('opens the source note from its swipe action', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const view = await renderScreen()

    await revealSwipeActions(view, 'buy milk')
    await view.getByRole('button', { name: 'Open note: buy milk' }).click()

    await waitFor(() => {
      expect(view.getByTestId('route').element().textContent).toContain('notes/n.md')
    })
    expect(page.getByRole('dialog').query()).toBeNull()
    await view.unmount()
  })

  it('closes a revealed row on tap instead of opening the sheet', async () => {
    getOpenTasks.mockResolvedValue([task({ text: 'buy milk' })])
    const view = await renderScreen()

    const scroller = await revealSwipeActions(view, 'buy milk')
    // A tap leaves the row where it is; a locator click would scroll it into view first.
    const body = view.getByRole('button', { name: 'Edit: buy milk' }).element() as HTMLElement
    await act(() => body.click())

    await waitFor(() => expect(view.queryByRole('button', { name: 'Delete: buy milk' })).toBeNull())
    expect(scroller.scrollLeft).toBe(0)
    expect(page.getByRole('dialog').query()).toBeNull()
    await view.unmount()
  })

  it('mounts only the rows near the viewport', async () => {
    getOpenTasks.mockResolvedValue(
      Array.from({ length: 300 }, (_, index) => task({ text: `task ${index}`, astPath: [index] })),
    )
    const view = await renderScreen()
    view.container.style.height = '600px'

    await view.findByText('task 0')
    await expect
      .poll(() => view.container.querySelectorAll('[data-task-key]').length)
      .toBeLessThan(60)
    await view.unmount()
  })

  it('keeps a group header at the top while its group is in view', async () => {
    getOpenTasks.mockResolvedValue([
      ...Array.from({ length: 100 }, (_, index) => {
        return task({ text: `task ${index}`, astPath: [index] })
      }),
      ...Array.from({ length: 100 }, (_, index) => {
        return task({
          text: `zoo ${index}`,
          notePath: 'notes/zoo.md',
          noteTitle: 'Zoo',
          astPath: [index],
        })
      }),
    ])
    const view = await renderScreen()
    view.container.style.height = '600px'
    await view.findByRole('heading', { name: 'N' })
    const scroller = getScroller(view)
    // How far the header of the group `name` is from the top of the scroller.
    const headerOffset = (name: string): number | undefined => {
      const heading = view.getByRole('heading', { name, exact: true }).query()
      if (heading === null) {
        return undefined
      }
      return heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    }
    const atRest = headerOffset('N')

    await scrollElement({ element: scroller, top: 2000 })
    await expect.poll(() => headerOffset('N')).toBe(atRest)

    await scrollElement({ element: scroller, top: scroller.scrollHeight })
    await expect.poll(() => headerOffset('Zoo')).toBe(atRest)
    await view.unmount()
  })

  it('fills the space above the tab bar with rows while the list scrolls up', async () => {
    getOpenTasks.mockResolvedValue(
      Array.from({ length: 200 }, (_, index) => task({ text: `task ${index}`, astPath: [index] })),
    )
    const view = await renderScreen()
    view.container.style.height = '600px'
    await view.findByRole('heading', { name: 'N' })
    const scroller = getScroller(view)
    // How far the bottom of the last shown row is above the bottom of the scroller.
    const blankBelowRows = (): number => {
      const bottoms = [...view.container.querySelectorAll('[data-task-key]')]
        .filter((row) => getComputedStyle(row).visibility === 'visible')
        .map((row) => row.getBoundingClientRect().bottom)
      return Math.round(scroller.getBoundingClientRect().bottom - Math.max(...bottoms))
    }

    await scrollElement({ element: scroller, top: 6000 })
    await expect.poll(blankBelowRows).toBeLessThanOrEqual(0)
    for (let step = 0; step < 10; step++) {
      await scrollElement({ element: scroller, top: scroller.scrollTop - 40 })
      expect(blankBelowRows()).toBeLessThanOrEqual(0)
    }
    await view.unmount()
  })

  it('restores the task at the top of the list after a remount', async () => {
    getOpenTasks.mockResolvedValue(
      Array.from({ length: 200 }, (_, index) => {
        // Every third task wraps, so a row is not as tall as the size hint.
        const text = index % 3 === 0 ? `task ${index} ${'long text '.repeat(12)}` : `task ${index}`
        return task({ text, astPath: [index] })
      }),
    )
    const view = await renderScreen(<RemountableTasks />)
    view.container.style.height = '600px'
    await view.findByRole('heading', { name: 'N' })
    // The first task row below the stuck header and how far below it is.
    const readTopRow = (): string | undefined => {
      const header = view.getByRole('heading', { name: 'N' }).query()?.getBoundingClientRect()
      const row = [...view.container.querySelectorAll('[data-task-key]')].find((element) => {
        return header !== undefined && element.getBoundingClientRect().bottom > header.bottom
      })
      if (header === undefined || row === undefined) {
        return undefined
      }
      const offset = Math.round(row.getBoundingClientRect().top - header.bottom)
      return `${row.getAttribute('data-task-key')} ${offset}`
    }
    // Waits until the top row keeps its place over five reads, 50 ms apart:
    // virtua moves the list for some time after a scroll, while it measures rows.
    const waitForRest = async (): Promise<void> => {
      let last: string | undefined
      let same = 0
      for (let reads = 0; same < 5; reads++) {
        expect(reads, 'the list did not come to rest').toBeLessThan(100)
        await sleep(50)
        const read = readTopRow()
        same = read !== undefined && read === last ? same + 1 : 0
        last = read
      }
    }

    await scrollElement({ element: getScroller(view), top: 7000 })
    await waitForRest()

    // Read the row and unmount in one task, so the list cannot move in between.
    const remount = view.getByRole('button', { name: 'Remount' }).element() as HTMLElement
    const before = readTopRow()
    await act(() => remount.click())
    await act(() => remount.click())
    await waitFor(() => expect(readTopRow()).toBe(before))
    await view.unmount()
  })

  it('starts at the top on a new arrival', async () => {
    getOpenTasks.mockResolvedValue(
      Array.from({ length: 100 }, (_, index) => task({ text: `task ${index}`, astPath: [index] })),
    )
    const view = await renderScreen(
      <>
        <ArriveAgain />
        <ShellTasks />
      </>,
    )
    view.container.style.height = '600px'
    await view.findByText('task 0')
    const scroller = getScroller(view)
    await scrollElement({ element: scroller, top: 2000 })

    await userEvent.click(view.getByRole('button', { name: 'Arrive again' }))

    await expect.poll(() => scroller.scrollTop).toBe(0)
    await view.unmount()
  })

  it('closes a revealed row when the list scrolls', async () => {
    getOpenTasks.mockResolvedValue(
      Array.from({ length: 60 }, (_, index) => task({ text: `task ${index}`, astPath: [index] })),
    )
    const view = await renderScreen()
    view.container.style.height = '600px'
    await revealSwipeActions(view, 'task 0')
    await expect.element(view.getByRole('button', { name: 'Delete: task 0' })).toBeInTheDocument()

    await scrollElement({ element: getScroller(view), top: 40 })

    await waitFor(() => expect(view.queryByRole('button', { name: 'Delete: task 0' })).toBeNull())
    await view.unmount()
  })

  it('reveals one row at a time across groups', async () => {
    getOpenTasks.mockResolvedValue([
      task({ text: 'buy milk' }),
      task({ text: 'walk dog', notePath: 'notes/dog.md' }),
    ])
    const view = await renderScreen()

    await revealSwipeActions(view, 'buy milk')
    await revealSwipeActions(view, 'walk dog')

    await expect.element(view.getByRole('button', { name: 'Delete: walk dog' })).toBeInTheDocument()
    await waitFor(() => expect(view.queryByRole('button', { name: 'Delete: buy milk' })).toBeNull())
    await view.unmount()
  })
})
