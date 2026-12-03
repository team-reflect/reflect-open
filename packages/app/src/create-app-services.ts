import {
  combineStores,
  isMobilePlatform,
  WritableStore,
  type CoreServices,
  type Store,
} from '@reflect/core'
import type { ClipboardService } from './app/clipboard-service.ts'
import {
  createOpenerService,
  type OpenerService,
  type OpenerTransport,
} from './app/opener-service.ts'
import { createCommandService, type CommandService } from './commands/command-service.ts'
import { createKeymapService, type KeymapService } from './commands/keymap-service.ts'
import {
  createAppMenuService,
  type AppMenuHost,
  type AppMenuService,
} from './commands/app-menu-service.ts'
import {
  createUnsupportedContextMenuService,
  type ContextMenuService,
} from './commands/context-menu-service.ts'
import {
  createPaletteSearchService,
  type PaletteSearchService,
} from './search/palette-search-service.ts'
import {
  createDisabledExceptionTelemetry,
  type ExceptionTelemetryService,
} from './app/exception-telemetry-service.ts'
import {
  createUpdateService,
  type UpdaterAdapter,
  type UpdateService,
} from './app/update-service.ts'
import { createThemeService, type ThemeService } from './settings/theme-service.ts'
import { createKeyboardService, type KeyboardService } from './mobile/keyboard-service.ts'
import {
  createNativeChromeService,
  type NativeChromeHost,
  type NativeChromeService,
} from './mobile/native-chrome-service.ts'
import { createShareService, type ShareService } from './mobile/share-service.ts'
import {
  createAutocompleteSuggestionService,
  type AutocompleteSuggestionService,
} from './search/autocomplete-suggestion-service.ts'
import {
  createCalendarEventsService,
  type CalendarEventsService,
} from './calendar/calendar-events-service.ts'
import { createDeepLinkRouter, type DeepLinkRouter } from './navigation/deep-link-router.ts'
import type { OperationsService } from './app/operations-service.ts'
import {
  createLinkNavigationService,
  type LinkNavigationService,
} from './navigation/link-navigation-service.ts'
import { createNavigationService, type NavigationService } from './navigation/navigation-service.ts'
import { createNoteVisitService, type NoteVisitService } from './navigation/note-visit-service.ts'
import type { AppLifecycleService } from './app/lifecycle-service.ts'
import { createQuitPolicyService, type QuitPolicyService } from './app/quit-policy-service.ts'
import type { WindowService } from './app/window-service.ts'
import type { DialogService } from './app/dialog-service.ts'
import {
  createSystemPreferencesService,
  type PlatformMedia,
  type SystemPreferencesService,
} from './app/system-preferences-service.ts'
import {
  createMobileOnboardingService,
  type MobileOnboardingService,
} from './graph/mobile-onboarding-service.ts'
import { createGraphBootService, type GraphBootService } from './graph/graph-boot-service.ts'
import { createReviewService, type ReviewService } from './review/review-service.ts'
import { WHATS_NEW } from './whats-new/whats-new-content.ts'
import { createWhatsNewService, type WhatsNewService } from './whats-new/whats-new-service.ts'

/**
 * What the host supplies to the app layer: the window, lifecycle, storage,
 * updater, menu and deep-link primitives of one webview.
 */
export interface AppHost {
  /**
   * The window service the host built before the core services, which read its role.
   */
  readonly window: WindowService
  /**
   * Native open panels.
   */
  readonly dialog: DialogService
  /**
   * The media queries behind the reduced-motion and color-scheme signals;
   * defaults to the global `matchMedia`.
   */
  readonly media?: PlatformMedia
  /**
   * The lifecycle service the host built before the core services, which follow it as their activity port.
   */
  readonly lifecycle: AppLifecycleService
  /**
   * The app-wide list of visible background operations.
   */
  readonly operations: OperationsService
  /**
   * The system clipboard.
   */
  readonly clipboard: ClipboardService
  /**
   * The native operations behind the opener service.
   */
  readonly opener: OpenerTransport
  /**
   * Defaults to telemetry that reports nothing.
   */
  readonly exceptionTelemetry?: ExceptionTelemetryService
  /**
   * The native updater; without one, updates are unsupported.
   */
  readonly updater?: UpdaterAdapter
  /**
   * The native application menu; without one, the app has none.
   */
  readonly appMenuHost?: AppMenuHost
  /**
   * Without one, opening a context menu rejects.
   */
  readonly contextMenu?: ContextMenuService
  /**
   * The shell that draws the mobile chrome natively; without one, the web
   * draws it.
   */
  readonly nativeChrome?: NativeChromeHost | undefined
}

