import type { ReactElement, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils.ts'

interface FilterChipProps {
  children: ReactNode
  active?: boolean
  /**
   * Shows a chevron, for chips that open a picker drawer.
   */
  hasMenu?: boolean
  onClick: () => void
}

/**
 * One badge in the All tab's filter row. Defaults keep it a plain inactive
 * toggle.
 */
export function FilterChip({
  children,
  active = false,
  hasMenu = false,
  onClick,
}: FilterChipProps): ReactElement {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-xs font-medium',
        active
          ? 'border-transparent bg-primary text-primary-foreground'
          : 'border-border text-text-muted',
      )}
    >
      {children}
      {hasMenu && <ChevronDown className="-mr-1 size-3.5 opacity-70" />}
    </button>
  )
}
