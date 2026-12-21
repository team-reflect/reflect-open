import type { ChunkHit } from '@reflect/types'
import type { LoggerService } from '../ports/logger-service.ts'
import type { DatabaseService } from '../indexing/database-service.ts'
import { literalSearchQuery } from '../indexing/filter-query.ts'
import type { SearchService } from '../indexing/search-service.ts'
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
}

export interface RetrievalServiceDeps {
  readonly database: DatabaseService
  readonly search: SearchService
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