/**
 * The app-layer services of one webview, built over the core services.
 */
export interface AppServices {
  /**
   * Facts about this webview's window and the actions that span windows.
   */
  readonly window: WindowService
  /**
   * Native open panels.
   */
  readonly dialog: DialogService
  /**
   * The webview's reduced-motion and color-scheme preferences.
   */
  readonly systemPreferences: SystemPreferencesService
  /**
   * The window-aware graph flows: the boot path, the folder picker, and the
   * opens and closes that end the session note windows adopted.
   */
  readonly graphBoot: GraphBootService
  /**
   * The mobile graph bootstrap into one of two fixed roots, the iCloud Drive container or the app sandbox.
   */
  readonly mobileOnboarding: MobileOnboardingService
  /**
   * The system clipboard.
   */
  readonly clipboard: ClipboardService
  /**
   * Hands URLs and paths to the operating system.
   */
  readonly opener: OpenerService
  /**
   * The central keymap registry that rejects duplicate shortcut bindings.
   */
  readonly keymap: KeymapService
  /**
   * The command registry.
   */
  readonly commands: CommandService
  /**
   * The native macOS application menu.
   */
  readonly appMenu: AppMenuService
  /**
   * Context menus at the pointer.
   */
  readonly contextMenu: ContextMenuService
  /**
   * The command palette's data layer.
   */
  readonly paletteSearch: PaletteSearchService
  /**
   * Exception-only crash reporting.
   */
  readonly exceptionTelemetry: ExceptionTelemetryService
  /**
   * The app theme: the `theme` setting resolved against the system color scheme.
   */
  readonly theme: ThemeService
  /**
   * Checks for, downloads, and installs app updates.
   */
  readonly update: UpdateService
  /**
   * The app-wide list of visible background operations.
   */
  readonly operations: OperationsService
  /**
   * The software keyboard's overlap height, as the UI last measured it.
   */
  readonly keyboard: KeyboardService
  /**
   * Whether the shell draws the mobile chrome, and the messages to and from it.
   */
  readonly nativeChrome: NativeChromeService
  /**
   * Shares a note through the OS share sheet.
   */
  readonly share: ShareService
  /**
   * The editor's `[[` and `#` menus.
   */
  readonly autocompleteSuggestions: AutocompleteSuggestionService
  /**
   * The calendar events behind the daily note's events panel, fetched live.
   */
  readonly calendarEvents: CalendarEventsService
  /**
   * The webview's navigation history; a note window has its own webview, hence its own.
   */
  readonly navigation: NavigationService
  /**
   * The notes this device opened. The router tracks its arrivals.
   */
  readonly noteVisits: NoteVisitService
  /**
   * Turns the `reflect://` URLs of this webview into navigations.
   */
  readonly deepLinkRouter: DeepLinkRouter
  /**
   * Turns an activated link into a navigation, a new window, or a refusal.
   */
  readonly linkNavigation: LinkNavigationService
  /**
   * Application lifecycle signals and the shell's quit and background-task handshakes.
   */
  readonly lifecycle: AppLifecycleService
  /**
   * When the app lands its dirty state: on quit and window close, or on moving to the background.
   */
  readonly quitPolicy: QuitPolicyService
  /**
   * The What's New page shown once per app version after an update.
   */
  readonly whatsNew: WhatsNewService
  /**
   * The App Store review request on iOS, and the rate and feedback links.
   */
  readonly review: ReviewService
}

/**
 * Build the app layer once per webview.
 */
