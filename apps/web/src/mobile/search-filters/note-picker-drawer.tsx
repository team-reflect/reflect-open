import { useDeferredValue, useState, type ReactElement } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { parseSearchQuery } from '@reflect/core'
import { Button } from '@/components/ui/button.tsx'
import { Drawer, DrawerBody, DrawerContent, DrawerTitle } from '@/mobile/scroll-drawer.tsx'
import { queryKeys } from '@/lib/query-client.ts'
import { useFrozen } from '@/lib/use-frozen.ts'
import { SearchInput } from '@/mobile/search-input.tsx'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'
import type { NoteFilterRef } from '@reflect/app'
import { useNoteLabel } from '@/hooks/use-note-label.ts'

const PICKER_LIMIT = 20

interface NotePickerDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The drawer's title — names the link direction ("Linked to"). */
  title: string
  /** The currently chosen note, if any (shows the clear action). */
  current: NoteFilterRef | null
  onPick: (note: NoteFilterRef | null) => void
}

/**
 * The link-filter note picker (Reflect Classic's note-picker modal as a bottom sheet): type
 * to search titles and bodies through the same ranked search as the list, tap
 * to choose. Blank input shows the recency feed, so recent notes are one tap.
 */
export function NotePickerDrawer({
  open,
  onOpenChange,
  title,
  current,
  onPick,
}: NotePickerDrawerProps): ReactElement {
  const graph = useGraphInfo()
  const { search } = useCoreServices()
  const [query, setQuery] = useState('')
  // The last open search and filter, so the exit animation keeps its content.
  const shownQuery = useFrozen(!open, query)
  const shownCurrent = useFrozen(!open, current)
  const deferredQuery = useDeferredValue(shownQuery)

  const { data: hits } = useQuery({
    queryKey: queryKeys.index.mobileNotePicker(graph?.root, deferredQuery),
    queryFn: () => {
      return search.searchWithFilters(parseSearchQuery(deferredQuery), { limit: PICKER_LIMIT })
    },
    enabled: open && graph !== null,
    // Typing re-keys the query as the deferred value settles; holding the
    // previous rows avoids a "No matches" flash between keystrokes.
    placeholderData: keepPreviousData,
  })

  // Closing always drops the picker's search text — a dismissed search must
  // not resurface on the next open.
  const setOpen = (nextOpen: boolean): void => {
    if (!nextOpen) {
      setQuery('')
    }
    onOpenChange(nextOpen)
  }

  const noteLabel = useNoteLabel()

  const pick = (note: NoteFilterRef | null): void => {
    onPick(note)
    setOpen(false)
  }

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerContent>
        <DrawerTitle>{title}</DrawerTitle>
        {/* One scroller, so a drag at its top still closes the sheet. The search
            field sticks to its top instead (no top fade, which would dim it). */}
        <DrawerBody className="px-4 scroll-fade-t-0">
          <div className="sticky top-0 z-10 bg-popover">
            <SearchInput
              placeholder="Find a note…"
              aria-label="Find a note"
              value={shownQuery}
              onValueChange={setQuery}
            />
          </div>
          <div className="flex-1">
            {hits !== undefined && hits.length === 0 && (
              <p className="py-6 text-center text-sm text-text-muted">No matches</p>
            )}
            {(hits ?? []).map((hit) => (
              <button
                key={hit.path}
                type="button"
                onClick={() => pick({ path: hit.path, title: hit.title })}
                className="flex h-12 w-full items-center border-b border-border text-left text-base last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate">{noteLabel(hit)}</span>
              </button>
            ))}
          </div>
          {shownCurrent !== null && (
            <Button variant="ghost" onClick={() => pick(null)}>
              Clear filter
            </Button>
          )}
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  )
}
