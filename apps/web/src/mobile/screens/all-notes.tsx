import type { TagFacet } from '@reflect/types'
import { useCallback, useDeferredValue, useMemo, useRef, type ReactElement } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { FileText, SearchX } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner.tsx'
import {
  foldTag,
  parseHighlights,
  type DateFormat,
  type FilteredSearchHit,
  formatDayLabel,
} from '@reflect/core'
import {
  buildAllNotesSearch,
  pendingTagToken,
  type AllNotesFilters,
  routeForPath,
} from '@reflect/app'
import { queryKeys } from '@/lib/query-client.ts'
import { useEmbedStatus } from '@/lib/use-embed-status.ts'
import { MobileAskRow } from '@/mobile/ask-row.tsx'
import { useChatButton } from '@/mobile/chat-button.tsx'
import { FilterBar } from '@/mobile/search-filters/filter-bar.tsx'
import { NoteRowList } from '@/mobile/note-row-list.tsx'
import type { NoteRowModel } from '@/mobile/swipeable-note-row.tsx'
import { ChromeTopBar } from '@/mobile/chrome/chrome-top-bar.tsx'
import type { Focusable } from '@/mobile/chrome/screen-chrome.ts'
import { MobileTopBarScrollableRow } from '@/mobile/top-bar.tsx'
import { useArrivalFocus } from '@/mobile/use-arrival-focus.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'
import { useDateFormat, useSemanticSearchEnabled } from '@/providers/settings-provider.tsx'
import { useNoteRows } from '@/hooks/note-row-overlay.ts'
import { useRouterState, useRouterActions } from '@/routing/router.tsx'

/** A search hit resolved into the shared row shape. */
export function rowForHit(hit: FilteredSearchHit, dateFormat: DateFormat): NoteRowModel {
  return {
    path: hit.path,
    // A daily note reads as its day, which no longer lines up with the match
    // offsets of its ISO title.
    titleSegments:
      hit.dailyDate !== null
        ? [{ text: formatDayLabel(hit.dailyDate, dateFormat), highlighted: false }]
        : parseHighlights(hit.highlightedTitle),
    mtime: hit.mtime,
    isPinned: hit.isPinned,
    canDelete: hit.dailyDate === null,
    snippet:
      hit.snippet !== null
        ? parseHighlights(hit.snippet)
        : hit.preview === ''
          ? []
          : [{ text: hit.preview, highlighted: false }],
  }
}

/** The tags matching a half-typed `#…` token, by folded-substring match. */
export function matchingTagFacets(facets: TagFacet[], partial: string): TagFacet[] {
  const needle = foldTag(partial)
  return facets.filter((facet) => foldTag(facet.tag).includes(needle))
}

interface MobileAllNotesProps {
  /** The live search text — lifted to the shell so it survives navigation. */
  query: string
  onQueryChange: (query: string) => void
  /** The active tag filter from the `allNotes` route (`null` = every note). */
  tag: string | null
  /** The badge filters — lifted to the shell so they survive navigation. */
  filters: AllNotesFilters
  onFiltersChange: (filters: AllNotesFilters) => void
}

/**
 * The All tab (Plan 19, V1 parity): a virtualized fixed-row note list with an
 * embedded search bar and AND-composed filter badges. Everything is one
 * search path ({@link buildAllNotesSearch} → `searchAllNotes`): the plain
 * list is the empty query's recall feed (notes only, pinned first, uncapped),
 * badges and typed tokens narrow it, and free text switches to ranked FTS,
 * blended with semantic hits like the ⌘K palette when the model is ready. A
 * trailing `#…` token switches the bar into tag matching (V1): suggestions
 * replace the badge row until the tag is picked or the token completed. The route's tag (a tag tap landed here)
 * rides along as a badge with a back affordance.
 *
 * All is also where Chat lives (there is no Chat tab): the search text can be
 * asked as a question from the Ask row above the results, and the header's
 * Chat button resumes the current conversation.
 */
