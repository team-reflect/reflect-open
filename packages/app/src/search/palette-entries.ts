import type { AppCommand } from '../commands/app-commands.ts'
import {
  aliasHint,
  dailyPath,
  dateFromDailyPath,
  parseSearchQuery,
  type FilteredSearchHit,
  type RetrievalHit,
  type WikiSuggestion,
} from '@reflect/core'

/**
 * A subset of {@link FilteredSearchHit}, so the semantic-search adapter need
 * not fabricate list-only fields (preview, mtime) it has no values for.
 */
export type PaletteHit = Pick<FilteredSearchHit, 'path' | 'title' | 'dailyDate' | 'snippet'>

/**
 * A retrieval hit in the shape of a search hit. Semantic chunk text rides in
 * the snippet slot, and the path gives the daily date that retrieval hits do
 * not carry.
 */
export function paletteHitFor(hit: RetrievalHit): PaletteHit {
  return {
    path: hit.path,
    title: hit.title,
    dailyDate: dateFromDailyPath(hit.path),
    snippet: hit.snippet === '' ? null : hit.snippet,
  }
}

/**
 * Assembly of the palette's sections (Plan 08): merges title suggestions,
 * search hits, and matching commands into the sectioned result model.
 */

export interface NoteEntry {
  path: string
  title: string
  /**
   * Set for daily notes (render the day label).
   */
  date: string | null
  /**
   * Body snippet with highlight markers (search hits only).
   */
  snippet: string | null
  /**
   * The label of a generated date suggestion ("Next Friday").
   */
  phrase: string | null
  /**
   * The alias a title suggestion matched through, when not the title itself.
   */
  alias: string | null
}

/**
 * What the palette reads off a command to match it against the query.
 */
export type PaletteCommand = Pick<AppCommand, 'title' | 'keywords'>

export interface PaletteSections<TCommand extends PaletteCommand = PaletteCommand> {
  /**
   * `>` prefix: the query (sans prefix) filters commands only.
   */
  commandsOnly: boolean
  notes: NoteEntry[]
  commands: TCommand[]
}

const NOTE_CAP = 12

function matchesCommand(command: PaletteCommand, query: string): boolean {
  const haystack = [command.title, ...(command.keywords ?? [])].join(' ').toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term))
}

export function buildPaletteSections<TCommand extends PaletteCommand>(options: {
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
  commands: TCommand[]
}): PaletteSections<TCommand> {
  const { commands, filtered } = options
  const query = options.query.trim()
  // The **live** query decides the palette's mode; the deferred data only
  // fills it. Deciding mode from the deferred value would hold the palette in
  // constrained mode (no command rows, the previous filter's notes) after the
  // user deletes the filter tokens, until deferral catches up.
  const liveFiltered = query !== '' && parseSearchQuery(query).filtered
  // The index queries are keyed on a *deferred* value that can lag the live
  // input. Data answering a different query *kind* (cleared input, or filter
  // tokens just added or removed) stays hidden: an empty list beats a wrong one.
  const dataStale = options.dataQuery.trim() !== query
  const modeStale = filtered !== liveFiltered
  const suggestions = query === '' && dataStale ? [] : options.suggestions
  const hits = (query === '' && dataStale) || (dataStale && modeStale) ? [] : options.hits

  if (query.startsWith('>')) {
    const commandQuery = query.slice(1).trim()
    return {
      commandsOnly: true,
      notes: [],
      commands: commands.filter((command) => matchesCommand(command, commandQuery)),
    }
  }

  if (liveFiltered) {
    // Filter tokens are a search mode: the constraint result IS the list, with
    // no title-suggestion merge and no command rows.
    return {
      commandsOnly: false,
      notes: hits.slice(0, NOTE_CAP).map((hit) => ({
        path: hit.path,
        title: hit.title,
        date: hit.dailyDate,
        snippet: hit.snippet,
        phrase: null,
        alias: null,
      })),
      commands: [],
    }
  }

  // Title matches lead (they're what jump-to-note wants), search hits fill
  // the rest; one row per note, the stronger (title) form wins.
  const notes: NoteEntry[] = []
  const seen = new Set<string>()
  // Real note matches lead; generated date suggestions trail them. In the
  // global palette your existing notes should outrank "Next Monday" — the
  // opposite of the `[[` menu, where dates lead.
  const orderedSuggestions = [
    ...suggestions.filter((suggestion) => suggestion.generated === undefined),
    ...suggestions.filter((suggestion) => suggestion.generated !== undefined),
  ]
  for (const suggestion of orderedSuggestions) {
    // A pathless suggestion is a daily whose file does not exist yet. Its
    // synthesized daily path routes to the stream, which creates the file on
    // the first keystroke.
    const path = suggestion.path ?? (suggestion.date !== null ? dailyPath(suggestion.date) : null)
    if (path !== null && !seen.has(path)) {
      seen.add(path)
      notes.push({
        path,
        title: suggestion.title,
        date: suggestion.date,
        snippet: null,
        phrase: suggestion.generated?.phrase ?? null,
        alias: aliasHint(suggestion),
      })
    }
  }
  // The empty palette is the recall feed: body hits never join it.
  const bodyHits = query === '' ? [] : hits
  for (const hit of bodyHits) {
    if (!seen.has(hit.path)) {
      seen.add(hit.path)
      notes.push({
        path: hit.path,
        title: hit.title,
        date: hit.dailyDate,
        snippet: hit.snippet,
        phrase: null,
        alias: null,
      })
    }
  }

  return {
    commandsOnly: false,
    notes: notes.slice(0, NOTE_CAP),
    // The empty palette is the recall feed: commands appear once the query
    // matches them.
    commands: query === '' ? [] : commands.filter((command) => matchesCommand(command, query)),
  }
}
