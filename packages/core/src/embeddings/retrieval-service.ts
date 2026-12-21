import type { ChunkHit } from '@reflect/types'
import { wikiTargetPath } from '../graph/note-reference.ts'
import type { LoggerService } from '../ports/logger-service.ts'
import type { DatabaseService } from '../indexing/database-service.ts'
import { literalSearchQuery } from '../indexing/filter-query.ts'
import { HIGHLIGHT_START } from '../indexing/search.ts'
import type { SearchService } from '../indexing/search-service.ts'
import type { WikiResolverService } from '../indexing/wiki-resolver-service.ts'
import type { EmbeddingRuntimeService } from './embedding-runtime-service.ts'

/**
 * The shared retrieval contract (Plan 09). Lexical is title-boosted FTS.
 * Semantic embeds the query, runs KNN over chunks, drops neighbors past the
 * noise cutoff, and keeps the best chunk per note. Hybrid is reciprocal rank
 * fusion of the two, with no tuned weights. Private notes stay locally
 * recallable: `excludePrivateContent` strips their content for callers that
 * ship hits to external services (Plan 10). The AI boundary enforces it again.
 */

export interface RetrievalHit {
  path: string
  title: string
  score: number
  /**
   * Chunk text (semantic) or highlight-markered FTS snippet (lexical).
   */
  snippet: string
  heading: string | null
  isPrivate: boolean
}

export interface RetrieveOptions {
  limit?: number
  mode?: 'semantic' | 'lexical' | 'hybrid'
  /**
   * AI callers set true: private hits keep title/flag but lose content.
   */
  excludePrivateContent?: boolean
}

/**
 * What {@link RetrievalService.findAll} matches within.
 */
export interface FindAllOptions {
  /** Most notes returned; one more is fetched to tell whether more matched. */
  limit: number
  /** Only daily notes dated on or after this ISO day. */
  from?: string | null
  /** Only daily notes dated on or before this ISO day. */
  to?: string | null
  /** Only notes linking to the note with this title, alias, or date (`[[…]]` allowed). */
  linksTo?: string | null
}

/**
 * The notes {@link RetrievalService.findAll} matched, or why it could not search.
 */
export type FindAllResult =
  | {
      ok: true
      /**
       * Most recent first: a daily note by its date, any other note by its
       * last edit. Each snippet is the stretch with the most matching words.
       */
      hits: RetrievalHit[]
      /** Older matches exist past `limit`. */
      truncated: boolean
    }
  /**
   * `linksTo` names no public note, a group has no searchable word, or `from`
   * is after `to`. Matching nothing
   * would read as "no such note"; a private target is refused like a missing
   * one, so the reply never reveals it exists.
   */
  | { ok: false; reason: 'unresolvedLink' | 'unsearchableWords' | 'reversedRange' }

const KNN_CANDIDATES = 24

/**
 * Neighbors farther than this cosine distance are noise, not matches: KNN
 * always fills the candidate list with the nearest chunks however unrelated
 * they are (worst in small graphs), so without a cutoff a gibberish query
 * still "finds" notes. Calibrated for EmbeddingGemma on an English and
 * Chinese notes corpus. The `embedding_vectors` table's metric is cosine, so
 * vec0 distances threshold directly.
 */
const MAX_COSINE_DISTANCE = 0.6

/**
 * Collapse KNN chunk rows (ordered nearest-first) into one hit per note: the
 * best chunk wins. Rows past {@link MAX_COSINE_DISTANCE} are dropped rather
 * than padded in. `excludePath` removes the seed note itself when the query
 * came from a stored note vector. The score is cosine similarity.
 */
export function bestChunkPerNote(
  rows: readonly ChunkHit[],
  limit: number,
  excludePath?: string,
): RetrievalHit[] {
  const byNote = new Map<string, RetrievalHit>()
  for (const row of rows) {
    if (row.distance > MAX_COSINE_DISTANCE) {
      continue
    }
    if (row.path === excludePath || byNote.has(row.path)) {
      continue
    }
    byNote.set(row.path, {
      path: row.path,
      title: row.title,
      score: 1 - row.distance,
      snippet: row.text.trim(),
      heading: row.heading,
      isPrivate: row.isPrivate,
    })
  }
  return [...byNote.values()].slice(0, limit)
}

/**
 * Reciprocal rank fusion: order-based, scale-free, deterministic.
 */
