import { page } from 'vitest/browser'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect, type ReactElement } from 'react'
import { act } from '@/test-utils/act.ts'
import { createSystemClock } from '@reflect/core'
import { createTestDatabaseService, createTestCoreServices } from '@reflect/core/testing'
import { getIsoToday } from '@reflect/utils'
import { createDayWindow, neighborDate, type NavigateOptions, type Route } from '@reflect/app'
import type { NoteEditorHandle } from '@/editor/note-editor.tsx'
import { useRouterState, useRouterActions } from '@/routing/router.tsx'
import { fireEvent } from '@/test-utils/fire-event.ts'
import '@/test-utils/locator.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { DailyStream } from './daily-stream.tsx'
import { noop, returnFalse } from '@ocavue/utils'

/**
 * The stream's arrival-focus contract: every fresh arrival autofocuses the
 * target day, and only a capture arrival, `navigate(..., { focusEditor:
 * true })`, i.e. ⌘D or the sidebar's Daily notes row, asks for the caret at
 * the *end* of the day's content (append semantics, mobile double-tap
 * parity). NotePane is replaced by a probe that just reports the focus props
 * it was handed; the real mount-and-focus mechanics live in NotePane.
 *
 * Each test navigates *before* the target row exists and only then lets
 * virtua render it, mirroring the real sequence (the arrival's imperative
 * scroll is what brings the day's row into range, and the row reads its
 * focus assignment as it mounts).
 */

/**
 * Focus/selection calls the probe's registered handles receive, as
 * `"<method>:<date>[:<arg>]"`, hoisted so the NotePane mock factory can
 * reach it.
 */
const focusLog = vi.hoisted(() => ({ calls: [] as string[] }))

vi.mock('@/components/note-pane.tsx', () => ({
  NotePane: ({
    dailyDate,
    autoFocus = false,
    autoFocusSelection = 'start',
    registerHandle,
  }: {
    dailyDate?: string
    autoFocus?: boolean
    autoFocusSelection?: 'start' | 'end'
    registerHandle?: (date: string, handle: NoteEditorHandle | null) => void
  }) => {
    // Register a recording handle like the real pane's mounted editor would,
    // so the stream's imperative focus paths (heading click, cross-day arrow
    // navigation) are observable.
    useEffect(() => {
      if (dailyDate === undefined || registerHandle === undefined) {
        return
      }
      registerHandle(dailyDate, {
        getMarkdown: () => '',
        setMarkdown: noop,
        insertMarkdown: noop,
        focus: () => {
          focusLog.calls.push(`focus:${dailyDate}`)
        },
        setSelection: (position: 'start' | 'end') => {
          focusLog.calls.push(`setSelection:${dailyDate}:${position}`)
        },
        getSelection: noop,
        getSelectedText: () => '',
        openSelectionMenu: noop,
        startPendingReplacement: returnFalse,
        appendPendingReplacementText: noop,
        acceptPendingReplacement: noop,
        discardPendingReplacement: noop,
        findNext: noop,
        findPrevious: noop,
      })
      return () => registerHandle(dailyDate, null)
    }, [dailyDate, registerHandle])
    return (
      <div
        data-testid="pane-probe"
        data-date={dailyDate}
        data-autofocus={String(autoFocus)}
        data-selection={autoFocusSelection}
      />
    )
  },
}))

beforeEach(() => {
  focusLog.calls.length = 0
})

type Navigate = (route: Route, options?: NavigateOptions) => void

function NavigateProbe({ onReady }: { onReady: (navigate: Navigate) => void }): null {
  const { navigate } = useRouterActions()
  useEffect(() => {
    onReady(navigate)
  }, [navigate, onReady])
  return null
}

/**
 * The stream as the workspace routes it: the today and daily routes share one
 * mounted instance.
 */
function RoutedStream(): ReactElement {
  const { route } = useRouterState()
  return (
    <DailyStream
      target={route.kind === 'daily' ? { kind: 'date', date: route.date } : { kind: 'today' }}
    />
  )
}

