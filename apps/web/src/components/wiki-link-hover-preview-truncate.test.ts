import { describe, expect, it } from 'vitest'
import { truncatePreviewMarkdown } from './wiki-link-hover-preview-truncate.ts'

describe('truncatePreviewMarkdown', () => {
  it('returns short notes verbatim without truncation', () => {
    const markdown = '# Alpha\n\nBody paragraph.'
    expect(truncatePreviewMarkdown(markdown)).toEqual({
      content: markdown,
      truncated: false,
    })
  })

  it('truncates notes that exceed the top-level block budget', () => {
    const blocks = Array.from({ length: 12 }, (_, index) => `Paragraph ${index + 1}`)
    const result = truncatePreviewMarkdown(blocks.join('\n\n'))

    expect(result.truncated).toBe(true)
    expect(result.content).toContain('Paragraph 8')
    expect(result.content).not.toContain('Paragraph 9')
  })

  it('truncates notes that exceed the character budget while keeping at least one block', () => {
    const longFirst = 'a'.repeat(1000)
    const result = truncatePreviewMarkdown(`${longFirst}\n\nSecond paragraph`)

    expect(result.truncated).toBe(true)
    expect(result.content).toContain(longFirst)
    expect(result.content).not.toContain('Second paragraph')
  })
})
