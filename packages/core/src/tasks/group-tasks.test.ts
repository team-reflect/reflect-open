import { describe, expect, it } from 'vitest'
import {
  groupTaskContexts,
  groupTasks,
  isGenericTaskLabel,
  taskDateBucket,
  visibleTaskBreadcrumbs,
} from './group-tasks.ts'
import type { OpenTask } from './open-task.ts'

const TODAY = '2026-06-14'
const PAST = '2026-06-10'
const FUTURE = '2026-06-20'

/** An open-task row with sensible defaults; override only what a case needs. */
function task(overrides: Partial<OpenTask> = {}): OpenTask {
  return {
    taskId: 't',
    notePath: 'notes/n.md',
    revision: '',
    astPath: [0],
    markdown: 'do it',
    checked: false,
    text: 'do it',
    breadcrumbs: [],
    noteTitle: 'N',
    dueDate: null,
    dailyDate: null,
    isPinned: false,
    pinnedOrder: null,
    updatedAt: 0,
    ...overrides,
  }
}

describe('isGenericTaskLabel', () => {
  it('matches the task and todo words in any casing, spacing, or punctuation', () => {
    for (const label of ['Tasks', ' tasks ', 'TASKS', 'Task', 'Tasks:', 'todo', 'TODOs', 'To Do']) {
      expect(isGenericTaskLabel(label)).toBe(true)
    }
    expect(isGenericTaskLabel("To Do's: ")).toBe(true)
  })

  it('does not match a label that says more', () => {
    for (const label of ['House chore', 'House tasks', 'Todo list', '']) {
      expect(isGenericTaskLabel(label)).toBe(false)
    }
  })
})

describe('visibleTaskBreadcrumbs', () => {
  it('trims empty breadcrumb entries', () => {
    expect(visibleTaskBreadcrumbs(['', ' Project ', '  '])).toEqual(['Project'])
  })

  it('hides a lone generic parent and keeps a lone specific one', () => {
    expect(visibleTaskBreadcrumbs(['Tasks:'])).toEqual([])
    expect(visibleTaskBreadcrumbs(['House chore'])).toEqual(['House chore'])
  })

  it('keeps every label of a longer chain, Tasks included', () => {
    expect(visibleTaskBreadcrumbs(['Home', 'Tasks'])).toEqual(['Home', 'Tasks'])
    expect(visibleTaskBreadcrumbs(['Tasks', 'Kitchen'])).toEqual(['Tasks', 'Kitchen'])
    expect(visibleTaskBreadcrumbs(['Tasks', 'Tasks'])).toEqual(['Tasks', 'Tasks'])
  })
})

describe('groupTaskContexts', () => {
  it('groups only consecutive tasks with the same breadcrumbs', () => {
    const tasks = [
      task({ astPath: [1], breadcrumbs: ['Project', 'Phase one'] }),
      task({ astPath: [2], breadcrumbs: ['Project', 'Phase one'] }),
      task({ astPath: [3], breadcrumbs: ['Project', 'Phase two'] }),
      task({ astPath: [4], breadcrumbs: ['Project', 'Phase one'] }),
    ]

    const contexts = groupTaskContexts(tasks)
    expect(contexts.map((context) => context.tasks.map((entry) => entry.astPath[0]))).toEqual([
      [1, 2],
      [3],
      [4],
    ])
    expect(contexts.map((context) => context.breadcrumbs)).toEqual([
      ['Project', 'Phase one'],
      ['Project', 'Phase two'],
      ['Project', 'Phase one'],
    ])
  })

  it('labels each context with its visible breadcrumbs', () => {
    const contexts = groupTaskContexts([
      task({ astPath: [1], breadcrumbs: [' Project '] }),
      task({ astPath: [2], breadcrumbs: ['Tasks'] }),
    ])
    expect(contexts.map((context) => context.visibleBreadcrumbs)).toEqual([['Project'], []])
  })

  it('groups by visible breadcrumbs without rewriting the stored ones', () => {
    const contexts = groupTaskContexts([
      task({ astPath: [1], breadcrumbs: ['Tasks'] }),
      task({ astPath: [2], breadcrumbs: ['Todo:'] }),
    ])
    expect(contexts).toHaveLength(1)
    expect(contexts[0]?.breadcrumbs).toEqual(['Tasks'])
  })

  it('keeps matching contexts in different notes separate', () => {
    const contexts = groupTaskContexts([
      task({ notePath: 'notes/a.md', astPath: [1], breadcrumbs: ['House chore'] }),
      task({ notePath: 'notes/b.md', astPath: [1], breadcrumbs: ['House chore'] }),
    ])
    expect(contexts.map((context) => context.tasks[0]?.notePath)).toEqual([
      'notes/a.md',
      'notes/b.md',
    ])
  })

  it('returns no contexts for no tasks', () => {
    expect(groupTaskContexts([])).toEqual([])
  })
})

