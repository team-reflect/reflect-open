import type { ReactElement } from 'react'
import { cleanup } from 'vitest-browser-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScreenProvider, useScreenEntry } from '@/routing/router.tsx'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { useArrivalFocus } from './use-arrival-focus.ts'

interface FocusProps {
  arrivalSeq: number
  arrivalFocusEditor: boolean
  selectText?: boolean
  covered?: boolean
}

interface FocusTarget {
  current: { focus: () => void; select: () => void }
}

function Harness({ props, target }: { props: FocusProps; target: FocusTarget }): ReactElement {
  const entry = useScreenEntry()
  const { selectText = false, covered = false, ...arrival } = props
  return (
    <ScreenProvider entry={{ ...entry, ...arrival }} focused={!covered}>
      <Probe target={target} selectText={selectText} />
    </ScreenProvider>
  )
}

function Probe({ target, selectText }: { target: FocusTarget; selectText: boolean }): null {
  useArrivalFocus(target, { selectText })
  return null
}

async function mountFocus(initial: FocusProps) {
  const focus = vi.fn()
  const select = vi.fn()
  const target = { current: { focus, select } }
  const view = await renderInApp(<Harness props={initial} target={target} />)
  const hook = {
    rerender: (props: FocusProps) => view.rerender(<Harness props={props} target={target} />),
  }
  return { hook, focus, select }
}

afterEach(async () => {
  await cleanup()
})

describe('useArrivalFocus', () => {
  it('a plain mount does not focus', async () => {
    const { focus } = await mountFocus({ arrivalSeq: 3, arrivalFocusEditor: false })
    expect(focus).not.toHaveBeenCalled()
  })

  it('honors a focus arrival that raced the mount', async () => {
    // Both double-tap navigations landed before the remounting screen first
    // committed: the mount already sees the final seq with the focus flag up.
    const { focus } = await mountFocus({ arrivalSeq: 3, arrivalFocusEditor: true })
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('focuses on a capture re-arrival (the double-tap while already shown)', async () => {
    const { hook, focus } = await mountFocus({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
    })
    await hook.rerender({ arrivalSeq: 2, arrivalFocusEditor: true })
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('consumes each arrival once — unrelated re-renders do not re-focus', async () => {
    const { hook, focus } = await mountFocus({
      arrivalSeq: 2,
      arrivalFocusEditor: true,
    })
    await hook.rerender({ arrivalSeq: 2, arrivalFocusEditor: true })
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('ignores arrivals without the focus flag', async () => {
    const { hook, focus } = await mountFocus({
      arrivalSeq: 1,
      arrivalFocusEditor: false,
    })
    await hook.rerender({ arrivalSeq: 2, arrivalFocusEditor: false })
    expect(focus).not.toHaveBeenCalled()
  })

  it('leaves the focus request of a covered screen alone, also once it is on top', async () => {
    const { hook, focus } = await mountFocus({
      arrivalSeq: 3,
      arrivalFocusEditor: true,
      covered: true,
    })
    await hook.rerender({ arrivalSeq: 3, arrivalFocusEditor: true })
    expect(focus).not.toHaveBeenCalled()
  })

  it('selects the text of a selectable target on a selecting arrival', async () => {
    const { select } = await mountFocus({
      arrivalSeq: 3,
      arrivalFocusEditor: true,
      selectText: true,
    })
    expect(select).toHaveBeenCalledTimes(1)
  })
})
