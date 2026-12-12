import {
  Compass,
  NotebookText,
  PanelsTopLeft,
  Search,
  Sparkles,
  Type,
  ListTree,
  TextCursorInput,
  Keyboard,
  type LucideIcon,
} from 'lucide-react'
import { ShortcutKeys } from '@/components/shortcut-keys.tsx'
import {
  SHORTCUT_COLUMNS,
  shortcutGroups,
  type ShortcutGroup,
  type ShortcutRow,
} from '@/lib/shortcut-groups.ts'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

const icons: Record<ShortcutGroup, LucideIcon> = {
  Navigation: Compass,
  Notes: NotebookText,
  General: PanelsTopLeft,
  Find: Search,
  AI: Sparkles,
  Formatting: Type,
  Blocks: ListTree,
  'Caret and selection': TextCursorInput,
  More: Keyboard,
}

function ShortcutSection({ title, rows }: { title: ShortcutGroup; rows: ShortcutRow[] }) {
  const { keymap } = useAppServices()
  const Icon = icons[title]
  return (
    <section>
      <h3 className="mb-1 flex items-center gap-2 text-xs font-semibold text-text-secondary">
        <Icon aria-hidden className="size-4 text-text-muted" />
        {title}
      </h3>
      <ul>
        {rows.map(({ description, binding, rangeEnd }) => (
          <li
            key={binding}
            className="-mx-2 flex items-start justify-between gap-3 rounded-md px-2 py-0.5 text-sm leading-5 text-text hover:bg-surface-hover"
          >
            <span className="min-w-0 py-0.5 text-pretty wrap-break-word">{description}</span>
            <span className="sr-only">
              {keymap.formatLabel(binding)}
              {rangeEnd && ' through ' + rangeEnd}
            </span>
            <ShortcutKeys binding={binding} variant="separate" rangeEnd={rangeEnd} />
          </li>
        ))}
      </ul>
    </section>
  )
}

export function ShortcutList({ query }: { query: string }) {
  const { platform } = useCoreServices()
  const term = query.trim()
  const groups = shortcutGroups(term, platform.isApplePlatform)
  const count = [...groups.values()].reduce((sum, rows) => sum + rows.length, 0)
  const sections = term ? [SHORTCUT_COLUMNS.flat()] : SHORTCUT_COLUMNS
  return (
    <>
      <p
        role="status"
        className={
          count
            ? 'sr-only'
            : 'min-h-48 px-6 py-16 text-center text-sm wrap-break-word text-text-secondary'
        }
      >
        {count === 0 ? (
          <>No shortcuts match “{term}”.</>
        ) : count === 1 ? (
          '1 shortcut row'
        ) : (
          count + ' shortcut rows'
        )}
      </p>
      {count > 0 && (
        <div className={term ? 'mx-auto min-h-48 max-w-xl' : 'grid sm:grid-cols-2 sm:divide-x'}>
          {sections.map((column) => (
            <div key={column[0]} className="min-w-0 space-y-2 px-4 py-3 lg:px-6">
              {column.map((title) => {
                const rows = groups.get(title)
                return rows && <ShortcutSection key={title} title={title} rows={rows} />
              })}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
