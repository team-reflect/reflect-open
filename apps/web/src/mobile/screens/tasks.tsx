import { useCallback, useDeferredValue, useMemo, useRef, useState, type ReactElement } from 'react'
import { CircleCheck } from 'lucide-react'
import {
  todaysDailyTarget,
  WritableStore,
  type InsertTaskTarget,
  type OpenTask,
  type TaskGroup,
} from '@reflect/core'
import { Button } from '@/components/ui/button.tsx'
import { Spinner } from '@/components/ui/spinner.tsx'
import { TaskBreadcrumbs } from '@/components/tasks/task-breadcrumbs.tsx'
import { TaskGroupHeader } from '@/components/tasks/task-group-header.tsx'
import { TaskList, type TaskListHandle } from '@/components/tasks/task-list.tsx'
import type { TaskListRow } from '@/lib/tasks/task-list-items.ts'
import { useTaskFilters } from '@/lib/tasks/task-filters.ts'
import { useVisibleTaskGroups } from '@/lib/tasks/use-visible-task-groups.ts'
import { useFrozen } from '@/lib/use-frozen.ts'
import { useToday } from '@/lib/use-today.ts'
import { hapticImpactLight } from '@/mobile/haptics.ts'
import { useMobileServices } from '@/mobile/mobile-services.ts'
import { MobileTaskEditSheet } from '@/mobile/task-edit-sheet.tsx'
import { TaskFiltersDrawer } from '@/mobile/task-filters-drawer.tsx'
import { MOBILE_TASK_ROW_HEIGHT, MobileTaskRow } from '@/mobile/task-row.tsx'
import { ChromeTopBar } from '@/mobile/chrome/chrome-top-bar.tsx'
import type { Focusable } from '@/mobile/chrome/screen-chrome.ts'
import { useArrivalFocus } from '@/mobile/use-arrival-focus.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { routeForPath } from '@reflect/app'
import { useRouterActions } from '@/routing/router.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

interface MobileTasksProps {
  /**
   * Lifted to the shell so it survives navigation.
   */
  query: string
  onQueryChange: (query: string) => void
}

/**
 * The Tasks tab: every open task in desktop's groups, through the same
 * grouping ({@link useVisibleTaskGroups}) and task commands. Tapping a row
 * opens the quick-edit sheet instead of desktop's multi-select. Completing
 * keeps the row struck (Reflect Classic's middle state) until Archive hides
 * this session's completed tasks.
 */
