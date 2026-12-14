import {
  dateFromDailyPath,
  parseSearchQuery,
  wikiLinkTargetForTitle,
  type DateSuggestionContext,
  type IndexQueryService,
  type RetrievalHit,
  type RetrievalService,
  type SearchService,
  type SuggestionService,
  type WikiSuggestion,
} from '@reflect/core'
import type { AppCommand } from '../commands/app-commands.ts'
import type { CommandService } from '../commands/command-service.ts'
import { buildPaletteSections, type PaletteHit, type PaletteSections } from './palette-entries.ts'

export interface PaletteSectionsInput {
  query: string
  /**
   * The query the data arrays actually answer (the deferred value).
   */
  dataQuery: string
  suggestions: WikiSuggestion[]
  /**
   * The one search path's results (Plan 08b).
   */
  hits: PaletteHit[]
  /**
   * True when the data query carried filter tokens (describes `hits`).
   */
  filtered: boolean
}

/**
 * The command palette's data layer (Plan 08): the title suggestions, the one
 * search path, and the merge into the sectioned result model. Query deferral,
 * caching, and the settled/failed accounting stay with the caller.
 */
export interface PaletteSearchService {
  /**
   * Title suggestions for `text` (at most 8), generated date phrases merged in.
   * An empty `text` lists the recently opened notes first, without
   * `currentNote` (the note on screen).
   */
  suggestTitles(
    text: string,
    dateContext: DateSuggestionContext,
    currentNote: string | null,
  ): Promise<WikiSuggestion[]>
  /**
   * The search hits for `text`. Filter tokens (#tag, is:daily, is:pinned,
   * links:, linked-from:, updated:) switch the search into constrained mode
   * (Plan 08b); plain text is the same query with empty filters. With
   * `hybrid`, plain text blends semantic hits via RRF; filtered queries stay
   * constraint-based, because filters are exact.
   */
  search(text: string, options: { hybrid: boolean }): Promise<PaletteHit[]>
  /**
   * Merge the data with every handled command into the palette's sections.
   */
  sections(input: PaletteSectionsInput): PaletteSections<AppCommand>
}

export interface PaletteSearchServiceDeps {
  readonly suggestions: SuggestionService
  readonly search: SearchService
  readonly retrieval: RetrievalService
  readonly indexQuery: IndexQueryService
  readonly commands: CommandService
}

class PaletteSearchServiceImpl implements PaletteSearchService {
  readonly #deps: PaletteSearchServiceDeps

  constructor(deps: PaletteSearchServiceDeps) {
    this.#deps = deps
  }

  async suggestTitles(
    text: string,
    dateContext: DateSuggestionContext,
    currentNote: string | null,
  ): Promise<WikiSuggestion[]> {
    const { suggestions, indexQuery } = this.#deps
    if (text !== '') {
      return await suggestions.suggestWikiTargets(text, 8, dateContext)
    }
    const [visited, linked] = await Promise.all([
      indexQuery.listVisitedNotes(9),
      suggestions.suggestWikiTargets(text, 9, dateContext),
    ])
    const recent = visited.map(({ path, title }): WikiSuggestion => ({
      target: wikiLinkTargetForTitle(title),
      path,
      title,
      alias: null,
      date: null,
    }))
    const seen = new Set(currentNote === null ? [] : [currentNote])
    const merged: WikiSuggestion[] = []
    for (const suggestion of [...recent, ...linked]) {
      const { path } = suggestion
      if (path !== null) {
        if (seen.has(path)) {
          continue
        }
        seen.add(path)
      }
      merged.push(suggestion)
    }
    return merged.slice(0, 8)
  }

  async search(text: string, options: { hybrid: boolean }): Promise<PaletteHit[]> {
    const { search, retrieval } = this.#deps
    const parsed = parseSearchQuery(text)
    if (!options.hybrid || parsed.filtered) {
      return await search.searchWithFilters(parsed)
    }
    const hits = await retrieval.retrieve(text, { mode: 'hybrid' })
    return hits.map(paletteHitFor)
  }

  sections(input: PaletteSectionsInput): PaletteSections<AppCommand> {
    const { commands } = this.#deps
    // A command without a handler in this window does nothing, so the
    // palette leaves it out.
    const handled = commands.list().filter((command) => commands.isHandled(command.id))
    return buildPaletteSections({ ...input, commands: handled })
  }
}

/**
 * A retrieval hit in the shape of a search hit. Semantic chunk text rides in
 * the snippet slot, and the path gives the daily date that retrieval hits do
 * not carry.
 */
function paletteHitFor(hit: RetrievalHit): PaletteHit {
  return {
    path: hit.path,
    title: hit.title,
    dailyDate: dateFromDailyPath(hit.path),
    snippet: hit.snippet === '' ? null : hit.snippet,
  }
}

export function createPaletteSearchService(deps: PaletteSearchServiceDeps): PaletteSearchService {
  return new PaletteSearchServiceImpl(deps)
}
