/**
 * Event-loop pacing for long index passes. A pass parses and hashes on the
 * webview's only thread, and per-file awaits yield only microtasks. A real
 * macrotask break every {@link INDEX_PASS_YIELD_EVERY} files lets rendering
 * and input run.
 */

/**
 * Files processed between event-loop breaks in an index pass.
 */
import { sleep } from '@ocavue/utils'
export const INDEX_PASS_YIELD_EVERY = 16

/**
 * Completes after a macrotask turn.
 */
export function yieldToEventLoop(): Promise<void> {
  return sleep(0)
}
