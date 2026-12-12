import { useMemo, type ReactElement } from 'react'
import { KBD_FRAME_CLASS } from '@/components/kbd.tsx'
import { formatBinding } from '@reflect/app'
import { cn } from '@/lib/utils.ts'
import { useCoreServices } from '@/services/services-provider.tsx'

interface ShortcutKeysProps {
  /**
   * A keymap-registry binding, e.g. `Mod-d` or `Mod-\`.
   */
  binding: string
  /**
   * Render as borderless inline text instead of a keycap pill.
   */
  ghost?: boolean
  separate?: boolean
  rangeEnd?: number | undefined
  className?: string
}

export function ShortcutKeys({
  binding,
  ghost,
  separate,
  rangeEnd,
  className,
}: ShortcutKeysProps): ReactElement {
  const { platform } = useCoreServices()
  const keys = useMemo(() => formatBinding(binding, platform.isApplePlatform), [binding, platform])
  if (separate) {
    return (
      <span
        aria-hidden
        className={cn('flex shrink-0 items-center gap-1 text-xs text-text-secondary', className)}
      >
        {keys.map((key, index) => (
          <kbd
            key={index}
            className="inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] bg-surface-sunken px-1 font-shortcut font-medium ring-1 ring-border ring-inset"
          >
            {key}
            {rangeEnd && index === keys.length - 1 && '–' + rangeEnd}
          </kbd>
        ))}
      </span>
    )
  }
  if (ghost) {
    return (
      <span aria-hidden className={cn('shrink-0 font-shortcut text-2xs uppercase', className)}>
        {keys.join('')}
      </span>
    )
  }
  return (
    <span aria-hidden className={cn(KBD_FRAME_CLASS, 'shrink-0', className)}>
      {keys.map((key, index) => (
        <kbd
          key={index}
          className={cn(
            'block text-center font-shortcut leading-4',
            key.length === 1 ? '-mx-0.5 min-w-[1lh]' : 'mx-0.5',
          )}
        >
          {key}
        </kbd>
      ))}
    </span>
  )
}
