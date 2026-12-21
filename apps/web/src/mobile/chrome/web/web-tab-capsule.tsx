import type { ReactElement } from 'react'
import { CircleCheck, Files, SquarePen } from 'lucide-react'
import { cn } from '@/lib/utils.ts'
import { WEB_GLASS, WEB_STAND_IN } from '@/mobile/chrome/web/web-stand-in.ts'
import { hapticImpactLight } from '@/mobile/haptics.ts'
import type { MobileTab } from '@/mobile/mobile-tab-bar.tsx'
import { useMobileServices } from '@/mobile/mobile-services.ts'

const TABS = [
  { id: 'daily', label: 'Daily', Icon: SquarePen },
  { id: 'all', label: 'All', Icon: Files },
  { id: 'tasks', label: 'Tasks', Icon: CircleCheck },
] as const

interface TabCapsuleProps {
  tab: MobileTab
  onSelect: (tab: MobileTab) => void
  /**
   * `horizontal` shows each tab's label under its icon; `vertical` shows icons only.
   */
  orientation: 'horizontal' | 'vertical'
}

/**
 * The Daily / All / Tasks capsule: Daily (the chronological spine), All
 * (every note + search), and Tasks (every open checkbox, grouped). Chat is
 * not a tab: it is a stacked screen reached from All, where asking sits next
 * to searching.
 */
export function TabCapsule({ tab, onSelect, orientation }: TabCapsuleProps): ReactElement {
  return (
    <nav
      aria-label="Sections"
      className={cn('flex p-1', WEB_STAND_IN, WEB_GLASS, orientation === 'vertical' && 'flex-col')}
    >
      {TABS.map(({ id, label, Icon }) => (
        <TabButton
          key={id}
          label={label}
          icon={<Icon className="size-5" />}
          active={tab === id}
          compact={orientation === 'vertical'}
          onClick={() => onSelect(id)}
        />
      ))}
    </nav>
  )
}

function TabButton({
  label,
  icon,
  active,
  compact,
  onClick,
}: {
  label: string
  icon: ReactElement
  active: boolean
  compact: boolean
  onClick: () => void
}): ReactElement {
  const { haptics } = useMobileServices()
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      // Reflect Classic parity: a light haptic on every tab press, including the two taps
      // that make Daily's double-tap-to-today gesture.
      onClick={() => {
        hapticImpactLight(haptics)
        onClick()
      }}
      className={cn(
        'flex flex-col items-center justify-center gap-0.5 text-xs font-medium',
        compact ? 'size-12' : 'h-14 w-16',
        active ? 'bg-muted text-primary' : 'text-text-muted',
      )}
    >
      {icon}
      {compact ? null : <span>{label}</span>}
    </button>
  )
}