describe('taskDateBucket', () => {
  it('classifies one task by the same rules as the grouping', () => {
    // Undated → grouped under its note.
    expect(taskDateBucket(task(), TODAY)).toBe('note')
    // A bare daily-note task (no due date) is Current even when the day is past.
    expect(taskDateBucket(task({ dailyDate: PAST }), TODAY)).toBe('current')
    expect(taskDateBucket(task({ dailyDate: TODAY }), TODAY)).toBe('current')
    expect(taskDateBucket(task({ dailyDate: FUTURE }), TODAY)).toBe('upcoming')
    // Overdue keys off an explicit past due date alone.
    expect(taskDateBucket(task({ dueDate: PAST }), TODAY)).toBe('overdue')
    expect(taskDateBucket(task({ dueDate: FUTURE }), TODAY)).toBe('upcoming')
    // An explicit due date overrides the note's daily date, both directions.
    expect(taskDateBucket(task({ dueDate: FUTURE, dailyDate: PAST }), TODAY)).toBe('upcoming')
  })
})

describe('groupTasks', () => {
  it('treats a bare task in a past daily note as Current, not Overdue (Reflect Classic asymmetry)', () => {
    const groups = groupTasks(
      [
        task({ notePath: 'daily/2026-06-10.md', dailyDate: PAST, text: 'past' }),
        task({ notePath: 'daily/2026-06-14.md', dailyDate: TODAY, text: 'today' }),
        task({ notePath: 'daily/2026-06-20.md', dailyDate: FUTURE, text: 'future' }),
      ],
      TODAY,
    )
    // No Overdue bucket: a daily-note task with no explicit due date is current.
    expect(groups.map((group) => group.kind)).toEqual(['current', 'upcoming'])
    expect(groups[0]!.tasks.map((entry) => entry.text)).toEqual(['past', 'today'])
    expect(groups[1]!.tasks.map((entry) => entry.text)).toEqual(['future'])
  })

  it('marks a task with an explicit past due date as Overdue', () => {
    const groups = groupTasks(
      [task({ notePath: 'notes/p.md', noteTitle: 'P', dueDate: PAST, text: 'late' })],
      TODAY,
    )
    expect(groups.map((group) => group.kind)).toEqual(['overdue'])
    expect(groups[0]!.tasks.map((entry) => entry.text)).toEqual(['late'])
  })

  it('lets the explicit due date override the note daily date, both directions', () => {
    const groups = groupTasks(
      [
        // future due date inside a PAST daily note → Upcoming
        task({
          notePath: 'daily/2026-06-10.md',
          dailyDate: PAST,
          dueDate: FUTURE,
          text: 'pushed-out',
        }),
        // past due date inside a FUTURE daily note → Overdue
        task({
          notePath: 'daily/2026-06-20.md',
          dailyDate: FUTURE,
          dueDate: PAST,
          text: 'pulled-in',
        }),
      ],
      TODAY,
    )
    const byKind = Object.fromEntries(
      groups.map((group) => [group.kind, group.tasks.map((entry) => entry.text)]),
    )
    expect(byKind['overdue']).toEqual(['pulled-in'])
    expect(byKind['upcoming']).toEqual(['pushed-out'])
    expect(byKind['current']).toBeUndefined()
  })

  it('puts a due-dated task from a regular note into a date bucket, not a note group', () => {
    const groups = groupTasks(
      [task({ notePath: 'notes/p.md', noteTitle: 'P', dueDate: FUTURE, text: 'scheduled' })],
      TODAY,
    )
    expect(groups.map((group) => group.kind)).toEqual(['upcoming'])
  })

  it('labels a note group with the display form of a `//` title', () => {
    const groups = groupTasks(
      [task({ notePath: 'notes/tim.md', noteTitle: 'Tim MacCaw // Dad', text: 'call' })],
      TODAY,
    )
    expect(groups.map((group) => group.label)).toEqual(['Tim MacCaw'])
  })

  it('groups an undated task (no due date, regular note) under its note', () => {
    const groups = groupTasks(
      [
        task({ notePath: 'notes/p.md', noteTitle: 'Project', astPath: [30], text: 'second' }),
        task({ notePath: 'notes/p.md', noteTitle: 'Project', astPath: [10], text: 'first' }),
      ],
      TODAY,
    )
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ kind: 'note', label: 'Project', notePath: 'notes/p.md' })
    expect(groups[0]!.tasks.map((entry) => entry.text)).toEqual(['first', 'second'])
  })

  it('orders the display Current → Overdue → Upcoming → note groups', () => {
    const groups = groupTasks(
      [
        task({ notePath: 'notes/p.md', noteTitle: 'P', text: 'undated' }),
        task({ notePath: 'daily/2026-06-14.md', dailyDate: TODAY, text: 'cur' }),
        task({ notePath: 'notes/d.md', dueDate: PAST, text: 'over' }),
        task({ notePath: 'daily/2026-06-20.md', dailyDate: FUTURE, text: 'up' }),
      ],
      TODAY,
    )
    expect(groups.map((group) => group.kind)).toEqual(['current', 'overdue', 'upcoming', 'note'])
  })

  it('orders a date bucket by effective date, then document position', () => {
    const groups = groupTasks(
      [
        task({ notePath: 'notes/a.md', dueDate: '2026-06-08', astPath: [9], text: 'b' }),
        task({ notePath: 'notes/a.md', dueDate: '2026-06-05', astPath: [2], text: 'a' }),
        task({ notePath: 'notes/a.md', dueDate: '2026-06-08', astPath: [1], text: 'c' }),
      ],
      TODAY,
    )
    expect(groups[0]!.kind).toBe('overdue')
    expect(groups[0]!.tasks.map((entry) => entry.text)).toEqual(['a', 'c', 'b'])
  })

  it('orders note groups pinned-first, then most-recently edited', () => {
    const groups = groupTasks(
      [
        task({ notePath: 'notes/old.md', noteTitle: 'Old', updatedAt: 100 }),
        task({ notePath: 'notes/new.md', noteTitle: 'New', updatedAt: 200 }),
        task({ notePath: 'notes/pin2.md', noteTitle: 'Pin2', isPinned: true, pinnedOrder: 2 }),
        task({ notePath: 'notes/pin1.md', noteTitle: 'Pin1', isPinned: true, pinnedOrder: 1 }),
        task({
          notePath: 'notes/pinbare.md',
          noteTitle: 'PinBare',
          isPinned: true,
          pinnedOrder: null,
        }),
      ],
      TODAY,
    )
    expect(groups.map((group) => group.label)).toEqual(['Pin1', 'Pin2', 'PinBare', 'New', 'Old'])
  })

  it('is independent of input order', () => {
    const rows = [
      task({ notePath: 'notes/d1.md', dueDate: FUTURE, text: 'future' }),
      task({ notePath: 'notes/p.md', noteTitle: 'P', text: 'note' }),
      task({ notePath: 'notes/d2.md', dueDate: PAST, text: 'past' }),
    ]
    const forward = groupTasks(rows, TODAY).map((group) => group.kind)
    const reversed = groupTasks([...rows].reverse(), TODAY).map((group) => group.kind)
    expect(forward).toEqual(reversed)
    expect(forward).toEqual(['overdue', 'upcoming', 'note'])
  })
})
