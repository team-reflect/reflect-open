import {
  Compass,
  NotebookText,
  PanelsTopLeft,
  Type,
  ListTree,
  TextCursorInput,
  Keyboard,
  type LucideIcon,
} from 'lucide-react'
import { ShortcutKeys } from '@/components/shortcut-keys.tsx'
import { shortcutGroups, type ShortcutGroup, type ShortcutRow } from '@/lib/shortcut-groups.ts'
import { useAppServices } from '@/services/services-provider.tsx'

const columns = [
  ['Navigation', 'Notes', 'App & chat'],
  ['Formatting', 'Blocks & lists', 'Cursor & selection', 'Other'],
] as const
const icons: Record<ShortcutGroup, LucideIcon> = {
  Navigation: Compass,
  Notes: NotebookText,
  'App & chat': PanelsTopLeft,
  Formatting: Type,
  'Blocks & lists': ListTree,
  'Cursor & selection': TextCursorInput,
  Other: Keyboard,
}

function ShortcutSection({ title, rows }: { title: ShortcutGroup; rows: ShortcutRow[] }) {
  const { keymap } = useAppServices()
  const Icon = icons[title]
  return (
    <section>
      <h3 className="mb-1 flex items-center gap-2 text-[13px] font-semibold text-accent-soft-text">
        <Icon aria-hidden size={15} />
        {title}
      </h3>
      <ul>
        {rows.map(({ description, binding, rangeEnd }) => (
          <li
            key={binding}
            className="-mx-2 flex min-h-7 items-center justify-between gap-3 rounded-md px-2 py-0.5 text-[13px] leading-[18px] text-text hover:bg-surface-hover"
          >
            <span className="min-w-0 wrap-anywhere">{description}</span>
            <span className="sr-only">
              {keymap.formatLabel(binding)}
              {rangeEnd && ' through ' + rangeEnd}
            </span>
            <ShortcutKeys binding={binding} separate rangeEnd={rangeEnd} />
          </li>
        ))}
      </ul>
    </section>
  )
}

export function ShortcutList({ query }: { query: string }) {
  const { keymap } = useAppServices()
  const groups = shortcutGroups(query, (binding) => keymap.formatLabel(binding))
  const visible = columns
    .map((column) => column.filter((title) => groups[title].length > 0))
    .filter((column) => column.length > 0)
  const count = Object.values(groups).reduce((sum, rows) => sum + rows.length, 0)
  return (
    <>
      <p role="status" className={count ? 'sr-only' : 'py-16 text-center text-text-secondary'}>
        {count === 0
          ? 'No matching shortcuts'
          : count === 1
            ? '1 shortcut row'
            : count + ' shortcut rows'}
      </p>
      <div
        className={
          visible.length === 2
            ? 'grid min-w-0 min-[680px]:grid-cols-[0.94fr_1.06fr]'
            : 'mx-auto max-w-lg'
        }
      >
        {visible.map((column) => (
          <div
            key={column[0]}
            className="min-w-0 space-y-4 px-5 py-4 min-[680px]:px-4 lg:px-7 min-[680px]:not-first:border-l"
          >
            {column.map((title) => (
              <ShortcutSection key={title} title={title} rows={groups[title]} />
            ))}
          </div>
        ))}
      </div>
    </>
  )
}
