import { useCallback, useEffect, useRef } from 'react'
import { useAppServices } from '@/services/services-provider.tsx'

/**
 * Starts one link activation; the returned probe answers "did it go stale?".
 */
export type BeginLinkIntent = () => () => boolean

/**
 * The staleness guard for a deferred link action, such as a declined
 * new-window open falling back in-window or a wiki resolution navigating after
 * its index round trip. An activation is stale once its host component
 * unmounted or the service's intent probe says so.
 *
 * Callers begin the intent synchronously in the activation handler — even for
 * plain clicks, so a new activation supersedes older pending ones — and probe
 * staleness after each await before acting on the result.
 */
export function useLinkIntentGuard(): BeginLinkIntent {
  const { linkNavigation } = useAppServices()

  const unmountedRef = useRef(false)
  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true
    }
  }, [])

  return useCallback(() => {
    const isStale = linkNavigation.beginIntent()
    return () => unmountedRef.current || isStale()
  }, [linkNavigation])
}
