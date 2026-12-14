import { afterEach, describe, expect, it, vi } from 'vitest'
import { printNote } from './print-note.ts'

function addBlock(path: string): HTMLElement {
  const block = document.createElement('section')
  block.dataset.printPath = path
  document.body.append(block)
  return block
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('printNote', () => {
  it('marks only the block of the given note, then prints', () => {
    const print = vi.fn()
    const yesterday = addBlock('daily/2026-11-21.md')
    const today = addBlock('daily/2026-11-22.md')
    yesterday.setAttribute('data-print-target', '')

    printNote(document, 'daily/2026-11-22.md', print)

    expect(today.hasAttribute('data-print-target')).toBe(true)
    expect(yesterday.hasAttribute('data-print-target')).toBe(false)
    expect(print).toHaveBeenCalledOnce()
  })

  it('clears the old mark and does not print when the note is not on screen', () => {
    const print = vi.fn()
    addBlock('notes/other.md').setAttribute('data-print-target', '')

    printNote(document, 'notes/"quoted".md', print)

    expect(document.querySelector('[data-print-target]')).toBeNull()
    expect(print).not.toHaveBeenCalled()
  })
})
