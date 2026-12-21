import { describe, expect, it } from 'vitest'
import { appendXPost } from './bookmark-capture.ts'
import type { XPostEnvelope } from './bookmark-envelope.ts'
import { inboxEnvelopeSchema } from './capture-envelope.ts'
import { parseNote } from '../markdown/extract.ts'

const capture: XPostEnvelope = {
  version: 2,
  kind: 'x-bookmark',
  data: { id: '20', createdAt: '', author: { name: '', handle: '' }, body: [] },
  id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  source: 'extension',
  capturedAt: '2026-09-09T04:00:00Z',
}

describe('appendXPost', () => {
  it('keeps frontmatter and prose while adding the section', () => {
    const source = '---\nprivate: true\n---\nMy unfinished thought\n'
    expect(appendXPost(source, capture)).toBe(
      '---\nprivate: true\n---\nMy unfinished thought\n\n## X bookmarks\n\n![](https://x.com/i/status/20)\n',
    )
  })
  it('replays without duplicating and respects a deleted entry', () => {
    const saved = appendXPost('', capture)
    expect(saved).toBe('## X bookmarks\n\n![](https://x.com/i/status/20)\n')
    expect(appendXPost(saved, capture)).toBe(saved)
    expect(appendXPost(saved, { ...capture, id: '7c9e6679-7425-40de-944b-e07fc1f90ae8' })).toBe(
      saved,
    )
  })
  it('deduplicates URL aliases, but ignores examples inside code fences', () => {
    const fenced = '```md\n![](https://x.com/i/status/20)\n```\n'
    expect(parseNote({ path: '', source: appendXPost(fenced, capture) }).links).toHaveLength(1)
    const alias = '[source](https://twitter.com/jack/status/20?s=1)\n'
    expect(appendXPost(alias, capture)).toBe(alias)
  })
  it('appends ten posts to one section and preserves later sections', () => {
    let source = '## X bookmarks\n\nMy note\n\n## Later\nKeep this\n'
    for (let index = 0; index < 10; index++) {
      source = appendXPost(source, {
        ...capture,
        id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        data: { ...capture.data, id: String(index + 1) },
      })
    }
    expect(parseNote({ path: '', source }).links).toHaveLength(10)
    expect(source).toContain('My note\n\n![](https://x.com/i/status/1)\n')
    expect(source.endsWith('![](https://x.com/i/status/10)\n\n## Later\nKeep this\n')).toBe(true)
  })
})

it('never falls back to the v1 link parser for an unknown kind or version', () => {
  expect(
    inboxEnvelopeSchema.safeParse({
      ...capture,
      version: 99,
      url: 'https://example.com',
      title: 'fallback',
    }).success,
  ).toBe(false)
  expect(
    inboxEnvelopeSchema.safeParse({
      version: 1,
      kind: 'future',
      id: capture.id,
      capturedAt: capture.capturedAt,
      source: 'extension',
      url: 'https://example.com',
      title: 'fallback',
    }).success,
  ).toBe(false)
})

it('keeps one post at its first location across both actions', () => {
  const like = { ...capture, kind: 'x-like' as const }
  const liked = appendXPost('', like)
  expect(liked).toBe('## X likes\n\n![](https://x.com/i/status/20)\n')
  expect(appendXPost(liked, capture)).toBe(liked)
  const bookmarked = appendXPost('', capture)
  expect(appendXPost(bookmarked, like)).toBe(bookmarked)
  const elsewhere = '[already saved](https://twitter.com/jack/status/20)\n'
  expect(appendXPost(elsewhere, like)).toBe(elsewhere)
})

it('adds likes before the next section without altering existing prose', () => {
  const source = '## X likes\n\nMy annotation\n\n## Later\nKeep me\n'
  const saved = appendXPost(source, { ...capture, kind: 'x-like' })
  expect(saved).toBe(
    '## X likes\n\nMy annotation\n\n![](https://x.com/i/status/20)\n\n## Later\nKeep me\n',
  )
})

describe('appendXPost with a selection', () => {
  const embed = '![](https://x.com/i/status/20)'
  const select = (selection: string): XPostEnvelope => ({ ...capture, selection })

  it('quotes the selection under a new embed', () => {
    expect(appendXPost('', select('  First line\r\n\n\n\n    Second line  '))).toBe(
      `## X bookmarks\n\n${embed}\n\n> First line\n>\n> Second line\n`,
    )
    expect(appendXPost('', select(' \n '))).toBe(appendXPost('', capture))
  })

  it('keeps tags, links, and tasks in the selection literal', () => {
    const selection = [
      '#AI and #OpenAI',
      '#Reflect',
      '[[Note]]',
      '+ [ ] task',
      '[post](https://x.com/i/status/21)',
      String.raw`\[[Escaped]]`,
    ].join('\n')
    const source = appendXPost('', select(selection))
    const parsed = parseNote({ path: '', source })
    expect(parsed.tags).toEqual([])
    expect(parsed.wikiLinks).toEqual([])
    expect(parsed.tasks).toEqual([])
    expect(parsed.links.map((link) => link.href)).toEqual(['https://x.com/i/status/20'])
    expect(parsed.displayText).toContain('#AI and #OpenAI #Reflect [[Note]]')
    expect(appendXPost(source, select(selection))).toBe(source)
  })

  it.each([
    [
      'a paragraph',
      `${embed}\nMy aside\n\n## Later\n`,
      `${embed}\nMy aside\n\n> One\n\n## Later\n`,
    ],
    [
      'frontmatter',
      `---\nprivate: true\n---\n${embed}\n`,
      `---\nprivate: true\n---\n${embed}\n\n> One\n`,
    ],
    ['a heading', `## ${embed}\nProse\n`, `## ${embed}\n\n> One\n\nProse\n`],
    ['a list', `- ${embed}\n- next\n\nProse\n`, `- ${embed}\n- next\n\n> One\n\nProse\n`],
    ['a blockquote', `> - ${embed}\n> - next\n`, `> - ${embed}\n> - next\n\n> One\n`],
    [
      'a table',
      `| a |\n| --- |\n| ${embed} |\n| b |\n`,
      `| a |\n| --- |\n| ${embed} |\n| b |\n\n> One\n`,
    ],
  ])('quotes after the whole block when the post is in %s', (_name, source, expected) => {
    expect(appendXPost(source, select('One'))).toBe(expected)
    expect(appendXPost(expected, select('One'))).toBe(expected)
  })

  it('adds a new passage below earlier quotes, and each passage once', () => {
    const source = appendXPost(appendXPost('', select('One')), select('Two'))
    expect(source).toBe(`## X bookmarks\n\n${embed}\n\n> One\n\n> Two\n`)
    expect(appendXPost(source, select('One'))).toBe(source)
  })

  it('stops at a quote that holds another post', () => {
    const other = '> ![](https://x.com/i/status/21)\n\n> One\n'
    expect(appendXPost(`${embed}\n\n${other}`, select('One'))).toBe(`${embed}\n\n> One\n\n${other}`)
  })
})
