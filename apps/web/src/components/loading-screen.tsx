import type { ReactElement } from 'react'
import { cn } from '@/lib/utils.ts'

/**
 * A loading message that fades in only once the wait is long enough to notice.
 */
export function Loading({ className }: { className?: string }): ReactElement {
  return (
    <div role="status" className={cn('reflect-loading text-sm text-text-muted', className)}>
      <span className="shimmer">Loading…</span>
    </div>
  )
}

/**
 * A {@link Loading} message centered in the area that `className` sizes.
 */
export function LoadingScreen({ className }: { className?: string }): ReactElement {
  return <Loading className={cn('flex items-center justify-center', className)} />
}
