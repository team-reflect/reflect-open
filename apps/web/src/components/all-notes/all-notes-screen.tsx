import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
} from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { VirtualizerHandle } from 'virtua'
import { canTrashNote } from '@reflect/core'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button.tsx'
import { useNoteLinkNavigation, type ModClickEvent } from '@/hooks/use-note-link-navigation.ts'
import { useNoteRows } from '@/hooks/note-row-overlay.ts'
import { queryKeys } from '@/lib/query-client.ts'
import { useOpenNoteMenu } from '@/lib/notes/use-open-note-menu.ts'
import { useListSelection } from '@/lib/selection/use-list-selection.ts'
import { useScrollRestoration } from '@/lib/use-scroll-restoration.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import {
  buildAllNotesSearch,
  EMPTY_ALL_NOTES_FILTERS,
  routeForAllNotesTab,
  routeForPath,
  type AllNotesTab,
} from '@reflect/app'
import { useRouterActions } from '@/routing/router.tsx'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'
import { useAllNotesPinnedFirst } from '@/hooks/use-all-notes-pinned-first.ts'
import { AllNotesTabs } from './all-notes-tabs.tsx'
import { AllNotesTable, scrollRowIntoView } from './all-notes-table.tsx'
import { AllNotesTrashDialog } from './all-notes-trash-dialog.tsx'
import { NewNoteButton } from './new-note-button.tsx'
import { useAllNotesKeyboard } from './use-all-notes-keyboard.ts'
import { isModEvent } from '@meowdown/core'

interface AllNotesScreenProps {
  tab: AllNotesTab
}

/**
 * The All Notes screen (a routed view, like settings): every non-daily note,
 * newest first (pinned first when the setting asks), filterable by pin or
 * tag. The active filter lives on the route so back/forward and "open a note,
 * come back" keep it. Daily notes are deliberately absent from the unfiltered
 * view, but appear when they are pinned (Pinned tab) or match the active tag.
 *
 * Rows are multi-selectable (Reflect Classic parity), and keyboard shortcuts
 * act on the selection. Trash goes to the OS trash, after a confirm.
 *
 * Owns its scroll container (the daily stream's shape, not `ScrollRestored`'s)
 * so the header and tab bar stay put while the virtualized table scrolls,
 * wired to the router's per-entry scroll memory by hand.
 */
