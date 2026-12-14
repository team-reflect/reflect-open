import {
  displayNoteTitle,
  updatedPresetFilter,
  type ClockService,
  type FilteredSearchHit,
  type IndexQueryService,
  type ParsedSearchQuery,
  type RetrievalService,
  type SearchService,
  type UpdatedFilter,
  type UpdatedPreset,
} from '@reflect/core'
import { ALL_NOTES_SEARCH_LIMIT, searchPlanFor } from './all-notes-filters.ts'
import { paletteHitFor } from './palette-entries.ts'

export interface AllNotesSearchOptions {
  hybrid: boolean
  pinnedFirst: boolean
}

/**
 * The All Notes list: the recall feed and the search of a composed query.
 */
export interface AllNotesSearchService {
  /**
   * The All Notes rows for a composed query, run per `searchPlanFor`. With
   * `hybrid`, plain text blends semantic hits; a filtered query and the
   * no-text list stay on the filtered search. A blended row has no tags.
   */
  search(parsed: ParsedSearchQuery, options: AllNotesSearchOptions): Promise<FilteredSearchHit[]>
  /**
   * Resolve a relative updated-at preset against the clock.
   */
  updatedPresetFilter(preset: UpdatedPreset): UpdatedFilter
}

export interface AllNotesSearchServiceDeps {
  readonly search: SearchService
  readonly retrieval: RetrievalService
  readonly indexQuery: IndexQueryService
  readonly clock: ClockService
}

class AllNotesSearchServiceImpl implements AllNotesSearchService {
  readonly #deps: AllNotesSearchServiceDeps

  constructor(deps: AllNotesSearchServiceDeps) {
    this.#deps = deps
  }

  async search(
    parsed: ParsedSearchQuery,
    options: AllNotesSearchOptions,
  ): Promise<FilteredSearchHit[]> {
    const { search, retrieval, indexQuery } = this.#deps
    if (!options.hybrid || parsed.filtered || parsed.text === '') {
      return await search.searchWithFilters(parsed, searchPlanFor(parsed, options.pinnedFirst))
    }
    const hits = await retrieval.retrieve(parsed.text, {
      mode: 'hybrid',
      limit: ALL_NOTES_SEARCH_LIMIT,
    })
    const [facts, pinned] = await Promise.all([
      indexQuery.getIndexedFileFactsByPath(hits.map((hit) => hit.path)),
      indexQuery.getPinnedNotes(),
    ])
    const pinnedPaths = new Set(pinned.map((note) => note.path))
    // A note that left the index between the two reads leaves the rows.
    return hits.flatMap((hit): FilteredSearchHit[] => {
      const fileFacts = facts.get(hit.path)
      if (fileFacts === undefined) {
        return []
      }
      return [
        {
          ...paletteHitFor(hit),
          highlightedTitle: displayNoteTitle(hit.title),
          preview: '',
          mtime: fileFacts.mtime,
          isPinned: pinnedPaths.has(hit.path),
          isPrivate: hit.isPrivate,
          tags: [],
        },
      ]
    })
  }

  updatedPresetFilter(preset: UpdatedPreset): UpdatedFilter {
    return updatedPresetFilter(preset, new Date(this.#deps.clock.now()))
  }
}

export function createAllNotesSearchService(
  deps: AllNotesSearchServiceDeps,
): AllNotesSearchService {
  return new AllNotesSearchServiceImpl(deps)
}
