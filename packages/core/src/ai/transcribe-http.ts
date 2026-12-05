import { z } from 'zod'
import { safeParseJson } from '@reflect/utils'
import { AppError } from '../errors.ts'
import type { TranscriptionProvider } from './provider-config.ts'

/**
 * The HTTP layer under audio transcription. Every provider request goes
 * through {@link send}, which holds two contracts:
 *
 * - **The stale gate.** A graph switch mid-pass must not bill another
 *   provider call. `send` checks the gate before issuing anything.
 * - **Settled timeouts.** Every request carries an abort signal, so the UI
 *   always settles into success or a retryable error, even when a connection
 *   accepts and then stalls.
 *
 * The error ladder ({@link httpError}) sorts provider failures into the
 * fates callers act on: `auth` (fix the key), retryable `network` (wait and
 * retry), {@link TranscriptionOversizeError} (the payload outgrew the
 * provider: skip, never tombstone), and {@link TranscriptionRejectedError}
 * (tombstone: the bytes themselves were refused, so retrying cannot help).
 */

/**
 * Bounds a provider connection that accepts and then stalls. Calls that
 * carry audio bytes get {@link TRANSCRIPTION_TRANSFER_TIMEOUT_MS} instead.
 */
export const TRANSCRIPTION_TIMEOUT_MS = 120_000

/**
 * Budget for calls that carry audio bytes (multipart uploads, inline
 * requests): sized for a segment on a slow uplink, where the control-plane
 * budget would abort a healthy transfer.
 */
export const TRANSCRIPTION_TRANSFER_TIMEOUT_MS = 5 * 60_000

export interface SendOptions {
  /**
   * Overrides {@link TRANSCRIPTION_TIMEOUT_MS} for this call.
   */
  timeoutMs?: number
  /**
   * The pass's abort gate, checked before the request is issued.
   */
  isStale?: (() => boolean) | undefined
}

/**
 * Issue one provider request under the stale gate and a settled timeout.
 * Transport failures (thrown fetch, timeout, fired gate) become retryable
 * `network` errors; HTTP-level failures are the caller's to classify via
 * {@link httpError}, because only the caller knows which model/attempt the
 * response belongs to.
 */
export async function send(
  fetchFn: typeof fetch,
  input: string,
  init: RequestInit,
  options: SendOptions = {},
): Promise<Response> {
  if (options.isStale?.() === true) {
    throw new AppError('network', 'the graph session ended mid-transcription')
  }
  const timeoutMs = options.timeoutMs ?? TRANSCRIPTION_TIMEOUT_MS
  try {
    return await fetchFn(input, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (cause) {
    // The Tauri HTTP plugin surfaces an aborted request as a plain
    // `Error('Request cancelled')`, not a DOMException; the only abort we
    // ever arm is the timeout signal, so that message means timed out.
    if (
      (cause instanceof DOMException &&
        (cause.name === 'TimeoutError' || cause.name === 'AbortError')) ||
      (cause instanceof Error && cause.message === 'Request cancelled')
    ) {
      throw new AppError('network', `transcription request timed out after ${timeoutMs / 1000}s`)
    }
    throw new AppError('network', cause instanceof Error ? cause.message : String(cause))
  }
}

/**
 * The provider refused this specific recording (unsupported container,
 * corrupt bytes). The same bytes would be refused again, so callers tombstone
 * the recording instead of retrying. Connectivity failures, rate limits, and
 * retired-model 404s stay plain `network` errors, which heal on a later attempt.
 */
export class TranscriptionRejectedError extends AppError {
  constructor(message: string) {
    super('parse', message)
    this.name = 'TranscriptionRejectedError'
  }
}

export function isTranscriptionRejected(value: unknown): value is TranscriptionRejectedError {
  return value instanceof TranscriptionRejectedError
}

/**
 * The provider enforced a smaller payload ceiling than our own budget
 * predicted (413). The bytes are fine, so callers skip instead of tombstoning
 * a healthy recording. It guards against budget drift.
 */
export class TranscriptionOversizeError extends AppError {
  constructor(message: string) {
    super('parse', message)
    this.name = 'TranscriptionOversizeError'
  }
}

export function isTranscriptionOversize(value: unknown): value is TranscriptionOversizeError {
  return value instanceof TranscriptionOversizeError
}

/**
 * A 4xx that condemns the recording itself. Excluded: auth (401/403), an
 * exhausted account (402), a missing model/endpoint (404), a timeout (408),
 * an oversized payload (413, handled separately), and a rate limit (429).
 * A later attempt can survive those.
 */
function isRecordingRejection(status: number): boolean {
  return status >= 400 && status < 500 && ![401, 402, 403, 404, 408, 413, 429].includes(status)
}

const errorBodySchema = z.object({
  error: z.object({
    status: z.string().optional(),
    message: z.string().optional(),
  }),
})

/**
 * generativelanguage answers an invalid API key with HTTP 400
 * INVALID_ARGUMENT ("API key not valid..."), not 401. Left to the generic
 * ladder that 400 would read as "the recording was refused" and tombstone a
 * healthy memo over a typo'd key. Deliberately narrow: misreading a real
 * rejection as auth only costs a retry, the reverse costs the recording.
 */
function isInvalidKeyBody(body: string): boolean {
  const parsed = errorBodySchema.safeParse(safeParseJson(body))
  if (!parsed.success) {
    return false
  }
  const { status, message } = parsed.data.error
  return status === 'INVALID_ARGUMENT' && (message ?? '').toLowerCase().includes('api key')
}

/**
 * Classify a non-OK provider response into the fates callers act on.
 */
export function httpError(provider: TranscriptionProvider, status: number, body: string): AppError {
  if (status === 401 || status === 403) {
    return new AppError('auth', `${provider} rejected the API key (${status})`)
  }
  if (provider === 'google' && status === 400 && isInvalidKeyBody(body)) {
    return new AppError('auth', `google rejected the API key (400): ${providerErrorMessage(body)}`)
  }
  if (status === 413) {
    return new TranscriptionOversizeError(
      `${provider} refused the payload size (413): ${providerErrorMessage(body)}`,
    )
  }
  if (isRecordingRejection(status)) {
    return new TranscriptionRejectedError(
      `${provider} rejected the recording (${status}): ${providerErrorMessage(body)}`,
    )
  }
  return new AppError(
    'network',
    `${provider} transcription failed (${status}): ${providerErrorMessage(body)}`,
  )
}

/**
 * The provider's own error message when the body carries one, else the start
 * of the raw body.
 */
export function providerErrorMessage(body: string): string {
  const parsed = z
    .object({ error: z.object({ message: z.string() }) })
    .safeParse(safeParseJson(body))
  return parsed.success ? parsed.data.error.message : body.slice(0, 200)
}
