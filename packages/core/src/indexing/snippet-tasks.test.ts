import { describe, expect, it } from 'vitest'
import { applyTaskEdits } from '../markdown/task-edit.ts'
import { blockContextLinesAt, prepareBlockContext } from './block-context.ts'
import { createSourceTaskLocator, extractSnippetTasks, type SnippetTask } from './snippet-tasks.ts'
import { noop } from '@ocavue/utils'

/**
 * Offset of the first `[[target]]` occurrence: the index's `pos_from`.
 */
function posOf(content: string, link: string): number {
  const pos = content.indexOf(link)
  if (pos === -1) {
    throw new Error(`link ${link} not in fixture`)
  }
  return pos
}

/**
 * The full pipeline: source, then block context, then task anchors.
 */
function tasksFor(content: string, link = '[[Target]]'): SnippetTask[] {
  const { text, lineOrigins } = blockContextLinesAt(content, posOf(content, link))
  return extractSnippetTasks(
    text,
    lineOrigins,
    createSourceTaskLocator(prepareBlockContext(content), 'r1'),
  )
}

function toggled(content: string, task: SnippetTask | undefined, revision = 'r1'): string {
  if (!task?.locator) {
    throw new Error('task has no locator')
  }
  return applyTaskEdits(content, revision, [{ kind: 'toggle', task: task.locator }]).source
}