export function fuseRanked(lists: RetrievalHit[][], limit: number): RetrievalHit[] {
  const K = 60 // the standard RRF damping constant
  const fused = new Map<string, { hit: RetrievalHit; score: number }>()
  for (const list of lists) {
    for (const [index, hit] of list.entries()) {
      const entry = fused.get(hit.path)
      const score = 1 / (K + index + 1)
      if (entry) {
        entry.score += score
        // Prefer a snippet-bearing form when one side lacks content.
        if (entry.hit.snippet === '' && hit.snippet !== '') {
          entry.hit = { ...hit }
        }
      } else {
        fused.set(hit.path, { hit: { ...hit }, score })
      }
    }
  }
  return [...fused.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ hit, score }) => ({ ...hit, score }))
}

function withPrivacy(hits: RetrievalHit[], excludePrivateContent: boolean): RetrievalHit[] {
  if (!excludePrivateContent) {
    return hits
  }
  return hits.map((hit) => (hit.isPrivate ? { ...hit, snippet: '', heading: null } : hit))
}

/**
 * KNN result lists from several seed vectors, merged nearest-first so
 * {@link bestChunkPerNote} keeps each note's best distance across seeds.
 */
export function mergeNearestFirst(lists: ReadonlyArray<readonly ChunkHit[]>): ChunkHit[] {
  return lists.flat().sort((a, b) => a.distance - b.distance)
}

/**
 * Seed-vector cap for {@link RetrievalService.relatedNotes}. One KNN query runs
 * per seed, so the cap keeps a huge imported note from turning every sidebar
 * refetch into hundreds of queries.
 */
const MAX_RELATED_SEEDS = 16

export interface RetrievalService {
  /**
   * The notes matching `query`. `lexical` is FTS, `semantic` is KNN over the
   * chunk vectors, and `hybrid` (the default) fuses both; a failing semantic
   * leg degrades `hybrid` to lexical. At most `limit` hits (default 12).
   */
  retrieve(query: string, options?: RetrieveOptions): Promise<RetrievalHit[]>
  /**
   * Semantic neighbors of an existing note, seeded by its own stored chunk
   * vectors with no re-embedding. A call reads the note as it was last
   * embedded. It is a costly read, so callers own their refresh cadence.
   * Every chunk seeds its own KNN pass (capped at {@link MAX_RELATED_SEEDS})
   * and the lists merge nearest-first, so a multi-topic note such as a daily
   * note surfaces neighbors for anything written in it. Returns [] when the
   * note has no vectors yet. Candidates past {@link MAX_COSINE_DISTANCE} are
   * dropped, so a sparse graph shows few neighbors instead of wrong ones.
   */
  relatedNotes(path: string, limit?: number): Promise<RetrievalHit[]>
  /**
   * Every note that matches at least one alternative of each group (each word
   * at a word start, like the lexical leg), most recent first rather than a
   * ranked few: `[["Andy", "Bob"], ["beets", "battle"]]` is grep's
   * `(Andy|Bob)` then `(beets|battle)`. Built for outbound (AI) callers,
   * so notes indexed as private are left out entirely, before the limit: they
   * cannot surface through `truncated` either. Callers still re-check each
   * hit live before sending it.
   */
  findAll(groups: readonly (readonly string[])[], options: FindAllOptions): Promise<FindAllResult>
}

export interface RetrievalServiceDeps {
  readonly database: DatabaseService
  readonly search: SearchService
  readonly wikiResolver: WikiResolverService
  readonly embeddingRuntime: EmbeddingRuntimeService
  readonly logger: LoggerService
}

class RetrievalServiceImpl implements RetrievalService {
  readonly #deps: RetrievalServiceDeps

  constructor(deps: RetrievalServiceDeps) {
    this.#deps = deps
  }

  async retrieve(query: string, options?: RetrieveOptions): Promise<RetrievalHit[]> {
    const limit = options?.limit ?? 12
    const mode = options?.mode ?? 'hybrid'
    const excludePrivateContent = options?.excludePrivateContent ?? false

    if (mode === 'lexical') {
      return withPrivacy(await this.#lexicalHits(query, limit), excludePrivateContent)
    }
    if (mode === 'semantic') {
      return withPrivacy(await this.#semanticHits(query, limit), excludePrivateContent)
    }
    // A failing semantic leg (even while the runtime claims ready) degrades
    // hybrid to lexical. A failing lexical leg is a real error and throws.
    const [lexical, semantic] = await Promise.all([
      this.#lexicalHits(query, limit),
      this.#semanticHits(query, limit).catch((cause): RetrievalHit[] => {
        this.#deps.logger.error('semantic leg failed; serving lexical only:', cause)
        return []
      }),
    ])
    return withPrivacy(fuseRanked([lexical, semantic], limit), excludePrivateContent)
  }

