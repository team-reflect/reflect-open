import type { LoggerService } from '@reflect/core'

/**
 * How many animation frames to wait for ProseKit to attach the editor view
 * before giving up. The view is normally attached via ref before effects run,
 * so the first synchronous check succeeds and no frame is scheduled; a long
 * run of misses means something is broken.
 */
const MOUNT_RETRY_FRAMES = 30

/**
 * Runs `run` once `editor.mounted` is true: synchronously when the view is
 * already attached, else retrying once per animation frame. The retry stops at
 * {@link MOUNT_RETRY_FRAMES}: the mount timing is ProseKit's, and an editor
 * that never mounts must log an error instead of spinning for the component's
 * lifetime.
 *
 * Returns a cancel function for effect cleanup; canceling after `run` has
 * fired (or after the budget lapsed) is a no-op.
 */
export function whenEditorMounted(
  logger: LoggerService,
  editor: { readonly mounted: boolean },
  run: () => void,
): () => void {
  let frame: number | null = null
  let attempts = 0
  const check = (): void => {
    if (editor.mounted) {
      frame = null
      run()
      return
    }
    if (attempts === MOUNT_RETRY_FRAMES) {
      frame = null
      logger.error(`editor view never mounted; gave up after ${MOUNT_RETRY_FRAMES} frames`)
      return
    }
    attempts += 1
    frame = requestAnimationFrame(check)
  }
  check()
  return () => {
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
  }
}
