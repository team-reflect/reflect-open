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
  const highlighted = { ...capture, selection: '  First line\r\n\n\n\nSecond line  ' }
  const quoted = (selection: string, post = '20'): XPostEnvelope => ({
    ...capture,
    data: { ...capture.data, id: post },
    selection,
  })

  it('quotes the selection under a new embed, for likes and URL-only saves too', () => {
    expect(appendXPost('', highlighted)).toBe(
      '## X bookmarks\n\n![](https://x.com/i/status/20)\n\n> First line\n>\n> Second line\n',
    )
    const { data: _data, ...metadata } = capture
    expect(appendXPost('', { ...metadata, kind: 'x-like', postId: '20', selection: 'Hi' })).toBe(
      '## X likes\n\n![](https://x.com/i/status/20)\n\n> Hi\n',
    )
  })

  it('quotes after the block that links the post', () => {
    const saved = '---\nprivate: true\n---\n![](https://x.com/i/status/20)\nMy aside\n\n## Later\n'
    expect(appendXPost(saved, quoted('Quoted'))).toBe(
      '---\nprivate: true\n---\n![](https://x.com/i/status/20)\nMy aside\n\n> Quoted\n\n## Later\n',
    )
    const alias = 'Read [this](https://twitter.com/jack/status/20?s=1)'
    expect(appendXPost(alias, quoted('Quoted'))).toBe(`${alias}\n\n> Quoted\n`)
    const table = '| Post |\n| --- |\n| [a](https://x.com/a/status/20) |\n| b |\n'
    expect(appendXPost(table, quoted('Quoted'))).toBe(`${table}\n> Quoted\n`)
  })

  it('keeps a list whole by quoting inside the item', () => {
    const list = '- [ ] read ![](https://x.com/i/status/20)\n- next\n'
    expect(appendXPost(list, quoted('One\n\nTwo'))).toBe(
      '- [ ] read ![](https://x.com/i/status/20)\n\n  > One\n  >\n  > Two\n- next\n',
    )
    const saved = appendXPost(list, quoted('One'))
    expect(appendXPost(saved, quoted('One'))).toBe(saved)
    expect(parseNote({ path: '', source: saved }).links).toHaveLength(1)
  })

  it('quotes after a blockquote that holds the list, and replays once', () => {
    const list = '> - ![](https://x.com/i/status/20)\n> - next\n'
    const saved = appendXPost(list, quoted('One\n\nTwo'))
    expect(saved).toBe(`${list}\n> One\n>\n> Two\n`)
    expect(appendXPost(saved, quoted('One\n\nTwo'))).toBe(saved)
    const inner = '- > - ![](https://x.com/i/status/20)\n- next\n'
    const savedInner = appendXPost(inner, quoted('One'))
    expect(savedInner).toBe('- > - ![](https://x.com/i/status/20)\n\n  > One\n- next\n')
    expect(appendXPost(savedInner, quoted('One'))).toBe(savedInner)
  })

  it('replays without quoting twice, and adds a new passage below the others', () => {
    const saved = appendXPost('', highlighted)
    expect(appendXPost(saved, highlighted)).toBe(saved)
    expect(appendXPost(saved.replaceAll('\n', '\r\n'), highlighted)).toBe(
      saved.replaceAll('\n', '\r\n'),
    )
    expect(appendXPost(saved, quoted('First'))).toBe(`${saved}\n> First\n`)
  })

  it('looks for an earlier quote only under the same post', () => {
    const saved = appendXPost(appendXPost('', quoted('', '20')), quoted('Shared', '21'))
    expect(appendXPost(saved, quoted('Shared'))).toBe(
      '## X bookmarks\n\n![](https://x.com/i/status/20)\n\n> Shared\n\n![](https://x.com/i/status/21)\n\n> Shared\n',
    )
  })

  it('ignores a blank selection', () => {
    expect(appendXPost('', { ...capture, selection: ' \n ' })).toBe(appendXPost('', capture))
  })
})