async function renderStream() {
  let navigate: Navigate = () => {
    throw new Error('navigate not ready')
  }
  const view = await renderInApp(
    <div style={{ height: 800 }}>
      <RoutedStream />
      <NavigateProbe
        onReady={(run) => {
          navigate = run
        }}
      />
    </div>,
    {
      // The tests name days by the real date, so the app runs on the system clock.
      core: createTestCoreServices({
        database: createTestDatabaseService(),
        clock: createSystemClock(),
      }),
      settings: { dateFormat: 'mdy' },
      route: { kind: 'today' },
    },
  )
  const paneFor = (date: string) => page.locate(`[data-testid="pane-probe"][data-date="${date}"]`)
  return {
    view,
    navigate: (route: Route, options?: NavigateOptions) => navigate(route, options),
    anchored: (date: string) => expect.element(paneFor(date)).toBeInTheDocument(),
    paneFor,
  }
}

describe('DailyStream arrival focus', () => {
  it('keeps the focused day mounted when an arrival grows the window back', async () => {
    const today = getIsoToday()
    const { view, navigate, anchored, paneFor } = await renderStream()
    await anchored(today)
    paneFor(today)
      .element()
      .dispatchEvent(new FocusEvent('focusin', { bubbles: true }))

    await act(() => navigate({ kind: 'daily', date: '2003-05-01' }))
    await anchored('2003-05-01')

    await expect.element(paneFor(today)).toBeInTheDocument()
    await view.unmount()
  })

  it('a capture arrival (focusEditor) focuses today with the caret at the end', async () => {
    const today = getIsoToday()
    const { view, navigate, anchored, paneFor } = await renderStream()

    await act(() => navigate({ kind: 'today' }, { focusEditor: true }))
    await anchored(today)

    const pane = paneFor(today)
    await expect.element(pane).toHaveAttribute('data-autofocus', 'true')
    await expect.element(pane).toHaveAttribute('data-selection', 'end')
    await view.unmount()
  })

  it('a repeat capture arrival hands the mounted today its focus request at once', async () => {
    const today = getIsoToday()
    const { view, navigate, anchored, paneFor } = await renderStream()
    await anchored(today)

    await act(() => navigate({ kind: 'today' }, { focusEditor: true }))

    const pane = paneFor(today).element()
    expect(pane.getAttribute('data-autofocus')).toBe('true')
    expect(pane.getAttribute('data-selection')).toBe('end')
    await view.unmount()
  })

  it('clicking a day’s date heading focuses that day’s note at its start', async () => {
    const today = getIsoToday()
    const yesterday = neighborDate(createDayWindow(today), today, -1)
    expect(yesterday).not.toBeNull()
    const { view, anchored, paneFor } = await renderStream()
    await anchored(today)
    await expect.element(paneFor(yesterday!)).toBeInTheDocument()
    focusLog.calls.length = 0

    const heading = paneFor(yesterday!).element().closest('section')?.querySelector('h2')
    expect(heading).not.toBeNull()
    fireEvent.click(heading!)

    expect(focusLog.calls).toEqual([`focus:${yesterday}`, `setSelection:${yesterday}:start`])
    await view.unmount()
  })

  it('a heading click focuses even while a selection stands elsewhere', async () => {
    // The heading is unselectable chrome (`user-select: none`), so mousedown
    // on it leaves an editor selection uncollapsed, the click must still
    // focus rather than treating the stale selection as a copy gesture.
    const today = getIsoToday()
    const { view, anchored, paneFor } = await renderStream()
    await anchored(today)
    focusLog.calls.length = 0

    const heading = paneFor(today).element().closest('section')?.querySelector('h2')
    expect(heading).not.toBeNull()
    const range = document.createRange()
    range.selectNodeContents(heading!)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    fireEvent.click(heading!)

    expect(focusLog.calls).toEqual([`focus:${today}`, `setSelection:${today}:start`])
    selection?.removeAllRanges()
    await view.unmount()
  })

  it('an ordinary arrival keeps the default start-of-note focus', async () => {
    const today = getIsoToday()
    const { view, navigate, anchored, paneFor } = await renderStream()

    // A capture arrival first, so the follow-up proves the append intent is
    // one-shot rather than sticky.
    await act(() => navigate({ kind: 'today' }, { focusEditor: true }))
    await act(() => navigate({ kind: 'today' }))
    await anchored(today)

    const pane = paneFor(today)
    await expect.element(pane).toHaveAttribute('data-autofocus', 'true')
    await expect.element(pane).toHaveAttribute('data-selection', 'start')
    await view.unmount()
  })
})
