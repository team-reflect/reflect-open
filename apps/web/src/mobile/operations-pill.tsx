import type { ReactElement } from 'react'
import { isShallowEqual } from '@ocavue/utils'
import type { Operation } from '@reflect/core'
import { useSelector } from '@/lib/use-store.ts'
import { cn } from '@/lib/utils.ts'
import { useAppServices } from '@/services/services-provider.tsx'

function selectAttention(operations: readonly Operation[]): Operation[] {
  return operations.filter((operation) => operation.status !== 'running')
}

/**
 * Failed and warning background operations as tappable pills: the mobile face
 * of the {@link startOperation} store, which desktop mirrors into its toaster.
 * They explain a failed write (a task toggle refused by the stale-index guard,
 * a busy note) that rolls the optimistic UI back. The store lingers and
 * expires failures; a tap dismisses early. Running operations stay invisible.
 */
export function MobileOperationsPills(): ReactElement | null {
  const { operations } = useAppServices()
  const attention = useSelector(operations, selectAttention, isShallowEqual)

  if (attention.length === 0) {
    return null
  }

  return (
    <>
      {attention.map((operation) => (
        <button
          key={operation.id}
          type="button"
          role={operation.status === 'failed' ? 'alert' : 'status'}
          onClick={() => operations.dismiss(operation.id)}
          className="pointer-events-auto flex max-w-[85vw] items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium shadow-sm"
        >
          <span
            aria-hidden
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              operation.status === 'failed' ? 'bg-red-500' : 'bg-amber-500',
            )}
          />
          <span className="truncate">
            {operation.label}
            {operation.message !== null ? (
              <span className="font-normal text-text-muted"> — {operation.message}</span>
            ) : null}
          </span>
        </button>
      ))}
    </>
  )
}
