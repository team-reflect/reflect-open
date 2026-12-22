import {
  createTestDatabaseService,
  createTestCoreServices,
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
      // FIXME (reviewed by Claude Opus 5.6 2026-12-22 21:48): This fixture does not match what `extractSnippetTasks` returns, although the comment above says it does: a square locator carries `square: true`. Without the flag, the real `toggleAt` looks for a round task and refuses as `stale`. The test still passes because `toggleAt` is a spy. Add `square: true` here, in the `toHaveBeenCalledWith` below, and in `squareOnly`.
      locator: { revision: 'r1', astPath: [0, 2], markdown: 'square box', checked: true },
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
  operations = core.progress
  toggleAt = vi.spyOn(core.tasks.commands, 'toggleAt').mockResolvedValue()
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

  // FIXME (reviewed by Claude Opus 5.6 2026-12-22 21:48): This test proves only that a spy receives the fixture back. Test what the user gets: put the source note in the test note file, click the box, and expect `- [ ] square box` in the written note. That test fails if `square` is lost anywhere between the click and the write.
  it('writes a square GFM checkbox click through to the source note', async () => {
    const view = await renderSnippet()
    const boxes = view.container.querySelectorAll('input[type="checkbox"]')
    expect((boxes[1] as HTMLInputElement).checked).toBe(true)
    await userEvent.click(boxes[1]!)
    await vi.waitFor(() => expect(toggleAt).toHaveBeenCalledTimes(1))
    expect(toggleAt).toHaveBeenCalledWith('notes/meeting.md', {
      revision: 'r1',
      astPath: [0, 2],
      markdown: 'square box',
      checked: true,
    })
    expect(operations.get()).toEqual([])
    await view.unmount()
  })

  // FIXME (reviewed by Claude Opus 5.6 2026-12-22 21:48): Delete this test. It takes the same path as the test above with one box instead of three. The hook has no branch on the kind, so "square-only" is not a separate case.
  it('writes a click on a square-only snippet through', async () => {
    const squareOnly: SnippetTask[] = [
      {
        locator: { revision: 'r1', astPath: [0, 1], markdown: 'star box', checked: false },
        checked: false,
        text: 'star box',
      },
    ]
    const view = await renderSnippet(squareOnly, '- [[Roadmap]] plan\n  * [ ] star box')
    await userEvent.click(view.container.querySelector('input[type="checkbox"]')!)
    await vi.waitFor(() => expect(toggleAt).toHaveBeenCalledTimes(1))
    expect(toggleAt).toHaveBeenCalledWith('notes/meeting.md', squareOnly[0]!.locator)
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
    await vi.waitFor(() => expect(operations.findByLabel('Updating task')?.status).toBe('failed'))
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

  it('renders checkboxes inert when no checkbox has a source anchor', async () => {
    const unanchored: SnippetTask[] = [{ locator: null, checked: true, text: 'square box' }]
    const view = await renderSnippet(unanchored, '- [[Roadmap]] plan\n  - [x] square box')
    const box = view.container.querySelector('input[type="checkbox"]')!
    await userEvent.click(box, { force: true })
    expect(toggleAt).not.toHaveBeenCalled()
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
