import type { GraphStats } from '@reflect/types'
import type { MaybePromise } from '@reflect/utils'
import type { DatabaseService } from './database-service.ts'

/**
 * Graph-level aggregates: the note count, the span of the daily journal, and
 * the tags, so a model can write tag filters and date ranges without guessing.
 *
 * Every figure is computed over `is_private = 0` rows only. The privacy
 * contract is documented on `cloudSafeGraphContext` in
 * `../privacy/privacy-service`.
 */

export interface GraphStatsOptions {
  /**
   * The tag cap, for the prompt token budget. The most-used tags win.
   */
  tagLimit: number
}

export interface GraphStatsServiceDeps {
  readonly database: DatabaseService
}

/**
 * Graph-level aggregates over the non-private notes.
 */
export interface GraphStatsService {
  loadGraphStats(options: GraphStatsOptions): MaybePromise<GraphStats>
}

class GraphStatsServiceImpl implements GraphStatsService {
  readonly #deps: GraphStatsServiceDeps

  constructor(deps: GraphStatsServiceDeps) {
    this.#deps = deps
  }

  async loadGraphStats({ tagLimit }: GraphStatsOptions): Promise<GraphStats> {
    return await this.#deps.database.read('index_graph_stats', { tagLimit })
  }
}

export function createGraphStatsService(deps: GraphStatsServiceDeps): GraphStatsService {
  return new GraphStatsServiceImpl(deps)
}
