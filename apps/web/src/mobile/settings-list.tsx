import type { ReactElement, ReactNode } from 'react'
import { Check, ChevronRight, ChevronsUpDown, type LucideIcon } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { cn } from '@/lib/utils.ts'

/**
 * iOS-style inset-grouped list primitives for the mobile settings screens.
 */

/**
 * The row separator starts at the text and is hidden under the card's last row.
 */
const ROW_CLASS =
  'relative flex min-h-12 w-full items-center gap-3 px-4 py-3 after:pointer-events-none after:absolute after:right-0 after:bottom-0 after:left-4 after:h-px after:bg-border last:after:hidden'
const PRESSABLE_ROW_CLASS = cn(
  ROW_CLASS,
  'text-left transition-colors active:bg-surface-hover disabled:opacity-50',
)
const CHEVRON_CLASS = '-mr-1 size-[18px] shrink-0 text-text-muted'

interface SettingsGroupProps {
  header?: string
  footer?: ReactNode
  /**
   * Lets a control in the group reference the footer.
   */
  footerId?: string
  children: ReactNode
}

export function SettingsGroup({
  header,
  footer,
  footerId,
  children,
}: SettingsGroupProps): ReactElement {
  return (
    <section className="flex flex-col">
      {header !== undefined ? (
        <h2 className="px-4 pb-2 text-xs text-text-secondary">{header}</h2>
      ) : null}
      {/* The font size is set here, not on the rows: `cn` would drop a
          `text-[15px]` row class next to a `text-primary` color class. */}
      <div className="overflow-hidden rounded-xl border border-border bg-surface text-[15px]/5">
        {children}
      </div>
      {footer != null ? (
        <p id={footerId} className="px-4 pt-2 text-xs text-text-secondary">
          {footer}
        </p>
      ) : null}
    </section>
  )
}

export function SettingsValueRow({
  label,
  value,
  onPress,
}: {
  label: string
  value: string
  /**
   * A tap handler without pressable styling.
   */
  onPress?: () => void
}): ReactElement {
  return (
    <div className={ROW_CLASS} onClick={onPress}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="shrink-0 text-text-secondary tabular-nums">{value}</span>
    </div>
  )
}

interface SettingsNavRowProps {
  label: string
  value?: string | undefined
  onPress: () => void
  disabled?: boolean
}

export function SettingsNavRow({
  label,
  value,
  onPress,
  disabled,
}: SettingsNavRowProps): ReactElement {
  return (
    <button
      type="button"
      data-back-swipe="on"
      className={PRESSABLE_ROW_CLASS}
      onClick={onPress}
      disabled={disabled}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {value !== undefined ? (
        <span className="max-w-[55%] shrink-0 truncate text-text-secondary">{value}</span>
      ) : null}
      <ChevronRight aria-hidden className={CHEVRON_CLASS} strokeWidth={2.6} />
    </button>
  )
}

interface SettingsSwitchRowProps {
  label: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  /**
   * Id of explanatory copy announced after the switch label.
   */
  descriptionId?: string
}

/**
 * The whole row is the label, so tapping anywhere flips the switch.
 */
export function SettingsSwitchRow({
  label,
  checked,
  onCheckedChange,
  descriptionId,
}: SettingsSwitchRowProps): ReactElement {
  return (
    <label data-back-swipe="on" className={ROW_CLASS}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <Switch
        aria-describedby={descriptionId}
        checked={checked}
        onCheckedChange={onCheckedChange}
      />
    </label>
  )
}

export interface SettingsMenuOption<Value extends string> {
  value: Value
  label: string
}

interface SettingsMenuRowProps<Value extends string> {
  label: string
  value: Value
  options: readonly SettingsMenuOption<Value>[]
  onChange: (value: Value) => void
}

/**
 * A row showing the current choice of a small closed set. A transparent
 * native `<select>` covers the row's trailing half, so a tap there opens the
 * platform's menu. iOS anchors the menu to the `<select>`'s rect, so a
 * full-width `<select>` would center the menu on the screen.
 */
