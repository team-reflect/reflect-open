import type { ReactElement } from 'react'
import { ListFilter } from 'lucide-react'
import { Button } from '@/components/ui/button.tsx'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import type { TaskFiltersControl } from '@/lib/tasks/task-filters.ts'
import type { TaskFilters } from '@reflect/core'

const BUCKET_FILTERS: ReadonlyArray<{ key: keyof TaskFilters; label: string }> = [
  { key: 'pinned', label: 'Pinned Tasks' },
  { key: 'current', label: 'Current Tasks' },
  { key: 'overdue', label: 'Overdue Tasks' },
  { key: 'upcoming', label: 'Upcoming Tasks' },
  { key: 'other', label: 'Other Tasks' },
]

interface TaskFiltersMenuProps extends TaskFiltersControl {
  /**
   * Controlled open state, so ⌘⇧E can toggle the menu (Reflect Classic).
   */
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * The Tasks view's "Task filters" dropdown (Reflect Classic): per-bucket toggles plus
 * "Show Archived Tasks". Toggling keeps the menu open (`preventDefault` on
 * select) so several filters can be flipped at once. Open state is controlled so
 * the ⌘⇧E shortcut can open and close it.
 */
export function TaskFiltersMenu({
  filters,
  toggle,
  open,
  onOpenChange,
}: TaskFiltersMenuProps): ReactElement {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            className="window-drag-control text-xs font-normal text-text-muted"
          >
            <ListFilter aria-hidden className="size-3.5" />
            Task filters
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Tasks</DropdownMenuLabel>
          {BUCKET_FILTERS.map(({ key, label }) => (
            <DropdownMenuCheckboxItem
              key={key}
              checked={filters[key]}
              onCheckedChange={() => toggle(key)}
            >
              {label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={filters.archived}
          onCheckedChange={() => toggle('archived')}
        >
          Show Archived Tasks
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
