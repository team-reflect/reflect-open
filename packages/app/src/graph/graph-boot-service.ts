import {
  errorMessage,
  isMobilePlatform,
  type GraphSessionService,
  type LoggerService,
  type PathService,
  type PlatformFacts,
  type Unlisten,
} from '@reflect/core'
import type { DialogService } from '../app/dialog-service.ts'
import type { WindowService } from '../app/window-service.ts'
import { initialRouteForDeepLink } from '../navigation/deep-link-route.ts'
import type { DeepLinkRouter } from '../navigation/deep-link-router.ts'

/**
 * The window-aware graph flows of this webview over the core graph session:
 * the boot path, the opens and closes that end the session note windows
 * adopted, and the folder picker.
 */
export interface GraphBootService {
  /**
   * Start this webview's graph: follow the index lifecycle, then run the boot
   * path of the window. The desktop main window reopens the most recent graph
   * or parks on the chooser. A note window adopts the main window's sessions
   * and follows its deep links. A mobile window waits for the mobile
   * onboarding to open a graph.
   */
  boot(): Unlisten
  /**
   * Close the note windows, then open a graph by its root path. Resolves
   * true only when it reached 'ready'.
   */
  openRecent(root: string): Promise<boolean>
  /**
   * Close the note windows, then create and open a graph at an app-chosen
   * absolute path. Resolves true only on a confirmed open.
   */
  createGraphAt(root: string): Promise<boolean>
  /**
   * Show the OS folder picker, then open the chosen graph.
   */
  pickAndOpen(): Promise<void>
  /**
   * Close the note windows and the active graph, and show the graph chooser.
   */
  chooseGraph(): Promise<void>
  /**
   * Drop a graph from the recents list; the note windows close first when it is the open one.
   */
  forgetRecent(root: string): Promise<void>
  /**
   * Close the note windows, then move the open graph's directory to the OS
   * trash. Throws when the delete fails.
   */
  deleteGraph(): Promise<void>
}

export interface GraphBootServiceDeps {
  readonly graphSession: GraphSessionService
  readonly window: WindowService
  readonly dialog: DialogService
  readonly path: PathService
  readonly platform: PlatformFacts
  readonly deepLinkRouter: DeepLinkRouter
  readonly logger: LoggerService
}

class GraphBootServiceImpl implements GraphBootService {
  readonly #deps: GraphBootServiceDeps

  constructor(deps: GraphBootServiceDeps) {
    this.#deps = deps
  }

  #isMobile(): boolean {
    return isMobilePlatform(this.#deps.platform.appPlatform)
  }

