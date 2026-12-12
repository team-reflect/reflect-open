import { describe, expect, it } from 'vitest'
import { collapseRuns, shortcutGroups } from './shortcut-groups.ts'
import { APP_SHORTCUTS, EDITOR_SHORTCUTS } from './shortcuts.ts'

describe('shortcut groups', () => {
  it('preserves every registered binding when compacting ranges', () => {
    const groups = shortcutGroups('', true)
    const expanded = [...groups.values()].flat().flatMap(({ binding, rangeEnd }) => {
      if (!rangeEnd) return binding
      const first = Number(binding.slice(-1))
      return Array.from(
        { length: rangeEnd - first + 1 },
        (_, i) => binding.slice(0, -1) + (i + first),
      )
    })
    expect(expanded.sort()).toEqual(
      [...APP_SHORTCUTS, ...EDITOR_SHORTCUTS].map((item) => item.binding).sort(),
    )
  })

  it('splits ranges at gaps, changes in title, or different modifiers', () => {
    const items = [2, 3, 5, 6, 7, 8].map((i) => ({
      id: 'workspace.' + i,
      binding: 'Mod-' + i,
      description: 'Workspace ' + i,
    }))
    const tail = [
      { id: 'workspace.alt9', binding: 'Alt-9', description: 'Workspace 9' },
      { id: 'graph.9', binding: 'Mod-9', description: 'Graph 9' },
    ]
    expect(collapseRuns([...items, ...tail])).toEqual([
      { id: 'workspace.2', binding: 'Mod-2', description: 'Workspace 2–3', rangeEnd: 3 },
      { id: 'workspace.5', binding: 'Mod-5', description: 'Workspace 5–8', rangeEnd: 8 },
      ...tail,
    ])
  })

  it('matches platform aliases and alternative modifier order', () => {
    const bindings = (term: string, apple: boolean) => {
      return [...shortcutGroups(term, apple).values()].flat().map((row) => row.binding)
    }
    for (const term of ['Ctrl Shift J', 'Shift+Ctrl+J', 'Mod-Shift-j']) {
      expect(bindings(term, false)).toEqual(['Mod-Shift-j'])
    }
    for (const term of ['⇧⌘J', '⌘⇧J', 'Command+Shift+J']) {
      expect(bindings(term, true)).toEqual(['Mod-Shift-j'])
    }
    expect(bindings('⌘J', true)).toEqual(['Mod-j'])
    expect(bindings('Mod-Enter', false)).toEqual(['Mod-Enter'])
  })

  it('filters by group, action or binding before compacting ranges', () => {
    expect(shortcutGroups('Formatting', true).get('Formatting')).toContainEqual(
      expect.objectContaining({ description: 'Bold' }),
    )
    expect(shortcutGroups('Option Cmd 3', true).get('Blocks')?.[0]?.description).toBe('Heading 3')
    expect(shortcutGroups('Heading 3', true).get('Blocks')).toHaveLength(1)
    expect(shortcutGroups('Heading', true).get('Blocks')?.[0]?.description).toBe('Heading 1–6')
  })
})
