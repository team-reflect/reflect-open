import type { ReactElement, ReactNode } from 'react'
import { cn } from '@/lib/utils.ts'

/**
 * The Reflect Classic shortcut chrome: a single rounded pill with a hairline border,
 * surface background, and a subtle shadow. Shared between {@link Kbd}
 * (one literal key) and `ShortcutKeys` (a whole binding in one pill).
 */
export const KBD_FRAME_CLASS =
  'inline-flex items-center justify-center rounded-md border border-border-strong bg-surface px-1 py-0.5 text-[10px] font-semibold uppercase text-text-muted shadow-input dark:border-white/10 dark:bg-white/5'

interface KbdProps {
  variant?: 'default' | 'compact'
  children: ReactNode
  className?: string
}

/**
 * One literal key in the original Reflect idiom: a small bordered pill that
 * annotates without shouting. Whole bindings render through `ShortcutKeys`,
 * which groups keys in one pill.
 */
export function Kbd({ children, variant, className }: KbdProps): ReactElement {
  return (
    <kbd
      className={cn(
        KBD_FRAME_CLASS,
        'min-w-4 text-center font-shortcut leading-4',
        variant === 'compact' &&
          'h-5.5 min-w-5.5 bg-surface-sunken px-1.5 py-0 text-xs font-medium normal-case text-text-secondary shadow-none',
        className,
      )}
    >
      {children}
    </kbd>
  )
}
