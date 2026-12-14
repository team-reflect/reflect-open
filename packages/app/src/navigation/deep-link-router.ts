import {
  parseDeepLink,
  type DeepLinkIntakeService,
  type DeepLinkResolveOptions,
  type GraphSession,
  type GraphSessionService,
  type LoggerService,
  type Unlisten,
} from '@reflect/core'
import { routeForDeepLinkTarget } from './deep-link-route.ts'
import type { Route } from './route.ts'

/**
 * What acting on a deep link needs from the open graph session.
 */
export interface DeepLinkIo {
  navigate: (route: Route) => void
  /**
   * Show the results for `query`. A search link is an intent, not a place,
   * so it adds no history entry.
   */
  search: (query: string) => void
  /**
   * Whether the graph session or navigation intent changed while the handler
   * awaited; a stale note resolution is dropped, never navigated.
   */
  isStale?: () => boolean
}

/**
 * The open graph session that acts on incoming deep links.
 */
export interface DeepLinkSession {
  navigate: (route: Route) => void
  /**
   * See {@link DeepLinkIo.search}.
   */
  search: (query: string) => void
  /**
   * Start one navigation intent for a link that addresses a place. The
   * returned probe answers whether the intent went stale since.
   */
  beginNavigationIntent: () => () => boolean
}

/**
 * The part of the deep-link intake a {@link DeepLinkRouter} uses.
 */
export type DeepLinkIntake = Pick<DeepLinkIntakeService, 'dispatch' | 'onUrl' | 'resolve'>

/**
 * Turns the URLs of the deep-link intake into navigations of one window.
 */
export interface DeepLinkRouter {
  /**
   * Feed one `reflect://` URL into the intake, as a link clicked inside the app does.
   */
  dispatch(url: string): void
  /**
   * Act on one incoming `reflect://` URL: resolve it through the intake, then
   * navigate to the route of the place or note it names. A place link
   * navigates before the call returns. A capture spools into the graph open
   * when the call starts.
   */
  handle(url: string, io: DeepLinkIo): Promise<void>
  /**
   * Route incoming URLs into `session` until the returned function is called.
   * Only a link that addresses a place begins a navigation intent. The graph
   * open when `serve` is called is the one every URL acts on; a note
   * resolution that outlives it is dropped.
   */
  serve(session: DeepLinkSession): Unlisten
}

export interface DeepLinkRouterDeps {
  readonly intake: DeepLinkIntake
  readonly logger: LoggerService
  readonly graphSession: GraphSessionService
}

class DeepLinkRouterImpl implements DeepLinkRouter {
  readonly #deps: DeepLinkRouterDeps
  constructor(deps: DeepLinkRouterDeps) {
    this.#deps = deps
  }

  dispatch(url: string): void {
    this.#deps.intake.dispatch(url)
  }

  handle(url: string, io: DeepLinkIo): Promise<void> {
    return this.#handleIn(url, io, this.#deps.graphSession.get().session)
  }

  serve(session: DeepLinkSession): Unlisten {
    const { intake, logger, graphSession } = this.#deps
    const { navigate, search } = session
    const graph = graphSession.get().session
    return intake.onUrl((url) => {
      const link = parseDeepLink(url)
      // Capture and rejected URLs do not express a navigation intent, so they
      // must not supersede a note target that is still resolving.
      let io: DeepLinkIo = { navigate, search }
      if (link !== null && link.kind !== 'capture') {
        const intentStale = session.beginNavigationIntent()
        io = { navigate, search, isStale: () => graph?.signal.aborted === true || intentStale() }
      }
      this.#handleIn(url, io, graph).catch((cause: unknown) => {
        logger.error(`deep link failed: ${url}`, cause)
      })
    })
  }

  async #handleIn(url: string, io: DeepLinkIo, session: GraphSession | null): Promise<void> {
    // A place link navigates synchronously, with no round-trip through the intake.
    const link = parseDeepLink(url)
    if (link?.kind === 'navigate') {
      if (link.place.kind === 'search') {
        io.search(link.place.query)
      } else {
        io.navigate(link.place)
      }
      return
    }
    const options: DeepLinkResolveOptions =
      io.isStale === undefined ? { session } : { session, isStale: io.isStale }
    const target = await this.#deps.intake.resolve(url, options)
    const route = routeForDeepLinkTarget(target)
    if (route === null || io.isStale?.() === true) {
      return
    }
    io.navigate(route)
  }
}

export function createDeepLinkRouter(deps: DeepLinkRouterDeps): DeepLinkRouter {
  return new DeepLinkRouterImpl(deps)
}

class WindowDeepLinkIntakeImpl implements DeepLinkIntake {
  readonly #shared: DeepLinkIntake
  readonly #pending: string[] = []
  readonly #listeners = new Set<(url: string) => void>()

  constructor(shared: DeepLinkIntake) {
    this.#shared = shared
  }

  dispatch(url: string): void {
    if (this.#listeners.size === 0) {
      this.#pending.push(url)
      return
    }
    for (const listener of this.#listeners) {
      listener(url)
    }
  }

  onUrl(listener: (url: string) => void): Unlisten {
    const deliver = (url: string): void => {
      listener(url)
    }
    this.#listeners.add(deliver)
    for (const url of this.#pending.splice(0)) {
      deliver(url)
    }
    return () => {
      this.#listeners.delete(deliver)
    }
  }

  resolve(...args: Parameters<DeepLinkIntake['resolve']>): ReturnType<DeepLinkIntake['resolve']> {
    return this.#shared.resolve(...args)
  }
}

/**
 * The intake of a note window: the links dispatched in the window reach only
 * the window, and resolve through the `shared` intake. The first listener
 * receives the links dispatched before it.
 */
export function createWindowDeepLinkIntake(shared: DeepLinkIntake): DeepLinkIntake {
  return new WindowDeepLinkIntakeImpl(shared)
}