export function MobileTasks({ query, onQueryChange }: MobileTasksProps): ReactElement {
  const { haptics } = useMobileServices()
  const { tasks: taskService } = useCoreServices()
  const { commands } = taskService
  const graph = useGraphInfo()
  const { navigate } = useRouterActions()
  const today = useToday()
  const { filters, toggle } = useTaskFilters()
  const searchInputRef = useRef<Focusable>(null)
  const listRef = useRef<TaskListHandle>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  // The one row whose swipe actions are showing (its `taskId`), across all groups.
  const [revealedRow] = useState(() => new WritableStore<string | null>(null))
  const [editingTask, setEditingTask] = useState<OpenTask | null>(null)
  // Set per visit: true for "+"-added tasks, false for row taps.
  const [autoFocusEditor, setAutoFocusEditor] = useState(false)
  const enabled = graph !== null

  // The Tasks-tab double-tap lands in the tab's capture surface: its live
  // search filter, selected so a replacement query can start immediately.
  useArrivalFocus(searchInputRef, { selectText: true })

  // Fast typing coalesces while the input stays live. A cleared query applies
  // immediately: the "+" add clears it, and a stale deferred needle must not
  // hide the new row.
  const deferredQuery = useDeferredValue(query)
  const needle = (query === '' ? '' : deferredQuery).trim().toLowerCase()
  const { groups, ready, struck } = useVisibleTaskGroups({ needle, filters, today })

  // The sheet edits the task's live row, not the snapshot taken when it
  // opened: a reindex can rewrite the row while `editingTask` is set. When the
  // row left the lists, the raw-match guard refuses a stale snapshot write.
  const liveEditingTask = useMemo(() => {
    if (editingTask === null) {
      return null
    }
    const key = editingTask.taskId
    return groups.flatMap((group) => group.tasks).find((row) => row.taskId === key) ?? editingTask
  }, [groups, editingTask])
  // The last row the sheet edited, so the exit animation keeps its content.
  const shownTask = useFrozen(editingTask === null, liveEditingTask)

  const editTask = useCallback(
    (task: OpenTask, options?: { autoFocus?: boolean; haptic?: boolean }): void => {
      if (options?.haptic !== false) {
        hapticImpactLight(haptics)
      }
      setAutoFocusEditor(options?.autoFocus === true)
      setEditingTask(task)
    },
    [haptics],
  )

  // Drops any search filter so the new row is visible.
  const onAdd = useCallback(
    (target: InsertTaskTarget): void => {
      hapticImpactLight(haptics)
      onQueryChange('')
      editTask(commands.add(target), { autoFocus: true, haptic: false })
    },
    [haptics, onQueryChange, editTask, commands],
  )

  const openNote = useCallback((path: string) => navigate(routeForPath(path)), [navigate])
  const toggleTask = useCallback((task: OpenTask) => void commands.toggle([task]), [commands])
  const deleteTask = useCallback(
    (task: OpenTask) => {
      listRef.current?.removeTask(task.taskId, () => {
        void commands.remove([task])
      })
    },
    [commands],
  )

  const closeRevealedRow = useCallback(() => revealedRow.set(null), [revealedRow])

  const renderHeader = useCallback(
    (group: TaskGroup) => (
      <TaskGroupHeader
        group={group}
        today={today}
        onAdd={onAdd}
        onOpenNote={(path) => {
          hapticImpactLight(haptics)
          openNote(path)
        }}
      />
    ),
    [today, onAdd, haptics, openNote],
  )
  const renderRow = useCallback(
    (row: TaskListRow) => {
      if (row.kind === 'breadcrumbs') {
        return <TaskBreadcrumbs breadcrumbs={row.breadcrumbs} className="px-4 pb-1 pt-3" />
      }
      return (
        <MobileTaskRow
          task={row.task}
          showSource={row.showSource}
          onEdit={editTask}
          onToggle={toggleTask}
          revealedRow={revealedRow}
          onOpenNote={openNote}
          onDelete={deleteTask}
        />
      )
    },
    [editTask, toggleTask, revealedRow, openNote, deleteTask],
  )

  const archiveCompleted = (): void => {
    hapticImpactLight(haptics)
    commands.archive()
  }

  return (
    <div className="flex h-full w-full flex-col pt-safe">
      <ChromeTopBar
        plus={{ kind: 'action', label: 'New task', onTap: () => onAdd(todaysDailyTarget(today)) }}
        search={{
          value: query,
          placeholder: 'Search tasks…',
          label: 'Search tasks',
          onChange: onQueryChange,
          ref: searchInputRef,
        }}
        trailing={[
          ...(struck.length > 0
            ? [
                {
                  id: 'archive',
                  title: `Archive ${struck.length} completed`,
                  icon: 'archive',
                } as const,
              ]
            : []),
          { id: 'filters', title: 'Task filters', icon: 'filters' },
        ]}
        onAction={(id) => {
          if (id === 'archive') {
            archiveCompleted()
          } else if (id === 'filters') {
            hapticImpactLight(haptics)
            setFiltersOpen(true)
          }
        }}
      />
      {enabled && !ready && groups.length === 0 ? (
        // Loading gates only a false empty state: the open groups keep showing
        // while the completed history loads.
        <div
          role="status"
          className="reflect-loading flex flex-1 items-center justify-center px-safe"
          aria-label="Loading tasks"
        >
          <Spinner className="size-5 text-text-muted" />
        </div>
      ) : groups.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-safe text-text-muted">
          <CircleCheck className="size-6" />
          <p className="text-sm">{needle ? 'No matching tasks' : 'No tasks to show'}</p>
          {needle === '' ? (
            <Button variant="outline" onClick={() => onAdd(todaysDailyTarget(today))}>
              Add a task
            </Button>
          ) : null}
        </div>
      ) : (
        <TaskList
          ref={listRef}
          // `isolate` makes a stacking context, so WebKit composites the sticky
          // headers and row surfaces inside the scroller, below the iOS scroll
          // indicator.
          className="isolate min-h-0 flex-1 px-safe"
          onScroll={closeRevealedRow}
          groups={groups}
          ready={ready}
          rowHeight={MOBILE_TASK_ROW_HEIGHT}
          renderHeader={renderHeader}
          renderRow={renderRow}
        />
      )}
      {shownTask !== null ? (
        <MobileTaskEditSheet
          key={shownTask.taskId}
          task={shownTask}
          open={editingTask !== null}
          onOpenChange={(open) => {
            if (!open) {
              setEditingTask(null)
            }
          }}
          today={today}
          onOpenNote={openNote}
          autoFocusEditor={autoFocusEditor}
        />
      ) : null}
      <TaskFiltersDrawer
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        filters={filters}
        toggle={toggle}
      />
    </div>
  )
}
