import { useState, type ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mouse } from 'vitest-browser-commands/playwright'
import { createTestAppServices } from '@reflect/app/testing'
import { WritableStore } from '@reflect/core'
import {
  createTestCoreServices,
  createTestDatabaseService,
  type TestCoreServices,
} from '@reflect/core/testing'
import { act } from '@/test-utils/act.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { scrollElement, touch } from '@/test-utils/scroll.ts'
import { SwipeRow } from './swipe-row.tsx'

const ROW_KEY = 'row'

let core: TestCoreServices
const onArchive = vi.fn()
const onDelete = vi.fn()

function Harness({
  initiallyRevealed = false,
  fullSwipe = false,
}: {
  initiallyRevealed?: boolean
  fullSwipe?: boolean
}): ReactElement {
  const [openRowKeyStore] = useState(
    () => new WritableStore<string | null>(initiallyRevealed ? ROW_KEY : null),
  )
  return (
    <div style={{ width: 360, height: 48 }}>
      <button
        type="button"
        onClick={() => openRowKeyStore.set(openRowKeyStore.get() === null ? ROW_KEY : null)}
      >
        Toggle
      </button>
      <SwipeRow
        openRowKeyStore={openRowKeyStore}
        rowKey={ROW_KEY}
        fullSwipe={fullSwipe}
        actions={[
          {
            icon: null,
            label: 'Archive',
            ariaLabel: 'Archive',
            destructive: false,
            onSelect: onArchive,
          },
          {
            icon: null,
            label: 'Delete',
            ariaLabel: 'Delete',
            destructive: true,
            onSelect: onDelete,
          },
        ]}
      >
        <span>Row</span>
      </SwipeRow>
    </div>
  )
}

function mount(ui: ReactElement): ReturnType<typeof renderInApp> {
  const appServices = createTestAppServices(core)
  appServices.systemPreferences.reducedMotion.set(true)
  return renderInApp(ui, { core, appServices, route: null })
}

function getScroller(element: Element): HTMLElement {
  const scroller = element.closest<HTMLElement>('[data-slot="swipe-row"]')
  if (scroller === null) {
    throw new Error('no swipe row')
  }
  return scroller
}

/**
 * The scroll position of an open row: the width of its actions.
 */
function getOpenLeft(scroller: HTMLElement): number {
  return scroller.querySelector<HTMLElement>('[data-slot="swipe-row-actions"]')!.offsetWidth
}

/**
 * Clicks the harness's Toggle button in place. A locator click moves the
 * mouse and scrolls first, which a row test does not need.
 */
async function toggle(view: Awaited<ReturnType<typeof mount>>): Promise<void> {
  const button = view.getByRole('button', { name: 'Toggle' }).element() as HTMLElement
  await act(() => {
    button.click()
  })
}

/**
 * Presses the mouse near the trailing edge of the row and drags it left to
 * `x`, leaving the button down.
 */
async function dragTo(scroller: HTMLElement, x: number): Promise<void> {
  const box = scroller.getBoundingClientRect()
  await mouse.move(box.left + 340, box.top + 10)
  await mouse.down()
  await mouse.move(box.left + x, box.top + 10, { steps: 10 })
}

beforeEach(() => {
  core = createTestCoreServices({ database: createTestDatabaseService() })
  onArchive.mockClear()
  onDelete.mockClear()
})

describe('SwipeRow', () => {
  it('reveals the actions once a finger scroll settles open, and closes once it settles shut', async () => {
    const view = await mount(<Harness />)
    const scroller = getScroller(view.getByText('Row').element())
    expect(view.getByRole('button', { name: 'Delete' }).query()).toBeNull()

    await scrollElement({ element: scroller, left: getOpenLeft(scroller), touch: true })
    await expect.element(view.getByRole('button', { name: 'Delete' })).toBeInTheDocument()

    await scrollElement({ element: scroller, left: 0, touch: true })
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Delete' }).query()).toBeNull())
  })

  it('closes the row and runs the action on a tap of the action', async () => {
    const view = await mount(<Harness initiallyRevealed />)
    const scroller = getScroller(view.getByText('Row').element())

    await view.getByRole('button', { name: 'Archive' }).click()
    expect(onArchive).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Archive' }).query()).toBeNull())
    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0))
  })

  it('scrolls itself when the open row changes from outside', async () => {
    const view = await mount(<Harness />)
    const scroller = getScroller(view.getByText('Row').element())

    await toggle(view)
    await expect.element(view.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(getOpenLeft(scroller)))

    await toggle(view)
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Delete' }).query()).toBeNull())
    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0))
  })

  it('keeps its position while a finger is down, and applies the change once it lifts', async () => {
    const view = await mount(<Harness initiallyRevealed />)
    const scroller = getScroller(view.getByText('Row').element())
    const openLeft = getOpenLeft(scroller)

    await touch(scroller, 'start')
    await toggle(view)
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Delete' }).query()).toBeNull())
    expect(scroller.scrollLeft).toBe(openLeft)

    // The finger did not move the row, so no settle report follows.
    await touch(scroller, 'end')
    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0))
  })

  it('runs the last action on the release of a drag past the threshold, and snaps closed', async () => {
    const view = await mount(<Harness fullSwipe />)
    const { haptics } = core.mobile
    const scroller = getScroller(view.getByText('Row').element())

    await dragTo(scroller, 40)
    await vi.waitFor(() => expect(scroller).toHaveAttribute('data-armed'))
    expect(haptics.impacts()).toBe(1)
    expect(onDelete).not.toHaveBeenCalled()

    await mouse.up()
    expect(onDelete).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0))
    await vi.waitFor(() => expect(scroller).not.toHaveAttribute('data-armed'))
    // The row passes the threshold again on its way back without a haptic.
    expect(haptics.impacts()).toBe(1)
    expect(onArchive).not.toHaveBeenCalled()
  })

  it('disarms the full swipe when the drag moves back before the release', async () => {
    const view = await mount(<Harness fullSwipe />)
    const { haptics } = core.mobile
    const scroller = getScroller(view.getByText('Row').element())
    const box = scroller.getBoundingClientRect()

    await dragTo(scroller, 40)
    await vi.waitFor(() => expect(scroller).toHaveAttribute('data-armed'))
    await mouse.move(box.left + 200, box.top + 10, { steps: 10 })
    await vi.waitFor(() => expect(scroller).not.toHaveAttribute('data-armed'))
    expect(haptics.impacts()).toBe(2)
    await mouse.up()

    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(getOpenLeft(scroller)))
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('opens the row when the touch is cancelled past the threshold', async () => {
    const view = await mount(<Harness fullSwipe />)
    const scroller = getScroller(view.getByText('Row').element())

    await dragTo(scroller, 40)
    await vi.waitFor(() => expect(scroller).toHaveAttribute('data-armed'))
    scroller.dispatchEvent(new TouchEvent('touchcancel', { bubbles: true }))
    expect(scroller).not.toHaveAttribute('data-armed')
    await mouse.up()

    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(getOpenLeft(scroller)))
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('does not arm without a press', async () => {
    const view = await mount(<Harness fullSwipe />)
    const scroller = getScroller(view.getByText('Row').element())

    await scrollElement({ element: scroller, left: scroller.scrollWidth - scroller.clientWidth })
    expect(scroller).not.toHaveAttribute('data-armed')
    expect(onDelete).not.toHaveBeenCalled()
  })
})