export function createAppServices(core: CoreServices, host: AppHost): AppServices {
  const systemPreferences = createSystemPreferencesService({ media: host.media })
  const commands = createCommandService({
    platform: core.platform,
    logger: core.logger,
  })
  const keymap = createKeymapService({ platform: core.platform })
  const appMenu = createAppMenuService({
    commands,
    window: host.window,
    platform: core.platform,
    ipc: core.ipc,
    logger: core.logger,
    host: host.appMenuHost,
  })
  const navigation = createNavigationService()
  const noteVisits = createNoteVisitService({
    navigation,
    graphSession: core.graphSession,
    ipc: core.ipc,
    clock: core.clock,
    logger: core.logger,
  })
  const paletteSearch = createPaletteSearchService({
    suggestions: core.suggestions,
    search: core.search,
    retrieval: core.retrieval,
    indexQuery: core.indexQuery,
    commands,
    clock: core.clock,
    noteList: core.noteList,
  })
  const opener = createOpenerService({ transport: host.opener, logger: core.logger })
  const deepLinkRouter = createDeepLinkRouter({
    intake: core.deepLinkIntake,
    logger: core.logger,
    graphSession: core.graphSession,
  })
  const linkNavigation = createLinkNavigationService({
    noteLinkResolver: core.noteLinkResolver,
    noteCreation: core.noteCreation,
    wikiResolver: core.wikiResolver,
    window: host.window,
    platform: core.platform,
    opener,
    deepLinkRouter,
    navigation,
    attachments: core.attachments,
    operations: host.operations,
    logger: core.logger,
    graphSession: core.graphSession,
  })
  return {
    window: host.window,
    dialog: host.dialog,
    systemPreferences,
    graphBoot: createGraphBootService({
      graphSession: core.graphSession,
      window: host.window,
      dialog: host.dialog,
      path: core.path,
      platform: core.platform,
      deepLinkRouter,
      logger: core.logger,
    }),
    mobileOnboarding: createMobileOnboardingService({
      mobileStorage: core.mobileStorage,
      settings: core.settings,
      graphSession: core.graphSession,
      platform: core.platform,
      clock: core.clock,
      activity: host.lifecycle,
      logger: core.logger,
    }),
    clipboard: host.clipboard,
    opener,
    commands,
    keymap,
    appMenu,
    contextMenu: host.contextMenu ?? createUnsupportedContextMenuService(),
    paletteSearch,
    exceptionTelemetry: host.exceptionTelemetry ?? createDisabledExceptionTelemetry(),
    theme: createThemeService({
      settings: core.settings,
      storage: core.storage,
      systemPreferences,
    }),
    update: createUpdateService({
      updater: host.updater,
      clock: core.clock,
      logger: core.logger,
      platform: core.platform,
      window: host.window,
      settings: core.settings,
      lifecycle: host.lifecycle,
    }),
    operations: host.operations,
    keyboard: createKeyboardService(),
    nativeChrome: createNativeChromeService({ host: host.nativeChrome, clock: core.clock }),
    share: createShareService({ noteSessions: core.noteSessions }),
    autocompleteSuggestions: createAutocompleteSuggestionService({
      suggestions: core.suggestions,
      noteCreation: core.noteCreation,
      contacts: core.contacts,
      personNotes: core.personNotes,
      settings: core.settings,
      today: core.today,
      operations: host.operations,
      logger: core.logger,
      graphSession: core.graphSession,
    }),
    calendarEvents: createCalendarEventsService({
      calendar: core.calendar,
      settings: core.settings,
      platform: core.platform,
      lifecycle: host.lifecycle,
      logger: core.logger,
    }),
    navigation,
    noteVisits,
    deepLinkRouter,
    linkNavigation,
    lifecycle: host.lifecycle,
    quitPolicy: createQuitPolicyService({
      lifecycle: host.lifecycle,
      window: host.window,
      platform: core.platform,
      persistenceFlush: core.persistenceFlush,
    }),
    whatsNew: createWhatsNewService({
      storage: core.storage,
      platform: core.platform,
      window: host.window,
      graphSession: core.graphSession,
      blocked: whatsNewBlocked(core),
      content: WHATS_NEW,
      offerFirst: !isMobilePlatform(core.platform.appPlatform),
    }),
    review: createReviewService({
      storage: core.storage,
      clock: core.clock,
      platform: core.platform,
      logger: core.logger,
      opener,
      classicAccess: core.classicAccess,
      mobile: core.mobile,
    }),
  }
}

/**
 * Whether the paywall shows, or may still show because a check behind it is loading.
 */
function whatsNewBlocked(core: CoreServices): Store<boolean> {
  const { mobile } = core
  if (mobile === null) {
    return new WritableStore(false)
  }
  return combineStores(
    [mobile.paywall.gate, mobile.subscription, core.classicAccess, mobile.installClock],
    (phase, active, classic, clock) => {
      return phase !== 'hidden' || active.isLoading || classic.isLoading || clock.isLoading
    },
  )
}
