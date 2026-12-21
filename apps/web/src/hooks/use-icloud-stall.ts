import { noop, returnFalse } from '@ocavue/utils'
import type { ICloudStallService, Store } from '@reflect/core'
import { useStore } from '@/lib/use-store.ts'
import { useMaybeGraphServices } from '@/services/services-provider.tsx'

const NO_STALL: Store<boolean> = { get: returnFalse, subscribe: () => noop }

/**
 * The open graph's iCloud stall service while it asks for the Keep Downloaded
 * hint, else `null`.
 */
export function useICloudStall(): ICloudStallService | null {
  const stall = useMaybeGraphServices()?.icloudStall ?? null
  return useStore(stall ?? NO_STALL) ? stall : null
}
