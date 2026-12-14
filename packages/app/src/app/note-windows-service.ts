import { WritableStore, type Store } from '@reflect/core'
import type { CommandService } from '../commands/command-service.ts'
import type { ContextMenuService } from '../commands/context-menu-service.ts'
import type { DialogService } from './dialog-service.ts'
import { initialRouteForDeepLink } from '../navigation/deep-link-route.ts'
import type { DeepLinkRouter } from '../navigation/deep-link-router.ts'
import type { LinkNavigationService } from '../navigation/link-navigation-service.ts'
import type { NavigationService } from '../navigation/navigation-service.ts'
import type { NoteVisitService } from '../navigation/note-visit-service.ts'
import type { Route } from '../navigation/route.ts'
import { MAIN_WINDOW_LABEL, type WindowService, type WindowsHost } from './window-service.ts'

/**
 * The services bound to one window's navigation and commands.
 */
export interface WindowScopedServices {
  readonly window: WindowService
  readonly dialog: DialogService
  readonly contextMenu: ContextMenuService
  readonly navigation: NavigationService
  readonly noteVisits: NoteVisitService
  readonly commands: CommandService
  readonly deepLinkRouter: DeepLinkRouter
  readonly linkNavigation: LinkNavigationService
}

/**
 * An open note window.
 */
export interface NoteWindow {
  readonly label: string
  /**
   * The `reflect://` link the window opened on.
   */
  readonly deepLink: string
  /**
   * The route the window's history starts on.
   */
  readonly initialRoute: Route
  readonly services: WindowScopedServices
}

/**
 * The main window and the open note windows. Every window lives in this
 * JavaScript heap: a note window is a native window that the main window
 * renders into. The store holds the open note windows, oldest first.
 */
export interface NoteWindowsService extends Store<readonly NoteWindow[]> {
  readonly main: WindowScopedServices
  /**
   * True when the host can open note windows.
   */
  isSupported(): boolean
  /**
   * Open a note window on a `reflect://` link, or focus the window last
   * opened for that link and navigate it there again. The window `from`
   * never navigates itself: from it, the link opens another window. False
   * when the host has no note windows.
   */
  open(deepLink: string, from: string): boolean
  /**
   * Forget a note window. Its UI unmounts and closes the native window.
   */
  close(label: string): void
  closeAll(): void
  /**
   * The services of the window `label`, or `null` when it is not open.
   */
  servicesFor(label: string): WindowScopedServices | null
}

export interface NoteWindowsServiceDeps {
  readonly windows: WindowsHost
  /**
   * False on surfaces that never open note windows (the mobile app).
   */
  readonly enabled: boolean
  readonly createWindowServices: (
    label: string,
    noteWindows: NoteWindowsService,
  ) => WindowScopedServices
}

class NoteWindowsServiceImpl implements NoteWindowsService {
  readonly #deps: NoteWindowsServiceDeps
  readonly #store = new WritableStore<readonly NoteWindow[]>([])
  /**
   * Deep link to the label of the window last opened for it.
   */
  readonly #preferred = new Map<string, string>()
  #nextId = 1

  readonly main: WindowScopedServices

  constructor(deps: NoteWindowsServiceDeps) {
    this.#deps = deps
    this.main = deps.createWindowServices(MAIN_WINDOW_LABEL, this)
  }

  readonly get = (): readonly NoteWindow[] => this.#store.get()

  readonly subscribe = (listener: () => void): (() => void) => this.#store.subscribe(listener)

  isSupported(): boolean {
    return this.#deps.enabled && this.#deps.windows.multiWindow
  }

  open(deepLink: string, from: string): boolean {
    if (!this.isSupported()) {
      return false
    }
    const preferred = this.#preferred.get(deepLink)
    const existing = this.get().find((window) => window.label === preferred)
    if (existing !== undefined && existing.label !== from) {
      existing.services.deepLinkRouter.dispatch(deepLink)
      void existing.services.window.focus()
      return true
    }
    const label = `note-${this.#nextId}`
    this.#nextId += 1
    const services = this.#deps.createWindowServices(label, this)
    const initialRoute = initialRouteForDeepLink(deepLink)
    if (initialRoute === null) {
      services.deepLinkRouter.dispatch(deepLink)
    }
    this.#preferred.set(deepLink, label)
    this.#store.set([
      ...this.get(),
      { label, deepLink, initialRoute: initialRoute ?? { kind: 'today' }, services },
    ])
    return true
  }

  close(label: string): void {
    const windows = this.get()
    if (!windows.some((window) => window.label === label)) {
      return
    }
    for (const [link, preferred] of this.#preferred) {
      if (preferred === label) {
        this.#preferred.delete(link)
      }
    }
    this.#store.set(windows.filter((window) => window.label !== label))
  }

  closeAll(): void {
    this.#preferred.clear()
    if (this.get().length > 0) {
      this.#store.set([])
    }
  }

  servicesFor(label: string): WindowScopedServices | null {
    if (label === MAIN_WINDOW_LABEL) {
      return this.main
    }
    return this.get().find((window) => window.label === label)?.services ?? null
  }
}

export function createNoteWindowsService(deps: NoteWindowsServiceDeps): NoteWindowsService {
  return new NoteWindowsServiceImpl(deps)
}
