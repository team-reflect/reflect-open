import { useMemo, useRef, useState, type ReactElement } from 'react'
import { SearchIcon } from 'lucide-react'
import { ShortcutList } from '@/components/shortcut-list.tsx'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog.tsx'
import { Input } from '@/components/ui/input.tsx'
import { SHORTCUT_GROUPS } from '@/lib/shortcuts.ts'
import { useShortcuts } from '@/providers/shortcuts-provider.tsx'

/**
 * The ⌘/ cheat-sheet: every registered binding from both keymap scopes,
 * grouped by task, with a filter field.
 */
export function ShortcutsDialog(): ReactElement {
  const { open, closeShortcuts } = useShortcuts()
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) {
      return SHORTCUT_GROUPS
    }
    return SHORTCUT_GROUPS.map((group) =>
      group.title.toLowerCase().includes(needle)
        ? group
        : {
            ...group,
            rows: group.rows.filter((row) => row.description.toLowerCase().includes(needle)),
          },
    ).filter((group) => group.rows.length > 0)
  }, [query])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          closeShortcuts()
          setQuery('')
        }
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        initialFocus={searchRef}
        className="grid h-200 max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-2xl lg:max-w-4xl"
      >
        <DialogHeader className="gap-3 border-b border-border px-5 pt-4 pb-3">
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <div className="relative">
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-text-muted"
            />
            <Input
              ref={searchRef}
              aria-label="Filter shortcuts"
              placeholder="Filter shortcuts"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-8"
            />
          </div>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto px-5 pt-4 scroll-fade-y">
          {groups.length === 0 ? (
            <p className="pb-6 text-sm text-text-muted">No shortcuts match “{query.trim()}”.</p>
          ) : (
            <div className="gap-x-8 sm:columns-2 lg:columns-3">
              {groups.map((group) => (
                <ShortcutList key={group.title} group={group} />
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
