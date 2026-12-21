import type { AppError } from '../errors.ts'

/**
 * Why a reconcile pass ended with memos still pending:
 * - `config`: no capable provider or key. It self-heals when settings change.
 * - `stale`: the caller's abort gate fired.
 * - `oversize`: a segment tripped the transcription size guard. Rotation-sized
 *   segments stay under it, so this stop is surfaced loudly and never tombstoned.
 * - any other value: the failing step's error kind. `network` while offline is
 *   the expected, silent case.
 */
export interface ReconcileStop {
  reason: 'config' | 'stale' | 'oversize' | AppError['kind']
  message: string
}

/**
 * Whether a {@link ReconcileStop} is expected and self-healing, so a background
 * controller swallows it instead of surfacing it: `network` (offline, retries on
 * the next trigger), `config` (no provider or key yet, the work waits), or
 * `stale` (a graph switch tore the pass down).
 */
export function isSilentStop(stopped: ReconcileStop): boolean {
  return stopped.reason === 'network' || stopped.reason === 'config' || stopped.reason === 'stale'
}
