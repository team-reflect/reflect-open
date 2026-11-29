import { act } from '@/test-utils/act.ts'
import { Activity, useLayoutEffect, type ReactElement } from 'react'
import { cleanup } from 'vitest-browser-react'
import { afterEach, describe, expect, it } from 'vitest'
import { ScreenProvider, useScreenEntry } from '@/routing/router.tsx'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { useDailyArrivals, type DailyArrivals } from './use-daily-arrivals.ts'

/**
 * The daily surface's arrival bookkeeping (extracted from MobileDaily). The
 * contract: date-preserving re-arrivals re-anchor, capture arrivals focus,
 * swipe echoes do neither — and a focus arrival that raced the surface's
 * remount (the Daily-tab double-tap completing before the remounting screen
 * first commits, the from-another-tab bug) must still be honored.
 */

interface ArrivalProps {
  arrivalSeq: number
  arrivalFocusEditor: boolean
  /**
   * Defaults to true: an arrival that asks for its target.
   */
  arrivalReanchor?: boolean
  date: string
  /**
   * Defaults to false: the surface is the shown tab.
   */
  hidden?: boolean
}

interface HarnessProps {
  props: ArrivalProps
  onArrivals: (arrivals: DailyArrivals) => void
}

function Harness({ props, onArrivals }: HarnessProps): ReactElement {
  const entry = useScreenEntry()
  const { date, arrivalReanchor = true, hidden = false, ...arrival } = props
  return (
    <Activity mode={hidden ? 'hidden' : 'visible'}>
      <ScreenProvider entry={{ ...entry, ...arrival, arrivalReanchor }} focused={!hidden}>
        <Probe date={date} onArrivals={onArrivals} />
      </ScreenProvider>
    </Activity>
  )
}

function Probe({
  date,
  onArrivals,
}: Pick<ArrivalProps, 'date'> & Omit<HarnessProps, 'props'>): null {
  const arrivals = useDailyArrivals(date)
  useLayoutEffect(() => {
    onArrivals(arrivals)
  })
  return null
}

function hasRendered(result: {
  current: DailyArrivals | null
}): result is { current: DailyArrivals } {
  return result.current !== null
}

async function mountArrivals(initial: ArrivalProps) {
  const result: { current: DailyArrivals | null } = { current: null }
  const onArrivals = (arrivals: DailyArrivals): void => {
    result.current = arrivals
  }
  const view = await renderInApp(<Harness props={initial} onArrivals={onArrivals} />)
  if (!hasRendered(result)) {
    throw new Error('useDailyArrivals has not rendered')
  }
  return {
    result,
    rerender: (props: ArrivalProps) => {
      return view.rerender(<Harness props={props} onArrivals={onArrivals} />)
    },
  }
}

afterEach(async () => {
  await cleanup()
})

describe('useDailyArrivals', () => {
  it('a plain mount neither focuses nor re-anchors', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 3,
      arrivalFocusEditor: false,
      date: '2026-07-06',
    })
    expect(hook.result.current.focusDate).toBeNull()
    expect(hook.result.current.resetSeq).toBe(0)
  })

  it('honors a focus arrival that raced the mount', async () => {
    // Both double-tap navigations landed before the remounting surface first
    // committed: the mount already sees the final seq with the focus flag up.
    const hook = await mountArrivals({
      arrivalSeq: 3,
      arrivalFocusEditor: true,
      date: '2026-07-06',
    })
    expect(hook.result.current.focusDate).toBe('2026-07-06')
    expect(hook.result.current.resetSeq).toBe(0)
  })

  it('re-anchors on a date-preserving re-arrival', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
      date: '2026-07-06',
    })
    await hook.rerender({
      arrivalSeq: 2,
      arrivalFocusEditor: false,
      date: '2026-07-06',
    })
    expect(hook.result.current.resetSeq).toBe(1)
    expect(hook.result.current.focusDate).toBeNull()
  })

  it('focuses on a capture re-arrival (the double-tap while already shown)', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
      date: '2026-07-06',
    })
    await hook.rerender({
      arrivalSeq: 2,
      arrivalFocusEditor: true,
      date: '2026-07-06',
    })
    expect(hook.result.current.focusDate).toBe('2026-07-06')
    // The date-preserving arrival still bumps the reset — the slide skips the
    // jump-to-top itself while a focus request is pending.
    expect(hook.result.current.resetSeq).toBe(1)
  })

  it('ignores a swipe echo (the date moved with the seq)', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
      date: '2026-07-06',
    })
    await hook.rerender({
      arrivalSeq: 2,
      arrivalFocusEditor: false,
      date: '2026-07-07',
    })
    expect(hook.result.current.resetSeq).toBe(0)
    expect(hook.result.current.focusDate).toBeNull()
  })

  it('a later non-focus arrival clears a pending focus request', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 1,
      arrivalFocusEditor: true,
      date: '2026-07-06',
    })
    expect(hook.result.current.focusDate).toBe('2026-07-06')
    await hook.rerender({
      arrivalSeq: 2,
      arrivalFocusEditor: false,
      date: '2026-07-07',
    })
    expect(hook.result.current.focusDate).toBeNull()
  })

  it('consumeFocus clears the request without disturbing the reset seq', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 1,
      arrivalFocusEditor: true,
      date: '2026-07-06',
    })
    await act(() => {
      hook.result.current.consumeFocus()
    })
    expect(hook.result.current.focusDate).toBeNull()
    expect(hook.result.current.resetSeq).toBe(0)
  })

  it('a section return keeps the surface where it is', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
      date: '2026-07-06',
    })
    await hook.rerender({
      arrivalSeq: 2,
      arrivalFocusEditor: false,
      arrivalReanchor: false,
      date: '2026-07-06',
    })
    expect(hook.result.current.resetSeq).toBe(0)
  })

  it('a focus arrival that shows the hidden surface again re-anchors and focuses', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
      date: '2026-07-06',
    })
    await hook.rerender({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
      date: '2026-07-06',
      hidden: true,
    })
    await hook.rerender({
      arrivalSeq: 3,
      arrivalFocusEditor: true,
      date: '2026-07-06',
    })
    expect(hook.result.current.resetSeq).toBe(1)
    expect(hook.result.current.focusDate).toBe('2026-07-06')
  })

  it('a history move to the entry of another day clears a pending focus request', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 2,
      arrivalFocusEditor: true,
      date: '2026-07-07',
    })
    expect(hook.result.current.focusDate).toBe('2026-07-07')
    await hook.rerender({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
      arrivalReanchor: false,
      date: '2026-07-06',
    })
    expect(hook.result.current.focusDate).toBeNull()
    expect(hook.result.current.resetSeq).toBe(0)
  })

  it('the first arrival after the shown day rolled over focuses without re-anchoring', async () => {
    const hook = await mountArrivals({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
      date: '2026-07-06',
    })
    await hook.rerender({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
      date: '2026-07-07',
    })
    await hook.rerender({
      arrivalSeq: 2,
      arrivalFocusEditor: true,
      date: '2026-07-07',
    })
    expect(hook.result.current.focusDate).toBe('2026-07-07')
    expect(hook.result.current.resetSeq).toBe(0)
  })
})
