import { useMemo, type ReactElement } from 'react'
import { Kbd, KBD_FRAME_CLASS } from '@/components/kbd.tsx'
import { formatBinding } from '@reflect/app'
import { cn } from '@/lib/utils.ts'
import { useCoreServices } from '@/services/services-provider.tsx'

interface ShortcutKeysProps {
  /**
   * A keymap-registry binding, e.g. `Mod-d` or `Mod-\`.
   */
  binding: string
  variant?: 'pill' | 'separate' | 'ghost'
  rangeEnd?: number | undefined
  className?: string
}

export function ShortcutKeys({
  binding,
  variant = 'pill',
  rangeEnd,
  className,
}: ShortcutKeysProps): ReactElement {
  const { platform } = useCoreServices()
  const keys = useMemo(() => formatBinding(binding, platform.isApplePlatform), [binding, platform])
  if (variant === 'separate') {
    return (
      <span aria-hidden className={cn('flex shrink-0 items-center gap-1', className)}>
        {keys.map((key, index) => (
          <Kbd key={index} variant="compact">
            {key}
            {rangeEnd && index === keys.length - 1 && '–' + rangeEnd}
          </Kbd>
        ))}
      </span>
    )
  }
  if (variant === 'ghost') {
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
            key.length === 1 ? '-mx-0.5 min-w-4' : 'mx-0.5',
          )}
        >
          {key}
        </kbd>
      ))}
    </span>
  )
}
