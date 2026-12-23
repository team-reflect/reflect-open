import {
  createTestDatabaseService,
  createTestCoreServices,
  createTestNoteFileService,
  type TestCoreServices,
} from '@reflect/core/testing'
import { userEvent } from 'vitest/browser'
import { describe, expect, it, vi, type MockInstance } from 'vitest'
import type { SnippetTask, TaskCommands } from '@reflect/core'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { BacklinkSnippet } from './backlink-snippet.tsx'
import { noop } from '@ocavue/utils'

/**
 * A context with one round task, one square box, and another round task.
 * The anchors mirror what `extractSnippetTasks` produces for this markdown
 * (`@reflect/core`'s tests cover that); here they are fixtures so the click
 * wiring is under test.
 */
const SNIPPET = [
  '- [[Roadmap]] kickoff',
  '  + [ ] prep agenda',
  '  - [x] square box',
  '  + [x] send invite',
].join('\n')

function anchors(): SnippetTask[] {
  return [
    {
      locator: { revision: 'r1', astPath: [0, 1], markdown: 'prep agenda', checked: false },
      checked: false,
      text: 'prep agenda',
    },
    {
      locator: {
        revision: 'r1',
        astPath: [0, 2],
        markdown: 'square box',
        checked: true,
        square: true,
      },
      checked: true,
      text: 'square box',
    },
    {
      locator: { revision: 'r1', astPath: [0, 3], markdown: 'send invite', checked: true },
      checked: true,
      text: 'send invite',
    },
  ]
}

let operations: TestCoreServices['progress']
let toggleAt: MockInstance<TaskCommands['toggleAt']>

async function renderSnippet(
  tasks: SnippetTask[] = anchors(),
  text: string = SNIPPET,
  onWikilinkClick: () => void = noop,
) {
  const core = createTestCoreServices({ database: createTestDatabaseService() })
  toggleAt = vi.spyOn(core.tasks.commands, 'toggleAt').mockResolvedValue()
  return await renderSnippetIn(core, tasks, text, onWikilinkClick)
}

async function renderSnippetIn(
  core: TestCoreServices,
  tasks: SnippetTask[] = anchors(),
  text: string = SNIPPET,
  onWikilinkClick: () => void = noop,
) {
  operations = core.progress
  return await renderInApp(
    <BacklinkSnippet
      text={text}
      notePath="notes/meeting.md"
      tasks={tasks}
      onWikilinkClick={onWikilinkClick}
    />,
    { core, graph: { root: '/g', name: 'g', generation: 7 } },
  )
}

describe('BacklinkSnippet task checkboxes', () => {
  it('writes a round-task click through to the source note', async () => {
    const view = await renderSnippet()
    const boxes = view.container.querySelectorAll('input[type="checkbox"]')
    expect(boxes).toHaveLength(3)
    await userEvent.click(boxes[0]!)
    await vi.waitFor(() => expect(toggleAt).toHaveBeenCalledTimes(1))
    expect(toggleAt).toHaveBeenCalledWith('notes/meeting.md', {
      revision: 'r1',
      astPath: [0, 1],
      markdown: 'prep agenda',
      checked: false,
    })
    await view.unmount()
  })

  it('toggles a checked round task by its own anchor', async () => {
    const view = await renderSnippet()
    const boxes = view.container.querySelectorAll('input[type="checkbox"]')
    await userEvent.click(boxes[2]!)
    await vi.waitFor(() => expect(toggleAt).toHaveBeenCalledTimes(1))
    expect(toggleAt).toHaveBeenCalledWith('notes/meeting.md', {
      revision: 'r1',
      astPath: [0, 3],
      markdown: 'send invite',
      checked: true,
    })
    await view.unmount()
  })

  it('writes a square GFM checkbox click through to the source note', async () => {
    const noteFile = createTestNoteFileService()
    noteFile.set('notes/meeting.md', `${SNIPPET}\n`)
    const core = createTestCoreServices({ database: createTestDatabaseService(), noteFile })
    const view = await renderSnippetIn(core)
    const boxes = view.container.querySelectorAll('input[type="checkbox"]')
    expect((boxes[1] as HTMLInputElement).checked).toBe(true)
    await userEvent.click(boxes[1]!)
    await vi.waitFor(() => expect(noteFile.writes()).toHaveLength(1))
    expect(noteFile.getWrites('notes/meeting.md')).toEqual([
      [
        '- [[Roadmap]] kickoff',
        '  + [ ] prep agenda',
        '  - [ ] square box',
        '  + [x] send invite',
        '',
      ].join('\n'),
    ])
    expect(operations.get()).toEqual([])
    await view.unmount()
  })

  it('refuses instead of toggling when the anchors disagree with the rendered task', async () => {
    // Simulate anchor drift: the anchor for index 0 claims a different state.
    const drifted = anchors()
    drifted[0] = { ...drifted[0]!, checked: true }
    const view = await renderSnippet(drifted)
    const boxes = view.container.querySelectorAll('input[type="checkbox"]')
    await userEvent.click(boxes[0]!)
    expect(toggleAt).not.toHaveBeenCalled()
    await vi.waitFor(() => {
      return expect(operations.findByLabel('Updating checkbox')?.status).toBe('failed')
    })
    await view.unmount()
  })

  it('renders a collapsed source item expanded', async () => {
    // The parent is folded in the source note (`+` marker), so its line is
    // sliced into the context verbatim; the snippet must still show the
    // mention underneath instead of folding it away.
    const view = await renderSnippet([], '+ parent line\n  - mention of [[Roadmap]]')
    expect(view.container.querySelector('[data-list-collapsed]')).toBeNull()
    expect(view.container.textContent).toContain('mention of')
    await view.unmount()
  })

  it('refuses a click on a checkbox with no source item and reports it', async () => {
    const unanchored: SnippetTask[] = [{ locator: null, checked: true, text: 'square box' }]
    const view = await renderSnippet(unanchored, '- [[Roadmap]] plan\n  - [x] square box')
    await userEvent.click(view.container.querySelector('input[type="checkbox"]')!)
    expect(toggleAt).not.toHaveBeenCalled()
    await vi.waitFor(() => {
      expect(operations.findByLabel('Updating checkbox')?.status).toBe('failed')
    })
    await view.unmount()
  })
})

describe('BacklinkSnippet wiki-link chips', () => {
  it('labels chips through the host resolver and reports the full target', async () => {
    const onWikilinkClick = vi.fn()
    const view = await renderSnippet(
      [],
      '- see [[Tim MacCaw // Dad|Dad]] and [[Tim MacCaw // Dad]]',
      onWikilinkClick,
    )
    const chips = view.getByTestId('wikilink')
    await expect.element(chips.first()).toMatchTextContent(/^Dad$/)
    await expect.element(chips.last()).toMatchTextContent(/^Tim MacCaw$/)
    await chips.first().click()
    expect(onWikilinkClick).toHaveBeenCalledWith(
      expect.objectContaining({ target: 'Tim MacCaw // Dad' }),
    )
    await view.unmount()
  })
})
