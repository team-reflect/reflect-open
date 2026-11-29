import type { ReactElement, ReactNode } from 'react'
import { cn } from '@/lib/utils.ts'

/**
 * A loading message that fades in only once the wait is long enough to notice.
 */
export function Loading({
  className,
  children = 'Loading…',
}: {
  className?: string
  children?: ReactNode
}): ReactElement {
  return (
    <div className={cn('reflect-loading text-sm text-text-muted', className)}>
      <span className="shimmer">{children}</span>
    </div>
  )
}

/**
 * A {@link Loading} message centered in the area that `className` sizes.
 */
export function LoadingScreen({ className }: { className?: string }): ReactElement {
  return (
    <div role="status" className={cn('flex items-center justify-center', className)}>
      <Loading />
    </div>
  )
}