  async relatedNotes(path: string, limit = 10): Promise<RetrievalHit[]> {
    const { database } = this.#deps
    const neighborLists = await database.read('embed_related_chunks', {
      path,
      seedLimit: MAX_RELATED_SEEDS,
      candidates: KNN_CANDIDATES,
    })
    return bestChunkPerNote(mergeNearestFirst(neighborLists), limit, path)
  }

  async findAll(
    groups: readonly (readonly string[])[],
    options: FindAllOptions,
  ): Promise<FindAllResult> {
    const { database } = this.#deps
    if (options.from != null && options.to != null && options.from > options.to) {
      return { ok: false, reason: 'reversedRange' }
    }
    const linksToPath = options.linksTo == null ? null : await this.#publicNotePath(options.linksTo)
    if (options.linksTo != null && linksToPath === null) {
      return { ok: false, reason: 'unresolvedLink' }
    }
    const found = await database.read('index_grouped_search', {
      request: {
        groups: groups.map((group) => [...group]),
        from: options.from ?? null,
        to: options.to ?? null,
        linksToPath,
        limit: options.limit + 1,
      },
    })
    if (found === null) {
      return { ok: false, reason: 'unsearchableWords' }
    }
    return {
      ok: true,
      hits: found.slice(0, options.limit).map((row, index) => ({
        path: row.path,
        title: row.title,
        score: 1 / (1 + index), // recency order, not relevance
        // An unmarked snippet is a body fragment of a title-only match, not
        // evidence; search drops it for the same reason.
        snippet: row.snippet.includes(HIGHLIGHT_START) ? row.snippet : '',
        heading: null,
        isPrivate: false,
      })),
      truncated: found.length > options.limit,
    }
  }

  /**
   * The path `title` resolves to, or `null` when it names no public note.
   * `[[Title]]` is accepted as well: models copy targets the way notes spell them.
   */
  async #publicNotePath(title: string): Promise<string | null> {
    const bare = title.trim().replace(/^\[\[(.*)\]\]$/, (_link, inner: string) => {
      const pipe = inner.indexOf('|')
      return wikiTargetPath(pipe === -1 ? inner : inner.slice(0, pipe))
    })
    const target = await this.#deps.wikiResolver.resolveWikiTarget(bare)
    if (target.kind !== 'resolved') {
      return null
    }
    const [note] = await this.#deps.database.read('index_note_privacy', { paths: [target.ref] })
    return note?.isPrivate === false ? target.ref : null
  }

  async #semanticHits(query: string, limit: number): Promise<RetrievalHit[]> {
    const { database, embeddingRuntime } = this.#deps
    const vector = await embeddingRuntime.embedQuery(query)
    const rows = await database.read('embed_semantic_chunks', {
      vector,
      candidates: KNN_CANDIDATES,
    })
    return bestChunkPerNote(rows, limit)
  }

  async #lexicalHits(query: string, limit: number): Promise<RetrievalHit[]> {
    const { database, search } = this.#deps
    // Literal on purpose: retrieve() receives raw text (often from AI callers,
    // Plan 10) where palette filter tokens like "is:daily" inside a sentence
    // must stay search terms, not become constraints.
    const hits = await search.searchWithFilters(literalSearchQuery(query), { limit })
    if (hits.length === 0) {
      return []
    }
    const flags = await database.read('index_note_privacy', {
      paths: hits.map((hit) => hit.path),
    })
    const privateByPath = new Map(flags.map((row) => [row.path, row.isPrivate]))
    return hits.map((hit, index) => ({
      path: hit.path,
      title: hit.title,
      score: 1 / (1 + index), // FTS rank order; raw bm25 scores are not exposed
      snippet: hit.snippet ?? '',
      heading: null,
      isPrivate: privateByPath.get(hit.path) ?? false,
    }))
  }
}

export function createRetrievalService(deps: RetrievalServiceDeps): RetrievalService {
  return new RetrievalServiceImpl(deps)
}
