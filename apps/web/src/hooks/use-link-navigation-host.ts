import { useMemo } from 'react'
import type { LinkNavigationHost } from '@reflect/app'
import { useLinkIntentGuard } from '@/lib/windows/use-link-intent-guard.ts'
import { useRouterActions } from '@/routing/router.tsx'

/**
 * What the calling component gives a link activation of `LinkNavigationService`:
 * the router's `navigate`, and the shared staleness guard
 * ({@link useLinkIntentGuard}).
 */
export function useLinkNavigationHost(): LinkNavigationHost {
  const { navigate } = useRouterActions()
  const beginIntent = useLinkIntentGuard()
  return useMemo(() => ({ navigate, beginIntent }), [beginIntent, navigate])
}
