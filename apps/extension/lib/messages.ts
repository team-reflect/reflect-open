import { z } from 'zod'

/** Popup requests are admitted and delivered by the background worker. */

/** Ask the background to flush the queue now. */
export interface FlushRequest {
  type: 'flush'
}

export function isFlushRequest(message: unknown): message is FlushRequest {
  return (
    typeof message === 'object' && message !== null && 'type' in message && message.type === 'flush'
  )
}

/**
 * Why queued captures are being held for retry. `no-host`: the native host
 * isn't registered (Reflect not installed, or never launched since install);
 * `no-graph`: Reflect has never opened a graph; `io`: the host failed to
 * spool; `unsupported-version`: the desktop cannot read an X capture envelope
 * yet. The next flush trigger retries all of them.
 */
export const holdReasonSchema = z.enum(['no-host', 'no-graph', 'io', 'unsupported-version'])
export type HoldReason = z.infer<typeof holdReasonSchema>

/** The flush outcome the popup renders. */
export const flushResultSchema = z.object({
  /** Captures the host acked `queued` this flush. */
  sent: z.number(),
  /** Captures dropped as permanently unsendable (host said invalid-payload). */
  failed: z.number(),
  /**
   * Envelope ids of the dropped captures. Aggregate counts cannot tell an
   * older entry's rejection apart from the current save's.
   */
  rejectedIds: z.array(z.string()),
  /** Captures still held, with why. */
  held: z.number(),
  holdReason: holdReasonSchema.nullable(),
})
export type FlushResult = z.infer<typeof flushResultSchema>
