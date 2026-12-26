import type { GraphImportProgress } from '@reflect/types'
import { z } from 'zod'

export type {
  FileMeta,
  GraphImportProgress,
  GraphImportSummary,
  GraphInfo,
  NoteCreateOutcome,
  NoteMissingAssets,
  RecentGraph,
  WindowBootstrap,
} from '@reflect/types'

/**
 * One `import:progress` tick from the running Reflect Classic import.
 */
export const graphImportProgressSchema: z.ZodType<GraphImportProgress> = z.object({
  /**
   * Remote downloads come first, then local writes.
   */
  stage: z.enum(['downloading', 'writing']),
  /**
   * Items finished within the stage.
   */
  done: z.number(),
  total: z.number(),
  /**
   * Bytes received so far; zero while writing.
   */
  downloadedBytes: z.number(),
  /**
   * Failed downloads being tried again; zero while writing.
   */
  retrying: z.number(),
})
