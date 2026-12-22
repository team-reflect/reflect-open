import { useCallback } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { SnippetTask, TaskLocator } from '@reflect/core'
import type { TaskClickHandler } from '@meowdown/react'
import { mutationKeys } from '@/lib/query-client.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

interface SnippetToggleInput {
  notePath: string
  locator: TaskLocator
  checked: boolean
}

/**
 * Write a backlink-snippet checkbox click through to the source note, like
 * Reflect Classic's `toggleListChecked`. `TaskService.toggleSnippetTask` is
 * session-aware and staleness-guarded, so an open source note keeps its live
 * buffer and a drifted note refuses instead of toggling the wrong task. A
 * checkbox with no locator stays read-only. There is no optimistic flip: the
 * write reindexes the source, which refreshes the backlinks query and the
 * snippet.
 */
export function useSnippetTaskToggle(
  notePath: string,
  tasks: readonly SnippetTask[],
): TaskClickHandler | undefined {
  const graph = useGraphInfo()
  const { tasks: taskService } = useCoreServices()

  const { mutate, isPending } = useMutation({
    mutationKey: mutationKeys.tasks.snippetToggle(graph?.root),
    // The service reports a failed write itself.
    mutationFn: ({ notePath: path, locator, checked }: SnippetToggleInput) => {
      return taskService.toggleSnippetTask(path, { locator, checked })
    },
  })

  const handler = useCallback<TaskClickHandler>(
    (payload) => {
      if (isPending) {
        return
      }
      // A drifted click answers null, already reported.
      const anchor = taskService.resolveSnippetTask(tasks, payload)
      // FIXME (reviewed by Claude Opus 5.6 2026-12-22 21:48): `locator: null` used to mean "a square box, read-only by design". Every rendered checkbox now has a source item, so null can only mean that the snippet and the source disagree. That is the same drift that `resolveSnippetTask` reports, but here the click does nothing and says nothing, on a box that the new CSS shows as clickable. Let `resolveSnippetTask` treat a null locator as drift (report it, return null). Then this check and the `tasks.some(...)` check below can go.
      if (anchor === null || anchor.locator === null) {
        return
      }
      mutate({ notePath, locator: anchor.locator, checked: anchor.checked })
    },
    [notePath, tasks, isPending, mutate, taskService],
  )

  return tasks.some((task) => task.locator !== null) ? handler : undefined
}