export function SettingsMenuRow<Value extends string>({
  label,
  value,
  options,
  onChange,
}: SettingsMenuRowProps<Value>): ReactElement {
  return (
    <div className={cn(ROW_CLASS, 'relative')}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="flex shrink-0 items-center gap-1 text-text-secondary">
        {options.find((option) => option.value === value)?.label}
        <ChevronsUpDown aria-hidden className="-mr-1 size-[15px] shrink-0" strokeWidth={2.4} />
      </span>
      <select
        data-back-swipe="on"
        aria-label={label}
        value={value}
        onChange={(event) => {
          const picked = event.currentTarget.value
          const next = options.find((option) => option.value === picked)
          if (next !== undefined) {
            onChange(next.value)
          }
        }}
        className="absolute inset-y-0 right-0 left-1/2 appearance-none text-base opacity-0"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}

interface SettingsActionRowProps {
  label: string
  onPress: () => void
  tone?: 'default' | 'destructive'
  icon?: LucideIcon
  disabled?: boolean
  /**
   * Replaces the icon with a spinner and disables the row.
   */
  pending?: boolean
}

export function SettingsActionRow({
  label,
  onPress,
  tone = 'default',
  icon: Icon,
  disabled,
  pending,
}: SettingsActionRowProps): ReactElement {
  return (
    <button
      type="button"
      data-back-swipe="on"
      className={cn(
        PRESSABLE_ROW_CLASS,
        tone === 'destructive' ? 'text-destructive' : 'text-primary',
      )}
      onClick={onPress}
      disabled={disabled === true || pending === true}
    >
      {pending === true ? (
        <Spinner />
      ) : Icon !== undefined ? (
        <Icon aria-hidden className="size-5 shrink-0" strokeWidth={2} />
      ) : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  )
}

interface SettingsButtonRowProps {
  label: string
  /**
   * Clamped to two lines.
   */
  description: string
  buttonLabel: string
  onPress: () => void
  disabled?: boolean
  /**
   * Replaces the button with a spinner.
   */
  pending?: boolean
}

export function SettingsButtonRow({
  label,
  description,
  buttonLabel,
  onPress,
  disabled,
  pending,
}: SettingsButtonRowProps): ReactElement {
  return (
    <div className={ROW_CLASS}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{label}</span>
        <span className="line-clamp-2 text-xs text-text-secondary">{description}</span>
      </span>
      {pending === true ? (
        <Spinner />
      ) : (
        <button
          type="button"
          data-back-swipe="on"
          aria-label={`${buttonLabel} ${label}`}
          className="-my-2 -mr-2 shrink-0 p-2 text-primary transition-opacity active:opacity-60 disabled:opacity-50"
          onClick={onPress}
          disabled={disabled}
        >
          {buttonLabel}
        </button>
      )}
    </div>
  )
}

interface SettingsSelectRowProps {
  label: string
  selected: boolean
  onPress: () => void
  /**
   * A switch to this row is in flight.
   */
  pending?: boolean
  disabled?: boolean
}

export function SettingsSelectRow({
  label,
  selected,
  onPress,
  pending,
  disabled,
}: SettingsSelectRowProps): ReactElement {
  return (
    <button
      type="button"
      data-back-swipe="on"
      className={PRESSABLE_ROW_CLASS}
      onClick={onPress}
      disabled={disabled}
      aria-current={selected ? 'true' : undefined}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {pending === true ? (
        <Spinner />
      ) : selected ? (
        <Check aria-hidden className="-mr-0.5 size-5 shrink-0 text-primary" strokeWidth={2.75} />
      ) : null}
    </button>
  )
}

interface SettingsHeroRowProps {
  title: string
  subtitle?: string | undefined
  media: ReactNode
  onPress: () => void
  disabled?: boolean
}

/**
 * The prominent first row of a settings screen, like the Apple Account row in
 * iOS Settings. Use it alone in a group without a header.
 */
export function SettingsHeroRow({
  title,
  subtitle,
  media,
  onPress,
  disabled,
}: SettingsHeroRowProps): ReactElement {
  return (
    <button
      type="button"
      data-back-swipe="on"
      className={cn(PRESSABLE_ROW_CLASS, 'gap-4 py-3.5')}
      onClick={onPress}
      disabled={disabled}
    >
      <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px]">
        {media}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate font-semibold">{title}</span>
        {subtitle !== undefined ? (
          <span className="truncate text-xs text-text-secondary">{subtitle}</span>
        ) : null}
      </span>
      <ChevronRight aria-hidden className={CHEVRON_CLASS} strokeWidth={2.6} />
    </button>
  )
}
