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
import type { NoteWindowsService } from '../app/note-windows-service.ts'
import type { WindowService } from '../app/window-service.ts'

/**
 * The window-aware graph flows over the core graph session: the boot path,
 * the opens and closes that close the note windows first, and the folder
 * picker.
 */
export interface GraphBootService {
  /**
   * Start the graph: follow the index lifecycle, then run the boot path. The
   * desktop reopens the most recent graph or parks on the chooser, then
   * reveals the main window. Mobile waits for the mobile onboarding to open a
   * graph.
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
  /**
   * The main window.
   */
  readonly window: WindowService
  readonly noteWindows: Pick<NoteWindowsService, 'closeAll'>
  readonly dialog: DialogService
  readonly path: PathService
  readonly platform: PlatformFacts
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

  boot(): Unlisten {
    const { graphSession, window } = this.#deps
    let active = true
    const detach = graphSession.attach()

    if (!this.#isMobile()) {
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
        void window.reveal()
      })()
    }

    return () => {
      active = false
      detach()
    }
  }

  async openRecent(root: string): Promise<boolean> {
    this.#deps.noteWindows.closeAll()
    return await this.#deps.graphSession.openRecent(root)
  }

  async createGraphAt(root: string): Promise<boolean> {
    this.#deps.noteWindows.closeAll()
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
    const { graphSession, noteWindows } = this.#deps
    noteWindows.closeAll()
    await graphSession.close()
    await graphSession.loadRecents({ surfaceErrors: true })
  }

  async forgetRecent(root: string): Promise<void> {
    const { graphSession, noteWindows } = this.#deps
    if (graphSession.get().graph?.root === root) {
      noteWindows.closeAll()
    }
    await graphSession.forgetRecent(root)
  }

  async deleteGraph(): Promise<void> {
    const { graphSession, noteWindows } = this.#deps
    noteWindows.closeAll()
    await graphSession.deleteGraph()
  }
}

export function createGraphBootService(deps: GraphBootServiceDeps): GraphBootService {
  return new GraphBootServiceImpl(deps)
}
