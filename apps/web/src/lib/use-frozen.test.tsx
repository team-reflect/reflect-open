import { renderHook } from 'vitest-browser-react'
import { describe, expect, it } from 'vitest'
import { useFrozen } from './use-frozen.ts'

function renderFrozen<T>(value: T) {
  const initialProps = { frozen: false, value }
  return renderHook(
    (props: { frozen: boolean; value: T } = initialProps) => useFrozen(props.frozen, props.value),
    { initialProps },
  )
}

describe('useFrozen', () => {
  it('returns the live value while unfrozen', async () => {
    const { result, rerender } = await renderFrozen('a')
    expect(result.current).toBe('a')

    await rerender({ frozen: false, value: 'b' })
    expect(result.current).toBe('b')
  })

  it('keeps the last unfrozen value while frozen', async () => {
    const { result, rerender } = await renderFrozen('a')

    await rerender({ frozen: true, value: 'b' })
    expect(result.current).toBe('a')

    await rerender({ frozen: true, value: 'c' })
    expect(result.current).toBe('a')

    await rerender({ frozen: false, value: 'd' })
    expect(result.current).toBe('d')
  })

  it('stores a function value as a value', async () => {
    const first = (): string => 'first'
    const second = (): string => 'second'
    const { result, rerender } = await renderFrozen(first)

    await rerender({ frozen: true, value: second })
    expect(result.current).toBe(first)
  })
})
