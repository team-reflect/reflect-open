import { formatBinding } from '@reflect/app'
import { useMemo, type ReactElement } from 'react'
import { Kbd } from '@/components/kbd.tsx'
import type { ShortcutGroup, ShortcutRow } from '@/lib/shortcuts.ts'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

/**
 * One cheat-sheet group: a heading, then rows of a description and one
 * keycap per key.
 */
export function ShortcutList({ group }: { group: ShortcutGroup }): ReactElement {
  return (
    <section className="mb-6 break-inside-avoid">
      <h3 className="mb-1 text-2xs font-medium text-text-muted">{group.title}</h3>
      <ul>
        {group.rows.map((row) => (
          <ShortcutListRow key={row.binding} row={row} />
        ))}
      </ul>
    </section>
  )
}

function ShortcutListRow({ row }: { row: ShortcutRow }): ReactElement {
  const { keymap } = useAppServices()
  const { platform } = useCoreServices()
  const keys = useMemo(() => {
    const formatted = formatBinding(row.binding, platform.isApplePlatform)
    if (row.lastKey !== undefined) {
      formatted[formatted.length - 1] = `${formatted.at(-1)}–${row.lastKey}`
    }
    return formatted
  }, [row, platform])
  const label = keymap.formatLabel(row.binding)
  return (
    <li className="flex items-start justify-between gap-3 py-1 text-sm text-text">
      <span className="min-w-0 py-0.5 text-pretty">{row.description}</span>
      <span className="sr-only">
        {row.lastKey === undefined ? label : `${label} to ${row.lastKey}`}
      </span>
      <span aria-hidden className="flex shrink-0 gap-1">
        {keys.map((key, index) => (
          <Kbd key={index} className="h-6 min-w-6 px-1.5 text-2xs font-medium text-text-secondary">
            {key}
          </Kbd>
        ))}
      </span>
    </li>
  )
}
