import { foldKey } from '../markdown/index.ts'
import { displayNoteTitle } from '../markdown/note-title.ts'
import type { DatabaseService } from './database-service.ts'
import type { ParsedSearchQuery } from './filter-query.ts'
import { HIGHLIGHT_START } from './search.ts'
import { highlightTitle } from './title-highlight.ts'
import type { WikiResolverService } from './wiki-resolver-service.ts'

/**
 * The one palette search (Plan 08), run in Rust (`crates/index/src/read/search.rs`).
 * Filter tokens become predicates on `notes`; free text constrains and ranks
 * through FTS plus folded title recall. Title recall matches each term at a
 * title word start, except terms in unsegmented scripts such as Japanese: FTS5's
 * `unicode61` tokenizer treats such a title as one token, so they match anywhere.
 * Plain text search is the empty-filter case, so there is one search path.
 * Without text, results order by recency (a recall feed).
 */

export interface FilteredSearchHit {
  path: string
  title: string
  /**
   * The title's display form (a `//` subject reduced to its first segment)
   * with search matches marked; plain when the title did not match.
   */
  highlightedTitle: string
  dailyDate: string | null
  /**
   * Highlighted body snippet when free text was searched, else null.
   */
  snippet: string | null
  /**
   * The indexed row preview, shown as the no-text feed's snippet.
   */
  preview: string
  /**
   * File modification time in epoch ms.
   */
  mtime: number
  isPinned: boolean
  isPrivate: boolean
  /**
   * The display casing of each tag, ordered by tag key. Empty unless
   * `includeTags` asks for tags. A hybrid hit has none.
   */
  tags: string[]
}

export interface FilteredSearchOptions {
  /**
   * Result cap (default 12, the palette's row budget). `null` removes the cap,
   * for the no-text recall feed behind a virtualized list.
   */
  limit?: number | null
  /**
   * Order the no-text recall feed pinned-first (explicit pin order, then
   * unordered pins), then by recency. Free-text results keep relevance ranking.
   */
  pinnedFirst?: boolean
  /**
   * Restrict results to regular notes (`kind = 'note'`). An explicit `is:daily`
   * filter wins over this.
   */
  notesOnly?: boolean
  /**
   * Leave private notes out.
   */
  excludePrivate?: boolean
  /**
   * Fill each hit's `tags`.
   */
  includeTags?: boolean
}

export interface SearchServiceDeps {
  readonly database: DatabaseService
  readonly wikiResolver: WikiResolverService
}

/**
 * The palette's full-text search with filters.
 */
export interface SearchService {
  searchWithFilters(
    parsed: ParsedSearchQuery,
    options?: FilteredSearchOptions,
  ): Promise<FilteredSearchHit[]>
}

class SearchServiceImpl implements SearchService {
  readonly #deps: SearchServiceDeps

  constructor(deps: SearchServiceDeps) {
    this.#deps = deps
  }

  async searchWithFilters(
    parsed: ParsedSearchQuery,
    options: FilteredSearchOptions = {},
  ): Promise<FilteredSearchHit[]> {
    const { wikiResolver } = this.#deps
    const { filters } = parsed
    const limit = options.limit === undefined ? 12 : options.limit

    // An unresolvable link target matches nothing, because the filter is
    // explicit. Picker-set exact paths skip resolution: a title could resolve
    // to a duplicate.
    let linksToPath: string | null = filters.linksToPath ?? null
    if (linksToPath === null && filters.linksTo !== null) {
      const resolution = await wikiResolver.resolveWikiTarget(filters.linksTo)
      if (resolution.kind !== 'resolved') {
        return []
      }
      linksToPath = resolution.ref
    }
    let linkedFromPath: string | null = filters.linkedFromPath ?? null
    if (linkedFromPath === null && filters.linkedFrom !== null) {
      const resolution = await wikiResolver.resolveWikiTarget(filters.linkedFrom)
      if (resolution.kind !== 'resolved') {
        return []
      }
      linkedFromPath = resolution.ref
    }

    const rows = await this.#deps.database.read('index_search', {
      request: {
        text: parsed.text,
        titleKey: foldKey(parsed.text),
        tagKeys: filters.tags,
        dailyOnly: filters.dailyOnly,
        notesOnly: options.notesOnly === true,
        pinnedOnly: filters.pinnedOnly,
        linksToPath,
        linkedFromPath,
        updatedAfterMs: filters.updatedAfterMs,
        updatedBeforeMs: filters.updatedBeforeMs,
        pinnedFirst: options.pinnedFirst === true,
        excludePrivate: options.excludePrivate === true,
        includeTags: options.includeTags === true,
        limit,
      },
    })
    // Without free text the result is a recall feed: nothing to highlight.
    const hasText = parsed.text.trim() !== ''
    return rows.map(({ ftsHighlightedTitle, snippet, ...row }) => ({
      ...row,
      // SQLite returns an unmarked body fragment when only the title matched.
      // That is not a search snippet and would be misleading in the result row.
      snippet: snippet?.includes(HIGHLIGHT_START) === true ? snippet : null,
      // The FTS markers describe the complete title; the same display
      // derivation keeps them aligned with the shortened title they highlight.
      highlightedTitle: hasText
        ? highlightTitle(
            displayNoteTitle(row.title),
            parsed.text,
            ftsHighlightedTitle === null ? null : displayNoteTitle(ftsHighlightedTitle),
          )
        : displayNoteTitle(row.title),
    }))
  }
}

export function createSearchService(deps: SearchServiceDeps): SearchService {
  return new SearchServiceImpl(deps)
}
