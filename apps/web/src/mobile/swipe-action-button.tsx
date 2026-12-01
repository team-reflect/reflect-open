import type { ReactElement, ReactNode } from 'react'
import { cn } from '@/lib/utils.ts'

interface SwipeActionButtonProps {
  icon: ReactNode
  /**
   * The short visible caption beside the icon (the full name goes in `ariaLabel`).
   */
  label: string
  ariaLabel: string
  /**
   * The pill's background, e.g. `bg-accent` or `bg-destructive`.
   */
  className: string
  /**
   * Whether a full swipe runs this action. An armed row then shows the label
   * at the leading edge of the pill.
   */
  fullSwipe?: boolean | undefined
  onClick: () => void
}

/**
 * One icon-and-caption pill beside a swiped list row. The button fills the row
 * height, so a tap above or below the pill still counts.
 */
export function SwipeActionButton({
  icon,
  label,
  ariaLabel,
  className,
  fullSwipe,
  onClick,
}: SwipeActionButtonProps): ReactElement {
  const content = (
    <>
      {icon}
      <span aria-hidden>{label}</span>
    </>
  )
  return (
    <button
      type="button"
      className="swipe-action flex items-center active:opacity-70"
      aria-label={ariaLabel}
      onClick={onClick}
    >
      <span
        className={cn(
          'relative flex h-9 items-center rounded-full px-3 text-sm font-medium text-text-on-brand',
          className,
        )}
      >
        <span className="swipe-action-label flex items-center gap-1">{content}</span>
        {(fullSwipe ?? false) ? (
          <span className="swipe-action-armed-label absolute inset-y-0 left-3 flex items-center gap-1">
            {content}
          </span>
        ) : null}
      </span>
    </button>
  )
}
