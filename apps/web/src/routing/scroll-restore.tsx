import { useEffect, useRef, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { cn } from '@/lib/utils.ts'
import { useScreenEntry, useScreenScroll } from './router.tsx'

interface ScrollRestoredProps {
  className?: string
  style?: CSSProperties | undefined
  children: ReactNode
}

/**
 * A scroll container wired to the router's per-entry scroll memory: it saves
 * its offset as the user scrolls and restores it when a history entry is
 * revisited.
 *
 * The container is `relative` so absolutely positioned descendants (`sr-only`
 * controls especially) resolve against it and scroll with the content, instead
 * of overflowing the frame into a second scrollbar.
 */
export function ScrollRestored({ className, style, children }: ScrollRestoredProps): ReactElement {
  const { entryId } = useScreenEntry()
  const { saveScroll, loadScroll } = useScreenScroll()
  const ref = useRef<HTMLDivElement | null>(null)

  // Re-run whenever the history entry changes, also note to note in the same
  // mounted container: restore the entry's offset, or reset to the top.
  useEffect(() => {
    if (ref.current) {
      const saved = loadScroll()
      ref.current.scrollTop = typeof saved === 'number' ? saved : 0
    }
  }, [entryId, loadScroll])

  return (
    <div
      ref={ref}
      className={cn(className, 'relative')}
      style={style}
      onScroll={(event) => saveScroll(event.currentTarget.scrollTop)}
    >
      {children}
    </div>
  )
}