export function AllNotesScreen({ tab }: AllNotesScreenProps): ReactElement {
  const graph = useGraphInfo()
  const { indexQuery } = useCoreServices()
  const { allNotesSearch } = useAppServices()
  const pinnedFirst = useAllNotesPinnedFirst()
  const { navigate } = useRouterActions()
  const navigateNoteLink = useNoteLinkNavigation()
  const scrollRef = useRef<HTMLDivElement>(null)
  // The surface, so the keyboard shortcuts can scope to it (and focus it on mount).
  const rootRef = useRef<HTMLDivElement>(null)

  const enabled = graph !== null

  const pinnedOnly = tab.kind === 'pinned'
  const tag = tab.tag ?? null
  const parsed = useMemo(
    () => buildAllNotesSearch('', { ...EMPTY_ALL_NOTES_FILTERS, pinned: pinnedOnly }, tag),
    [pinnedOnly, tag],
  )
  const searchOptions = { hybrid: false, pinnedFirst }
  const { data: indexedNotes, isPlaceholderData } = useQuery({
    queryKey: queryKeys.index.allNotesSearch(graph?.root, parsed, searchOptions),
    queryFn: () => allNotesSearch.search(parsed, searchOptions),
    enabled,
    // The last loaded list while a filter switch loads the next, so the table
    // doesn't flash empty.
    placeholderData: keepPreviousData,
  })
  // Unfiltered, the list holds every note that can be trashed; a held
  // previous list may not.
  const notes = useNoteRows(indexedNotes, {
    complete: tab.kind === 'all' && !isPlaceholderData,
  })
  const { data: facets } = useQuery({
    queryKey: queryKeys.index.allNotesTags(graph?.root),
    queryFn: () => indexQuery.listNoteTags(),
    enabled,
  })

  // The scroll restore waits for the live list.
  const ready = !isPlaceholderData && notes !== undefined
  const { onScroll } = useScrollRestoration(scrollRef, ready)

  // Render order, flat.
  const orderedPaths = useMemo(() => (notes ?? []).map((note) => note.path), [notes])
  const selection = useListSelection(orderedPaths)
  const openNote = useCallback(
    (path: string, event?: ModClickEvent) => {
      navigateNoteLink({
        target: routeForPath(path),
        openInNewWindow: event !== undefined && isModEvent(event),
      })
    },
    [navigateNoteLink],
  )
  const selectTab = useCallback(
    (next: AllNotesTab) => navigate(routeForAllNotesTab(next)),
    [navigate],
  )

  // The bulk-trash confirm: the screen owns whether it's open and which paths it
  // acts on (snapshotted at open time, since the delete prunes the live
  // selection); the dialog owns the delete and its error. Daily rows remain
  // selectable for keyboard navigation, but are never valid trash targets.
  const [pendingTrash, setPendingTrash] = useState<{
    paths: readonly string[]
    inSelection: boolean
  } | null>(null)
  const trashableSelectedPaths = useMemo(
    () => [...selection.selected].filter((path) => canTrashNote(path)),
    [selection.selected],
  )
  const requestTrash = useCallback((paths: readonly string[], inSelection: boolean) => {
    const trashable = paths.filter((path) => canTrashNote(path))
    if (trashable.length > 0) {
      setPendingTrash({ paths: trashable, inSelection })
    }
  }, [])
  const openTrashConfirm = useCallback(() => {
    requestTrash(trashableSelectedPaths, true)
  }, [requestTrash, trashableSelectedPaths])
  const closeTrashConfirm = useCallback((open: boolean) => {
    if (!open) {
      setPendingTrash(null)
    }
  }, [])
  const { clear: clearSelection, getSelected } = selection
  const onTrashed = useCallback(() => {
    if (pendingTrash?.inSelection ?? false) {
      clearSelection()
    }
  }, [pendingTrash, clearSelection])

  const openNoteMenu = useOpenNoteMenu()
  // A selected row targets the whole selection, any other row only itself without selecting it.
  const onListContextMenu = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (!(event.target instanceof Element)) {
        return
      }
      const path = event.target.closest<HTMLElement>('[data-note-path]')?.dataset.notePath
      const rows = notes ?? []
      const note = rows.find((candidate) => candidate.path === path)
      if (note === undefined) {
        return
      }
      event.preventDefault()
      const selected = getSelected()
      const inSelection = selected.has(note.path)
      openNoteMenu({
        surface: 'allNotes',
        notes: inSelection ? rows.filter((row) => selected.has(row.path)) : [note],
        onTrash: (paths) => requestTrash(paths, inSelection),
      })
    },
    [notes, getSelected, openNoteMenu, requestTrash],
  )

  const virtualizerRef = useRef<VirtualizerHandle>(null)
  const scrollToIndex = useCallback(
    (index: number) => scrollRowIntoView(virtualizerRef.current, index),
    [],
  )

  useAllNotesKeyboard({
    selection,
    orderedPaths,
    onOpen: openNote,
    onRequestTrash: openTrashConfirm,
    rootRef,
    scrollToIndex,
  })

  // Move focus into the surface on mount so the shortcuts work the moment you
  // navigate here, without first clicking the list (mirrors the Tasks view).
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      aria-label="All notes"
      className="flex h-full min-h-0 flex-col outline-none"
    >
      <header className="flex flex-none flex-wrap items-center justify-between gap-3 border-b border-border py-4 pl-12 pr-7">
        <h1 className="text-[15px] font-semibold text-text">Notes</h1>
        <div className="flex flex-wrap items-center gap-3">
          {trashableSelectedPaths.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              aria-label={`Trash (${trashableSelectedPaths.length})`}
              onClick={openTrashConfirm}
              className="text-text-secondary hover:text-destructive"
            >
              <Trash2 aria-hidden className="size-3.5" />
              <span>Trash</span>
              <span
                aria-hidden
                className="flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive/10 px-1 text-[10px] font-semibold leading-none tabular-nums text-destructive"
              >
                {trashableSelectedPaths.length}
              </span>
            </Button>
          ) : null}
          <AllNotesTabs active={tab} facets={facets ?? []} onSelect={selectTab} />
          <NewNoteButton />
        </div>
      </header>
      <div
        ref={scrollRef}
        data-testid="all-notes-scroll"
        onScroll={onScroll}
        onContextMenu={onListContextMenu}
        className="min-h-0 flex-1 overflow-auto"
      >
        <AllNotesTable
          notes={notes}
          emptyMessage={
            tab.kind === 'pinned'
              ? 'No pinned notes.'
              : tab.kind === 'all'
                ? 'No notes yet.'
                : `No notes tagged #${tab.tag}.`
          }
          showPinIcon={pinnedFirst}
          selection={selection}
          onOpen={openNote}
          virtualizerRef={virtualizerRef}
        />
      </div>

      <AllNotesTrashDialog
        open={pendingTrash !== null}
        onOpenChange={closeTrashConfirm}
        paths={pendingTrash?.paths ?? []}
        onTrashed={onTrashed}
      />
    </div>
  )
}
