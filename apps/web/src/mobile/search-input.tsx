import type { ComponentProps, ReactElement } from 'react'
import { CircleX } from 'lucide-react'
import { getIsComposing } from '@meowdown/core'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { cn } from '@/lib/utils.ts'

type SearchInputProps = Omit<
  ComponentProps<'input'>,
  'type' | 'inputMode' | 'value' | 'defaultValue' | 'onChange'
> & {
  value: string
  onValueChange: (value: string) => void
}

/**
 * A search-typed {@link Input} that dismisses the software keyboard on the
 * return key: the lists filter live, so return has nothing to submit. A
 * caller's own `onKeyDown` still runs after. The clear action does not steal
 * focus from an active field.
 */
export function SearchInput({
  className,
  disabled,
  onKeyDown,
  onValueChange,
  readOnly,
  value,
  ...props
}: SearchInputProps): ReactElement {
  return (
    <div className="relative w-full min-w-0">
      <Input
        type="search"
        inputMode="search"
        className={cn(
          'text-base [&::-webkit-search-cancel-button]:hidden',
          value !== '' && 'pr-9',
          className,
        )}
        disabled={disabled}
        readOnly={readOnly}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (getIsComposing()) {
            return
          }
          if (event.key === 'Enter') {
            event.currentTarget.blur()
          }
          onKeyDown?.(event)
        }}
        {...props}
      />
      {value !== '' && !disabled && !readOnly ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute inset-y-0 right-0 size-8 text-text-muted"
          aria-label="Clear search"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onValueChange('')}
        >
          <CircleX aria-hidden />
        </Button>
      ) : null}
    </div>
  )
}
