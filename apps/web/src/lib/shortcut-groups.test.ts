import { describe, expect, it } from 'vitest'
import { compactRange, shortcutGroups, type ShortcutRow } from './shortcut-groups.ts'
import { APP_SHORTCUTS, EDITOR_SHORTCUTS } from './shortcuts.ts'

describe('shortcut groups', () => {
  it('preserves each registered binding exactly once', () => {
    const rows: ShortcutRow[] = Object.values(shortcutGroups('', (key) => key)).flat()
    const expanded = rows.flatMap(({ binding, rangeEnd }) => {
      return rangeEnd
        ? Array.from({ length: rangeEnd }, (_, i) => binding.slice(0, -1) + (i + 1))
        : binding
    })
    expect(expanded.sort()).toEqual(
      [...APP_SHORTCUTS, ...EDITOR_SHORTCUTS].map((item) => item.binding).sort(),
    )
  })
  it('keeps missing or reassigned digits out of ranges', () => {
    const first = { description: 'Heading 1', binding: 'Mod-Alt-1' }
    const other = { description: 'Other', binding: 'Mod-Alt-2' }
    expect(compactRange([first], 'Mod-Alt-', 2, 'Heading')).toEqual([first])
    expect(compactRange([first, other], 'Mod-Alt-', 2, 'Heading')).toEqual([first, other])
  })
})
