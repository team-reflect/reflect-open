import { useCallback, useLayoutEffect, useRef, type RefObject, type UIEvent } from 'react'

/**
 * How long a remount keeps chasing its saved scroll offset. Past this the
 * offset is treated as unreachable (the content shrank since it was saved).
 */
export const RESTORE_DEADLINE_MS = 2000

export interface ScrollRestoreOptions {
  key: string
  /**
   * Owned by the caller so it outlives this container: carousel slides beyond
   * the mount radius unmount.
   */
  memory: Map<string, number>
  containerRef: RefObject<HTMLElement | null>
  /**
   * Observed so the restore re-applies as the content grows.
   */
  contentRef: RefObject<HTMLElement | null>
}

export interface ScrollRestore {
  /**
   * Attach as the container's `onScroll`. Records nothing while a restore is
   * converging, so clamped intermediate scrolls keep the saved offset.
   */
  handleScroll: (event: UIEvent<HTMLElement>) => void
  /**
   * Cancel any in-flight restore, forget the saved offset, and jump to the top.
   */
  resetToTop: () => void
  /**
   * End an in-flight restore without touching the scroll position or the
   * saved offset. Call it before pinning the container to its end, or the
   * next content growth re-applies the stale offset.
   */
  cancelRestore: () => void
}

/**
 * Remount scroll restoration for an asynchronously-filling container. The
 * saved offset is re-applied on every content growth until it is reachable,
 * because one scroll is clamped while the content is still short.
 * The chase ends when the offset is reached, the user touches the container
 * (pointerdown), {@link ScrollRestore.resetToTop} intervenes, or
 * {@link RESTORE_DEADLINE_MS} passes.
 */
export function useScrollRestore({
  key,
  memory,
  containerRef,
  contentRef,
}: ScrollRestoreOptions): ScrollRestore {
  const restoringRef = useRef(false)
  const stopRestoringRef = useRef<(() => void) | null>(null)

  useLayoutEffect(() => {
    const container = containerRef.current
    const content = contentRef.current
    if (container === null || content === null) {
      return
    }
    const saved = memory.get(key) ?? 0
    if (saved <= 0) {
      return
    }
    restoringRef.current = true
    let observer: ResizeObserver | null = null
    let deadline: ReturnType<typeof setTimeout> | null = null
    const listeners = new AbortController()
    const stop = (): void => {
      restoringRef.current = false
      if (stopRestoringRef.current === stop) {
        stopRestoringRef.current = null
      }
      if (deadline !== null) {
        clearTimeout(deadline)
      }
      observer?.disconnect()
      listeners.abort()
    }
    stopRestoringRef.current = stop
    const apply = (): void => {
      container.scrollTop = saved
      if (container.scrollTop >= saved - 1) {
        stop()
      }
    }
    apply()
    if (restoringRef.current) {
      observer = new ResizeObserver(apply)
      observer.observe(content)
      container.addEventListener('pointerdown', stop, {
        passive: true,
        signal: listeners.signal,
      })
      deadline = setTimeout(stop, RESTORE_DEADLINE_MS)
    }
    return stop
  }, [key, memory, containerRef, contentRef])

  const handleScroll = useCallback(
    (event: UIEvent<HTMLElement>) => {
      if (!restoringRef.current) {
        memory.set(key, event.currentTarget.scrollTop)
      }
    },
    [key, memory],
  )

  const resetToTop = useCallback(() => {
    stopRestoringRef.current?.()
    memory.delete(key)
    if (containerRef.current) {
      containerRef.current.scrollTop = 0
    }
  }, [key, memory, containerRef])

  const cancelRestore = useCallback(() => {
    stopRestoringRef.current?.()
  }, [])

  return { handleScroll, resetToTop, cancelRestore }
}