describe('extractSnippetTasks', () => {
  it('anchors a round task child to its source locator', () => {
    const content = '- [[Target]] kickoff\n  + [ ] prep agenda\n  + [x] send invite\n'
    expect(tasksFor(content)).toEqual([
      {
        locator: { revision: 'r1', astPath: [0, 1], markdown: 'prep agenda', checked: false },
        checked: false,
        text: 'prep agenda',
      },
      {
        locator: { revision: 'r1', astPath: [0, 2], markdown: 'send invite', checked: true },
        checked: true,
        text: 'send invite',
      },
    ])
  })

  it('feeds applyTaskEdits a locator it accepts', () => {
    const content = '- [[Target]] kickoff\n  + [ ] prep agenda\n  + [x] send invite\n'
    const [first] = tasksFor(content)
    expect(toggled(content, first)).toBe(
      '- [[Target]] kickoff\n  + [x] prep agenda\n  + [x] send invite\n',
    )
  })

  it('locates a task whose source line has trailing whitespace', () => {
    const content = '- [[Target]] kickoff\n  + [ ] prep agenda   \n'
    const [task] = tasksFor(content)
    expect(task).toMatchObject({
      locator: { astPath: [0, 1], markdown: 'prep agenda' },
      text: 'prep agenda',
    })
  })

  it('locates a task whose marker is followed by extra whitespace', () => {
    const content = '- [[Target]] kickoff\n  + [ ]   prep agenda\n'
    const [task] = tasksFor(content)
    expect(task?.locator).toEqual({
      revision: 'r1',
      astPath: [0, 1],
      markdown: 'prep agenda',
      checked: false,
    })
    expect(toggled(content, task)).toContain('+ [x]')
  })

  it('anchors correctly through a dedented nested context', () => {
    const content = [
      '- top item',
      '  - middle [[Target]] item',
      '    + [ ] deep task',
      '  - other branch',
      '',
    ].join('\n')
    const [task] = tasksFor(content)
    expect(task).toMatchObject({
      locator: { astPath: [0, 1, 1] },
      checked: false,
      text: 'deep task',
    })
    expect(toggled(content, task)).toContain('+ [x] deep task')
  })

  it('anchors square GFM checkboxes to their source locators', () => {
    const content = '- [[Target]] plan\n  - [ ] square box\n  * [x] star box\n'
    const tasks = tasksFor(content)
    expect(tasks).toEqual([
      {
        locator: {
          revision: 'r1',
          astPath: [0, 1],
          markdown: 'square box',
          checked: false,
          square: true,
        },
        checked: false,
        text: 'square box',
      },
      {
        locator: {
          revision: 'r1',
          astPath: [0, 2],
          markdown: 'star box',
          checked: true,
          square: true,
        },
        checked: true,
        text: 'star box',
      },
    ])
    expect(toggled(content, tasks[0])).toBe(
      '- [[Target]] plan\n  - [x] square box\n  * [x] star box\n',
    )
    expect(toggled(content, tasks[1])).toBe(
      '- [[Target]] plan\n  - [ ] square box\n  * [ ] star box\n',
    )
  })

  it('toggles the clicked box of a snippet that mixes round and square checkboxes', () => {
    const content = '- [[Target]] plan\n  + [ ] round one\n  - [ ] square\n  + [ ] round two\n'
    const tasks = tasksFor(content)
    expect(tasks.map((task) => task.text)).toEqual(['round one', 'square', 'round two'])
    expect(tasks.map((task) => task.locator?.astPath)).toEqual([
      [0, 1],
      [0, 2],
      [0, 3],
    ])
    expect(toggled(content, tasks[1])).toBe(
      '- [[Target]] plan\n  + [ ] round one\n  - [x] square\n  + [ ] round two\n',
    )
    expect(toggled(content, tasks[2])).toBe(
      '- [[Target]] plan\n  + [ ] round one\n  - [ ] square\n  + [x] round two\n',
    )
  })

  it('toggles a square checkbox that moved after the snippet was read', () => {
    const content = '- [[Target]] plan\n  - [ ] square box\n'
    const [task] = tasksFor(content)
    const changed = '- new first line\n- [[Target]] plan\n  - [ ] square box\n'
    expect(toggled(changed, task, 'r2')).toBe(
      '- new first line\n- [[Target]] plan\n  - [x] square box\n',
    )
  })

  // FIXME (reviewed by Claude Opus 5.6 2026-12-22 21:48): Delete this test. `task-edit.test.ts` (`refuses a square checkbox that is gone`) and `task-service.test.ts` already cover the refusal. This file is about finding the anchor, not about `applyTaskEdits`.
  it('refuses to toggle a square checkbox that is gone from the note', () => {
    const content = '- [[Target]] plan\n  - [ ] square box\n'
    const [task] = tasksFor(content)
    expect(() => toggled('- [[Target]] plan\n  - [ ] renamed box\n', task, 'r2')).toThrow(
      'checklist item is no longer in the note',
    )
  })

  it('counts checkboxes in document order, nested after their parent', () => {
    const content = '+ [ ] parent [[Target]]\n  + [ ] child one\n  + [ ] child two\n'
    const tasks = tasksFor(content)
    expect(tasks.map((task) => task.text)).toEqual(['parent [[Target]]', 'child one', 'child two'])
    expect(tasks.map((task) => task.locator?.astPath)).toEqual([[0], [0, 1], [0, 2]])
  })

  it('skips a task marker in an ordered list, matching the rendered checkboxes', () => {
    // meowdown keeps `1. [ ]` as literal paragraph text (flat-list has a single
    // kind), so it renders no checkbox and must not claim an index.
    const content =
      '- [[Target]] plan\n  1. [ ] ordered pseudo-task\n  + [ ] real task\n  - [ ] square\n'
    const tasks = tasksFor(content)
    expect(tasks.map((task) => task.text)).toEqual(['real task', 'square'])
    expect(tasks.map((task) => task.locator?.astPath)).toEqual([
      [0, 2],
      [0, 3],
    ])
  })

  it('ignores checkbox-looking text in code', () => {
    const content = '- [[Target]] plan\n  + [ ] real task\n  - `+ [ ] not a task`\n'
    const tasks = tasksFor(content)
    expect(tasks.map((task) => task.text)).toEqual(['real task'])
  })

  it('returns no tasks for a snippet without checkboxes', () => {
    const none = noop
    expect(extractSnippetTasks('just a [[Target]] paragraph', [0], none)).toEqual([])
    expect(extractSnippetTasks('', [], none)).toEqual([])
  })

  it('leaves a checkbox read-only when its line has no recorded origin', () => {
    const tasks = extractSnippetTasks('+ [ ] task', [], () => {
      throw new Error('must not be asked')
    })
    expect(tasks).toEqual([{ locator: null, checked: false, text: 'task' }])
  })

  it('anchors a task under a heading-section context', () => {
    const content = '## Plan [[Target]]\n\n+ [ ] section task\n\nafter\n'
    const [task] = tasksFor(content)
    expect(task).toMatchObject({ locator: { astPath: [1], markdown: 'section task' } })
    expect(toggled(content, task)).toContain('+ [x] section task')
  })

  it('anchors a task past frontmatter with whole-file offsets', () => {
    const content = '---\ntitle: Note\n---\n\n- [[Target]] plan\n  + [ ] after frontmatter\n'
    const [task] = tasksFor(content)
    expect(task?.locator).toEqual({
      revision: 'r1',
      astPath: [0, 1],
      markdown: 'after frontmatter',
      checked: false,
    })
    expect(toggled(content, task)).toContain('+ [x] after frontmatter')
  })
})