  /**
   * Runs before anything bumps the graph or index generations, so each note
   * window's close-requested flush lands against the session it adopted.
   */
  async #closeSecondaryWindows(): Promise<void> {
    if (this.#isMobile()) {
      return
    }
    await this.#deps.window.closeSecondaryWindows()
  }

  boot(): Unlisten {
    const { graphSession, window } = this.#deps
    let active = true
    const unlisteners = [graphSession.attach()]

    if (!this.#isMobile() && window.isMainWindow()) {
      // The window stays hidden until the graph opens or the chooser shows,
      // so a fast launch shows no loading screen.
      void (async () => {
        const list = await graphSession.loadRecents({ surfaceErrors: true })
        if (!active) {
          return
        }
        if (list.length > 0) {
          await this.openRecent(list[0]!.root)
        } else {
          graphSession.park(graphSession.get().error)
        }
        void window.revealMainWindow()
      })()
    } else if (!this.#isMobile()) {
      // A note window adopts the main window's session: `graph_open` and
      // `index_open` bump generations and strand the main window's pinned commands.
      void (async () => {
        try {
          const adopted = await window.bootstrap()
          // The shell drains the pending deep link on the read, so this
          // follows it even when the boot was stopped meanwhile.
          const stopLinks = this.#followWindowLinks(adopted.initialDeepLink)
          if (!active) {
            stopLinks()
            return
          }
          unlisteners.push(stopLinks)
          graphSession.adopt(adopted.graph, adopted.indexGeneration)
        } catch (err) {
          if (active) {
            // Off-main, 'choosing' renders as an error screen, never the
            // chooser: choosing here would re-root every other window.
            graphSession.park(errorMessage(err))
          }
        }
      })()
    }

    return () => {
      active = false
      for (const unlisten of unlisteners.splice(0)) {
        unlisten()
      }
    }
  }

  /**
   * Seed the note window's route from its initial deep link, then follow the
   * main window's requests to re-navigate it.
   */
  #followWindowLinks(initialDeepLink: string | null): Unlisten {
    const { window, deepLinkRouter } = this.#deps
    // A path-shaped link seeds the route directly, so the first render is the
    // clicked note. A link that needs the index waits in the intake.
    const seeded = initialRouteForDeepLink(initialDeepLink)
    if (seeded !== null) {
      deepLinkRouter.setInitialWindowRoute(seeded)
    } else if (initialDeepLink !== null) {
      deepLinkRouter.dispatch(initialDeepLink)
    }
    // A repeat ⌘-click on this window's target re-navigates it, because it may
    // have moved elsewhere since it opened.
    return window.subscribeNavigate((url) => {
      deepLinkRouter.dispatch(url)
    })
  }

  async openRecent(root: string): Promise<boolean> {
    if (this.#deps.window.isMainWindow()) {
      await this.#closeSecondaryWindows()
    }
    return await this.#deps.graphSession.openRecent(root)
  }

  async createGraphAt(root: string): Promise<boolean> {
    if (this.#deps.window.isMainWindow()) {
      await this.#closeSecondaryWindows()
    }
    return await this.#deps.graphSession.createGraphAt(root)
  }

  /**
   * On a macOS first run, suggest iCloud Drive, the recommended graph home
   * (Plan 21). A resolution failure falls back to the OS default.
   */
  async #pickerDefaultPath(hasRecents: boolean): Promise<{ defaultPath: string } | null> {
    if (hasRecents || !this.#deps.platform.isMacosDesktop) {
      return null
    }
    try {
      return { defaultPath: await this.#deps.path.icloudDriveRoot() }
    } catch (err) {
      this.#deps.logger.warn('iCloud Drive picker suggestion failed:', errorMessage(err))
      return null
    }
  }

  async pickAndOpen(): Promise<void> {
    const { graphSession, dialog } = this.#deps
    let selected: string | null = null
    try {
      selected = await dialog.pickFolder({
        title: 'Choose a graph folder',
        ...(await this.#pickerDefaultPath(graphSession.get().recents.length > 0)),
      })
    } catch (err) {
      graphSession.reportError(errorMessage(err))
      return
    }
    if (selected) {
      await this.openRecent(selected)
    }
  }

  async chooseGraph(): Promise<void> {
    const { graphSession, window, logger } = this.#deps
    if (!window.isMainWindow()) {
      logger.warn('switching graphs is only available from the main window')
      return
    }
    await this.#closeSecondaryWindows()
    await graphSession.close()
    await graphSession.loadRecents({ surfaceErrors: true })
  }

  async forgetRecent(root: string): Promise<void> {
    const { graphSession } = this.#deps
    if (graphSession.get().graph?.root === root) {
      // Forgetting the active graph ends the session its note windows adopted.
      await this.#closeSecondaryWindows()
    }
    await graphSession.forgetRecent(root)
  }

  async deleteGraph(): Promise<void> {
    const { graphSession, window } = this.#deps
    if (window.isMainWindow() && graphSession.get().graph !== null) {
      await this.#closeSecondaryWindows()
    }
    await graphSession.deleteGraph()
  }
}

export function createGraphBootService(deps: GraphBootServiceDeps): GraphBootService {
  return new GraphBootServiceImpl(deps)
}