export function MobileAllNotes({
  query,
  onQueryChange,
  tag,
  filters,
  onFiltersChange,
}: MobileAllNotesProps): ReactElement {
  const graph = useGraphInfo()
  const { noteList, noteCreation } = useCoreServices()
  const { paletteSearch } = useAppServices()
  const semanticSearchEnabled = useSemanticSearchEnabled()
  const embed = useEmbedStatus()
  const { arrivalSeq, arrivalFocusEditor, canBack } = useRouterState()
  const { navigate, back } = useRouterActions()
  const enabled = graph !== null

  // The All-tab double-tap (`focusEditor` arrivals) lands in the search bar,
  // the tab's capture surface — the daily double-tap's All-flavored twin.
  const searchInputRef = useRef<Focusable>(null)
  useArrivalFocus({ arrivalSeq, arrivalFocusEditor, target: searchInputRef })
  const chat = useChatButton()

  // Defer the query the index sees (desktop's search debounce): fast typing
  // coalesces while the input stays live, and a seeded query (a `search`
  // history entry) catches up within a frame instead of a fixed delay.
  const dateFormat = useDateFormat()
  const deferredQuery = useDeferredValue(query)
  const pending = pendingTagToken(query)
  const parsed = useMemo(
    () => buildAllNotesSearch(deferredQuery, filters, tag),
    [deferredQuery, filters, tag],
  )

  const { data: facets } = useQuery({
    queryKey: queryKeys.index.allNotesTags(graph?.root),
    queryFn: () => noteList.listNoteTags(),
    enabled,
  })
  const hybrid =
    semanticSearchEnabled && embed.status === 'ready' && !parsed.filtered && parsed.text !== ''
  const { data: indexedHits, isPlaceholderData } = useQuery({
    queryKey: queryKeys.index.mobileAllNotesWithSearch(
      graph?.root,
      hybrid ? 'hybrid' : 'lexical',
      parsed,
    ),
    queryFn: () => paletteSearch.searchAllNotes(parsed, { hybrid }),
    enabled,
    // Typing re-keys the query as the deferred value settles; holding the
    // previous rows avoids a blank flash between keystrokes.
    placeholderData: keepPreviousData,
  })

  const pristine = parsed.text === '' && !parsed.filtered
  // The pristine feed lists every note; a held previous result may not.
  const hits = useNoteRows(indexedHits, { complete: pristine && !isPlaceholderData })
  const rows = useMemo(
    () => (hits ?? []).map((hit) => rowForHit(hit, dateFormat)),
    [hits, dateFormat],
  )

  const clearRouteTag = (): void => navigate({ kind: 'allNotes', tag: null })
  const openNote = useCallback((path: string) => navigate(routeForPath(path)), [navigate])

  const addPendingTag = (facet: TagFacet): void => {
    const key = foldTag(facet.tag)
    if (!filters.tags.includes(key)) {
      onFiltersChange({ ...filters, tags: [...filters.tags, key] })
    }
    onQueryChange(pending?.rest ?? '')
  }

  return (
    <div className="flex h-full w-full flex-col pt-safe">
      <ChromeTopBar
        back={tag === null ? undefined : canBack ? back : clearRouteTag}
        plus={{
          kind: 'action',
          label: 'New note',
          onTap: () => navigate({ kind: 'note', path: noteCreation.untitledNotePath() }),
        }}
        search={{
          value: query,
          placeholder: 'Search or ask…',
          label: 'Search notes',
          onChange: onQueryChange,
          ref: searchInputRef,
        }}
        trailing={[chat.button]}
        onAction={(id) => {
          if (id === 'chat') {
            chat.open()
          }
        }}
      >
        <MobileTopBarScrollableRow>
          {pending !== null ? (
            <TagSuggestions
              facets={matchingTagFacets(facets ?? [], pending.partial)}
              onPick={addPendingTag}
            />
          ) : (
            <FilterBar
              filters={filters}
              onFiltersChange={onFiltersChange}
              facets={facets ?? []}
              routeTag={tag}
              onClearRouteTag={clearRouteTag}
            />
          )}
        </MobileTopBarScrollableRow>
      </ChromeTopBar>
      {/* A half-typed `#…` token is a tag being picked, not a question. */}
      {pending === null ? <MobileAskRow query={query} /> : null}
      {/* Undefined hits mean "still fetching" only while the query can run —
          with no bridge/graph it never will, and the empty state is honest. */}
      {enabled && hits === undefined ? (
        <div
          role="status"
          className="reflect-loading flex flex-1 items-center justify-center px-safe"
          aria-label="Loading notes"
        >
          <Spinner className="size-5 text-text-muted" />
        </div>
      ) : (hits ?? []).length === 0 ? (
        pristine ? (
          <Empty icon={<FileText className="size-6" />} message="No notes yet" />
        ) : (
          <Empty icon={<SearchX className="size-6" />} message="No matches" />
        )
      ) : (
        <NoteRowList rows={rows} onOpen={openNote} />
      )}
    </div>
  )
}

/** The `#…` tag-matching mode's suggestion row (replaces the badge row). */
function TagSuggestions({
  facets,
  onPick,
}: {
  facets: TagFacet[]
  onPick: (facet: TagFacet) => void
}): ReactElement {
  if (facets.length === 0) {
    return <p className="pb-1 text-xs text-text-muted">No matching tags</p>
  }
  return (
    <div className="flex gap-1.5 w-max pb-2" role="listbox" aria-label="Matching tags">
      {facets.map((facet) => (
        <button
          key={facet.tag}
          type="button"
          role="option"
          aria-selected={false}
          onClick={() => onPick(facet)}
          className="flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-border px-3 text-xs font-medium text-text-muted"
        >
          #{facet.tag}
          <span className="opacity-60">{facet.count}</span>
        </button>
      ))}
    </div>
  )
}

function Empty({ icon, message }: { icon: ReactElement; message: string }): ReactElement {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-safe text-text-muted">
      {icon}
      <p className="text-sm">{message}</p>
    </div>
  )
}
