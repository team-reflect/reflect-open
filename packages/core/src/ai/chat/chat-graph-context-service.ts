import type { GraphStatsService } from '../../indexing/graph-stats-service.ts'
import type { CloudGraphContext, PrivacyService } from '../../privacy/privacy-service.ts'
import type { CloudSafe } from '../../privacy/cloud-safe.ts'

/**
 * The graph-level grounding block for one chat turn's system prompt: the
 * graph name, the visible note count, the daily journal's span, and the
 * tags, so the model knows tag filters and date ranges instead of guessing.
 * Loaded fresh per turn from local SQLite, over non-private rows only.
 */

/**
 * Most tags the prompt lists, to bound tokens. The most-used tags win.
 */
export const MAX_CONTEXT_TAGS = 40

export interface ChatGraphContextServiceDeps {
  readonly graphStats: GraphStatsService
  readonly privacy: PrivacyService
}

export interface ChatGraphContextService {
  load(graphName: string): Promise<CloudSafe<CloudGraphContext>>
}

class ChatGraphContextServiceImpl implements ChatGraphContextService {
  readonly #deps: ChatGraphContextServiceDeps

  constructor(deps: ChatGraphContextServiceDeps) {
    this.#deps = deps
  }

  async load(graphName: string): Promise<CloudSafe<CloudGraphContext>> {
    const { graphStats, privacy } = this.#deps
    const stats = await graphStats.loadGraphStats({ tagLimit: MAX_CONTEXT_TAGS })
    return privacy.cloudSafeGraphContext({ graphName, ...stats })
  }
}

export function createChatGraphContextService(
  deps: ChatGraphContextServiceDeps,
): ChatGraphContextService {
  return new ChatGraphContextServiceImpl(deps)
}
