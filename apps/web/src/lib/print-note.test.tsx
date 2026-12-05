import { afterEach, describe, expect, it, vi } from 'vitest'
import { printNote } from './print-note.ts'
import { noop } from '@ocavue/utils'

function addBlock(path: string): HTMLElement {
  const block = document.createElement('section')
  block.dataset.printPath = path
  document.body.append(block)
  return block
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('printNote', () => {
  it('marks only the block of the given note, then prints', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(noop)
    const yesterday = addBlock('daily/2026-11-21.md')
    const today = addBlock('daily/2026-11-22.md')
    yesterday.setAttribute('data-print-target', '')

    printNote('daily/2026-11-22.md')

    expect(today.hasAttribute('data-print-target')).toBe(true)
    expect(yesterday.hasAttribute('data-print-target')).toBe(false)
    expect(print).toHaveBeenCalledOnce()
  })

  it('clears the old mark and does not print when the note is not on screen', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(noop)
    addBlock('notes/other.md').setAttribute('data-print-target', '')

    printNote('notes/"quoted".md')

    expect(document.querySelector('[data-print-target]')).toBeNull()
    expect(print).not.toHaveBeenCalled()
  })
})
