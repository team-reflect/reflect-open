import { useRef, useState, type ReactElement } from 'react'
import { ShortcutList } from '@/components/shortcut-list.tsx'
import { Button } from '@/components/ui/button.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Search, XIcon } from 'lucide-react'
import { useShortcuts } from '@/providers/shortcuts-provider.tsx'

/**
 * The ⌘/ cheat-sheet: every registered binding from both keymap
 * scopes, in one glanceable dialog. The lists derive from the same registries
 * the bindings fire from, so the sheet can never advertise a dead shortcut.
 */
export function ShortcutsDialog(): ReactElement {
  const searchRef = useRef<HTMLInputElement>(null)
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
        initialFocus={searchRef}
        showCloseButton={false}
        className="inset-x-4 top-1/10 mx-auto flex max-h-4/5 w-auto translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden p-0 shadow-xl sm:inset-x-6 sm:max-w-5xl"
      >
        <DialogHeader className="shrink-0 flex-row flex-wrap items-center gap-x-3 border-b px-5 py-3 sm:flex-nowrap lg:px-6">
          <DialogTitle className="mr-auto py-2">Keyboard shortcuts</DialogTitle>
          <div className="relative order-last w-full sm:order-none sm:w-72">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-text-muted"
              aria-hidden
            />
            <Input
              ref={searchRef}
              aria-label="Search shortcuts"
              placeholder="Search shortcuts"
              className="pl-8"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                listRef.current?.scrollTo(0, 0)
              }}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <DialogClose render={<Button variant="ghost" size="icon" className="-mr-2 lg:-mr-3" />}>
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogClose>
        </DialogHeader>
        <div
          ref={listRef}
          role="region"
          aria-label="Shortcut list"
          tabIndex={0}
          className="min-h-0 min-w-0 scroll-fade-y scroll-fade-4 overflow-y-auto"
        >
          <ShortcutList query={query} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
