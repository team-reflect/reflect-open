import type { NoteRow, PinnedNoteRow, TagFacet, TemplateEntry, VisitedNote } from '@reflect/types'
import type { MaybePromise } from '@reflect/utils'
import { isIsoDate } from '@reflect/utils'
import { dailyPath } from '../graph/paths.ts'
import { foldKey } from '../markdown/index.ts'
import type { DatabaseService } from './database-service.ts'

/**
 * What a pass knows about an indexed note without reading its file.
 */
export interface IndexedFileFacts {
  /**
   * Content hash the row was built from: the authority for "changed".
   */
  readonly fileHash: string
  /**
   * Lets a pass skip reading untouched files.
   */
  readonly mtime: number
}

export interface IndexQueryServiceDeps {
  readonly database: DatabaseService
}

/**
 * Row lookups and listings over the index: notes, aliases, tags and visits.
 */
export interface IndexQueryService {
  getNote(path: string): Promise<NoteRow | undefined>
  /**
   * Every pinned note, in shelf order: explicit `pinned: <n>` ascending first,
   * then bare `pinned: true` by case-folded title (path as the tiebreak). The
   * order stays stable as notes are edited.
   */
  getPinnedNotes(): Promise<PinnedNoteRow[]>
  /**
   * Every template in the graph (`templates/*.md`), A to Z by folded title
   * (Reflect Classic's menu order). Templates carry `kind = 'template'`, which
   * every note surface excludes; this is the one query that selects them.
   */
  listTemplates(): MaybePromise<TemplateEntry[]>
  /**
   * Stored facts for a path set, so a large `index:changed` batch can skip
   * already-indexed files without a full-table load. One query takes any
   * number of paths.
   */
  getIndexedFileFactsByPath(paths: string[]): Promise<Map<string, IndexedFileFacts>>
  /**
   * Every tag carried by at least one non-daily note, with how many such notes
   * carry it, alphabetical. Grouped on the stored `tag_key`, matching the tag
   * filter (and the `#tag` search token): `#Book` and `#book` are one facet,
   * displayed with one deterministic casing.
   */
  listNoteTags(): Promise<TagFacet[]>
  /**
   * The notes this device opened, most recent first, at most `limit`. Daily
   * notes and templates are left out.
   */
  listVisitedNotes(limit: number): Promise<VisitedNote[]>
  /**
   * The number of non-daily notes.
   */
  countNotes(): Promise<number>
  /**
   * Frontmatter `id`s of the given indexed paths. A path with no row is
   * absent; a row without an id maps to `null`. One query takes any number of
   * paths, because a mass external move can orphan many at once.
   */
  getNoteIdsByPath(paths: string[]): Promise<Map<string, string | null>>
  /**
   * Titles of the given indexed paths. A path with no row is absent. One query
   * takes any number of paths.
   */
  getNoteTitlesByPath(paths: readonly string[]): Promise<Map<string, string>>
  /**
   * A uniformly random note path, or null on an empty graph.
   */
  randomNotePath(): Promise<string | null>
  /**
   * Resolve a free-form note target (a deep link's `reflect://note/<target>`
   * argument) to a graph-relative path, or null when nothing matches.
   *
   * The order mirrors the CLI's `<note>` argument, with the frontmatter `id`
   * first because it survives renames:
   *
   * 1. frontmatter `id`, exact match on `notes.id`;
   * 2. a calendar-valid ISO date: the daily path, whether or not the file
   *    exists yet (dailies are created lazily);
   * 3. an explicit graph-relative path;
   * 4. a title match, case-folded like wiki-link resolution;
   * 5. an alias match (`aliases:` frontmatter or a derived Reflect Classic
   *    subject alias, a `//` segment of the title), same folding.
   *
   * Ambiguity (two paths with one id after a sync fork, duplicate titles)
   * resolves to the first path alphabetically, the CLI's rule. Private notes
   * resolve like any other, because a deep link is local navigation, not an
   * export surface like the CLI.
   */
  resolveNoteTarget(target: string): Promise<string | null>
}

class IndexQueryServiceImpl implements IndexQueryService {
  readonly #deps: IndexQueryServiceDeps

  constructor(deps: IndexQueryServiceDeps) {
    this.#deps = deps
  }

  async getNote(path: string): Promise<NoteRow | undefined> {
    return (await this.#deps.database.read('index_note', { path })) ?? undefined
  }

  async getPinnedNotes(): Promise<PinnedNoteRow[]> {
    return await this.#deps.database.read('index_pinned_notes', {})
  }

  async listTemplates(): Promise<TemplateEntry[]> {
    return await this.#deps.database.read('index_templates', {})
  }

  async getIndexedFileFactsByPath(paths: string[]): Promise<Map<string, IndexedFileFacts>> {
    const rows = await this.#deps.database.read('index_file_facts', { paths })
    return new Map(rows.map(({ path, fileHash, mtime }) => [path, { fileHash, mtime }]))
  }

  async listNoteTags(): Promise<TagFacet[]> {
    return await this.#deps.database.read('index_note_tags', {})
  }

  async listVisitedNotes(limit: number): Promise<VisitedNote[]> {
    return await this.#deps.database.read('index_visited_notes', { limit })
  }

  async countNotes(): Promise<number> {
    return await this.#deps.database.read('index_note_count', {})
  }

  async getNoteIdsByPath(paths: string[]): Promise<Map<string, string | null>> {
    const rows = await this.#deps.database.read('index_note_ids', { paths })
    return new Map(rows.map(({ path, id }) => [path, id]))
  }

  async getNoteTitlesByPath(paths: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.#deps.database.read('index_note_titles', { paths: [...paths] })
    return new Map(rows.map(({ path, title }) => [path, title]))
  }

  async randomNotePath(): Promise<string | null> {
    return await this.#deps.database.read('index_random_note', {})
  }

  async resolveNoteTarget(target: string): Promise<string | null> {
    return await this.#deps.database.read('index_resolve_target', {
      target,
      dailyPath: isIsoDate(target) ? dailyPath(target) : null,
      key: foldKey(target),
    })
  }
}

export function createIndexQueryService(deps: IndexQueryServiceDeps): IndexQueryService {
  return new IndexQueryServiceImpl(deps)
}
