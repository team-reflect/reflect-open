import type { ReactElement } from 'react'
import { AlarmClock, Calendar, FileText, Pin, Star } from 'lucide-react'
import { todaysDailyTarget, type InsertTaskTarget, type TaskGroup } from '@reflect/core'

export interface TaskGroupHeaderStyle {
  icon: ReactElement
  colorClass: string
}

/**
 * The icon + accent colour for a group's sticky header, Reflect Classic's per-bucket styling.
 */
export function taskGroupHeaderStyle(group: TaskGroup): TaskGroupHeaderStyle {
  switch (group.kind) {
    case 'current':
      return { icon: <Star aria-hidden className="size-4" />, colorClass: 'text-amber-500' }
    case 'overdue':
      return { icon: <AlarmClock aria-hidden className="size-4" />, colorClass: 'text-red-500' }
    case 'upcoming':
      return { icon: <Calendar aria-hidden className="size-4" />, colorClass: 'text-green-600' }
    case 'note':
      return group.tasks[0]?.isPinned
        ? { icon: <Pin aria-hidden className="size-4" />, colorClass: 'text-accent' }
        : { icon: <FileText aria-hidden className="size-4" />, colorClass: 'text-text-secondary' }
  }
}

/**
 * Where this group's add button adds a task (Reflect Classic: Current → today's daily, a
 * note → that note), or `null` for the aggregate Overdue/Upcoming buckets,
 * which span many notes and so show no add button.
 */
export function addTargetForGroup(group: TaskGroup, today: string): InsertTaskTarget | null {
  if (group.kind === 'current') {
    return todaysDailyTarget(today)
  }
  const first = group.tasks[0]
  return group.kind === 'note' && first !== undefined ? first : null
}
