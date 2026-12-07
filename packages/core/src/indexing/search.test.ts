import { describe, expect, it } from 'vitest'
import { displaySnippet, HIGHLIGHT_END, HIGHLIGHT_START, parseHighlights } from './search.ts'

const mark = (text: string): string => `${HIGHLIGHT_START}${text}${HIGHLIGHT_END}`

describe('displaySnippet', () => {
  it('drops common Markdown decoration while preserving highlight markers', () => {
    expect(
      displaySnippet(`## Notes **${mark('rust')}** and [[Target|an alias]]`),
    ).toBe(`Notes ${mark('rust')} and an alias`)
  })

  it('flattens inline links, emphasis, and wiki targets', () => {
    expect(
      displaySnippet('[guide](https://example.com) and *italic* and [[Target]]'),
    ).toBe('guide and italic and Target')
  })

  it('removes a heading marker after an FTS ellipsis without touching identifiers', () => {
    expect(displaySnippet('…## Heading with snake_case_name')).toBe(
      '…Heading with snake_case_name',
    )
  })
})

describe('parseHighlights', () => {
  it('splits a snippet into plain and highlighted runs', () => {
    expect(parseHighlights(`…notes about ${mark('rust')} and ${mark('sqlite')} here`)).toEqual([
      { text: '…notes about ', highlighted: false },
      { text: 'rust', highlighted: true },
      { text: ' and ', highlighted: false },
      { text: 'sqlite', highlighted: true },
      { text: ' here', highlighted: false },
    ])
  })

  it('handles snippets with no matches and empty input', () => {
    expect(parseHighlights('plain text')).toEqual([{ text: 'plain text', highlighted: false }])
    expect(parseHighlights('')).toEqual([])
  })

  it('handles a snippet that is one whole match', () => {
    expect(parseHighlights(mark('everything'))).toEqual([{ text: 'everything', highlighted: true }])
  })
})
