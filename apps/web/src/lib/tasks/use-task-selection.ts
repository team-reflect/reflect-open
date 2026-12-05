import { useListSelection, type ListSelection } from '@/lib/selection/use-list-selection.ts'

/**
 * Multi-select over a flat, ordered list of task ids, built on the generic
 * {@link useListSelection}.
 *
 * A sole selection mounts that task row's inline editor; `activeKey()` is the
 * row Return-to-add targets.
 */
export type TaskSelection = ListSelection

export function useTaskSelection(orderedKeys: readonly string[]): TaskSelection {
  return useListSelection(orderedKeys)
}
