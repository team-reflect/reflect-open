import { useRef, useState, type ReactElement } from 'react'
import { ShortcutList } from '@/components/shortcut-list.tsx'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog.tsx'
import { Search } from 'lucide-react'
import { useShortcuts } from '@/providers/shortcuts-provider.tsx'

/**
 * The ⌘/ cheat-sheet: every registered binding from both keymap
 * scopes, in one glanceable dialog. The lists derive from the same registries
 * the bindings fire from, so the sheet can never advertise a dead shortcut.
 */
export function ShortcutsDialog(): ReactElement {
  const listRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const { open, closeShortcuts } = useShortcuts()

  return (
    <Dialog
      open={open}
      onOpenChangeComplete={(shown) => {
        if (!shown) setQuery('')
      }}
      onOpenChange={(next) => {
        if (!next) {
          closeShortcuts()
        }
      }}
    >
      {/* No description: the title + lists are the whole content. */}
      <DialogContent
        aria-describedby={undefined}
        className="top-[max(1rem,calc(50dvh-27rem))] max-h-[min(54rem,calc(100dvh-2rem))] translate-y-0 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 shadow-xl sm:[&>[data-slot=dialog-close]]:top-3.5 sm:max-w-[min(62rem,calc(100%-2rem))]"
      >
        <DialogHeader className="flex-col border-b px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:pr-14 lg:pl-7">
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <label className="flex items-center gap-2 rounded-lg border bg-surface-sunken px-2.5 py-1.5 text-text-secondary focus-within:border-accent sm:w-60">
            <Search size={15} aria-hidden />
            <input
              aria-label="Search shortcuts"
              placeholder="Search shortcuts"
              className="min-w-0 flex-1 text-[13px] text-text outline-none"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                listRef.current?.scrollTo(0, 0)
              }}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        </DialogHeader>
        <div
          ref={listRef}
          role="region"
          aria-label="Shortcut list"
          tabIndex={0}
          className="min-h-0 min-w-0 overflow-y-auto"
        >
          <ShortcutList query={query} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