describe('createSourceTaskLocator', () => {
  it('locates every round task of a note, including inside a blockquote', () => {
    const content = '+ [ ] top\n\n> + [x] quoted\n'
    const locate = createSourceTaskLocator(prepareBlockContext(content), 'r1')
    expect(locate(content.indexOf('[ ]'))).toEqual({
      revision: 'r1',
      astPath: [0],
      markdown: 'top',
      checked: false,
    })
    expect(locate(content.indexOf('[x]'))).toEqual({
      revision: 'r1',
      astPath: [1, 0],
      markdown: 'quoted',
      checked: true,
    })
  })

  // FIXME (reviewed by Claude Opus 5.6 2026-12-22 21:48): Delete this test. `anchors square GFM checkboxes to their source locators` above checks the same `-` and `*` locators through the full pipeline, and also checks the toggled note text. The blockquote and nested-link tests below are worth keeping: they cover different marker offsets.
  it('locates square checkboxes', () => {
    const content = '+ [ ] top\n\n- [ ] square\n* [X] star\n'
    const locate = createSourceTaskLocator(prepareBlockContext(content), 'r1')
    expect(locate(content.indexOf('[ ] square'))).toEqual({
      revision: 'r1',
      astPath: [1],
      markdown: 'square',
      checked: false,
      square: true,
    })
    expect(locate(content.indexOf('[X]'))).toMatchObject({
      astPath: [2],
      checked: true,
      square: true,
    })
  })

  it('locates a square checkbox inside a blockquote', () => {
    const content = 'intro\n\n> - [ ] quoted square\n> - [x] quoted done\n'
    const locate = createSourceTaskLocator(prepareBlockContext(content), 'r1')
    expect(locate(content.indexOf('[ ]'))).toEqual({
      revision: 'r1',
      astPath: [1, 0],
      markdown: 'quoted square',
      checked: false,
      square: true,
    })
    expect(locate(content.indexOf('[x]'))).toMatchObject({ astPath: [1, 1], checked: true })
  })

  it('locates a square checkbox nested under an item whose line holds a link', () => {
    const content = '- [ ] see [[Target]]\n  - [ ] child\n- plan [[Other]]\n  * [x] nested\n'
    const locate = createSourceTaskLocator(prepareBlockContext(content), 'r1')
    expect(locate(content.indexOf('[ ] see'))).toMatchObject({
      astPath: [0],
      markdown: 'see [[Target]]',
    })
    expect(locate(content.indexOf('[ ] child'))).toEqual({
      revision: 'r1',
      astPath: [0, 1],
      markdown: 'child',
      checked: false,
      square: true,
    })
    expect(locate(content.indexOf('[x] nested'))).toMatchObject({
      astPath: [1, 1],
      markdown: 'nested',
      checked: true,
    })
    expect(locate(content.indexOf('[[Target]]'))).toBeUndefined()
    expect(locate(content.indexOf('[[Other]]'))).toBeUndefined()
  })

  it('returns nothing for an offset that is not a checkbox marker', () => {
    const content = '+ [ ] top\n\n1. [ ] ordered\n'
    const locate = createSourceTaskLocator(prepareBlockContext(content), 'r1')
    expect(locate(content.indexOf('[ ] ordered'))).toBeUndefined()
    expect(locate(0)).toBeUndefined()
  })
})
