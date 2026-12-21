import { createContext, use, useEffect, useMemo, type ReactNode } from 'react'
import type { GraphBootService } from '@reflect/app'
import type {
  AppPlatform,
  GraphInfo,
  GraphServices,
  GraphSession,
  GraphSessionState,
  GraphStatus,
  IndexLifecycleProgress,
  RecentGraph,
} from '@reflect/core'
import { useSelector } from '@/lib/use-store.ts'
import {
  GraphServicesProvider,
  useAppServices,
  useCoreServices,
} from '@/services/services-provider.tsx'

/**
 * The graph context surface: the graph actions and the platform. All of them
 * are stable; read the session state through the slice hooks below.
 */
type GraphContextValue = Pick<
  GraphBootService,
  'pickAndOpen' | 'chooseGraph' | 'openRecent' | 'deleteGraph'
> & {
  createAt: GraphBootService['createGraphAt']
  forget: GraphBootService['forgetRecent']
  /**
   * Which UI family the shell was built for, fixed at boot.
   */
  platform: AppPlatform
}

type State = GraphSessionState<GraphServices>

function selectStatus(state: State): GraphStatus {
  return state.status
}

function selectGraph(state: State): GraphInfo | null {
  return state.graph
}

function selectIndexGeneration(state: State): number | null {
  return state.indexGeneration
}

function selectReconciling(progress: IndexLifecycleProgress): boolean {
  return progress === 'reconciling'
}

function selectError(state: State): string | null {
  return state.error
}

function selectRecents(state: State): RecentGraph[] {
  return state.recents
}

function selectSession(state: State): GraphSession | null {
  return state.session
}

function selectServices(state: State): GraphServices | null {
  return state.services
}

const GraphContext = createContext<GraphContextValue | null>(null)

/**
 * Owns the active graph and starts the boot flows. Desktop reopens the most
 * recent graph or shows the chooser. Mobile has no chooser: the graph lives in
 * the iCloud Drive container or the app sandbox `Documents/`, and only that
 * kind is persisted. iOS container paths change across restore and update, so
 * the absolute root is derived fresh on every launch.
 */
export function GraphProvider({
  children,
  platform = 'desktop',
}: {
  children: ReactNode
  platform?: AppPlatform | undefined
}) {
  const { graphSession: session, noteSessions } = useCoreServices()
  const { graphBoot, mobileOnboarding, whatsNew } = useAppServices()
  const services = useSelector(session, selectServices)

  // Ahead of the boot effects, so What's New sees whether this launch passes
  // through the chooser or the onboarding.
  useEffect(() => whatsNew.start(), [whatsNew])

  // Desktop main-window boot reopens the most recent graph or shows the
  // chooser; a secondary note window adopts the main window's graph. Mobile
  // opens through the onboarding service below.
  useEffect(() => graphBoot.boot(), [graphBoot])

  // The mobile bootstrap and onboarding open and park through the session.
  // Inert on desktop.
  useEffect(() => mobileOnboarding.boot(), [mobileOnboarding])

  // Losing window focus is a settle point: every open note flushes, then its
  // pending title rename fires.
  useEffect(() => {
    const controller = new AbortController()
    window.addEventListener('blur', () => void noteSessions.flushAll(), {
      signal: controller.signal,
    })
    return () => controller.abort()
  }, [noteSessions])

  const value = useMemo<GraphContextValue>(
    () => ({
      pickAndOpen: () => graphBoot.pickAndOpen(),
      chooseGraph: () => graphBoot.chooseGraph(),
      openRecent: (root) => graphBoot.openRecent(root),
      deleteGraph: () => graphBoot.deleteGraph(),
      createAt: (root) => graphBoot.createGraphAt(root),
      forget: (root) => graphBoot.forgetRecent(root),
      platform,
    }),
    [graphBoot, platform],
  )

  return (
    <GraphContext value={value}>
      <GraphServicesProvider services={services}>{children}</GraphServicesProvider>
    </GraphContext>
  )
}

export function useGraphActions(): GraphContextValue {
  const context = use(GraphContext)
  if (!context) {
    throw new Error('useGraphActions must be used within a GraphProvider')
  }
  return context
}

function useGraphSelector<T>(selector: (state: State) => T): T {
  const { graphSession } = useCoreServices()
  return useSelector(graphSession, selector)
}

export function useGraphStatus(): GraphStatus {
  return useGraphSelector(selectStatus)
}

export function useGraphInfo(): GraphInfo | null {
  return useGraphSelector(selectGraph)
}

export function useIndexGeneration(): number | null {
  return useGraphSelector(selectIndexGeneration)
}

export function useGraphIndexing(): boolean {
  const { indexLifecycle } = useCoreServices()
  return useSelector(indexLifecycle.progress, selectReconciling)
}

export function useGraphError(): string | null {
  return useGraphSelector(selectError)
}

export function useGraphRecents(): RecentGraph[] {
  return useGraphSelector(selectRecents)
}

/**
 * The open graph as one object, or `null` while none is open.
 */
export function useGraphSession(): GraphSession | null {
  return useGraphSelector(selectSession)
}
