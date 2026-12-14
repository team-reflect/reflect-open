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
  createAllNotesSearchService,
  type AllNotesSearchService,
} from './search/all-notes-search-service.ts'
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
import {
  createDeepLinkRouter,
  createWindowDeepLinkIntake,
  type DeepLinkRouter,
} from './navigation/deep-link-router.ts'
import type { OperationsService } from './app/operations-service.ts'
import {
  createLinkNavigationService,
  type LinkNavigationService,
} from './navigation/link-navigation-service.ts'
import { createNavigationService, type NavigationService } from './navigation/navigation-service.ts'
import { createNoteVisitService, type NoteVisitService } from './navigation/note-visit-service.ts'
import type { AppLifecycleService } from './app/lifecycle-service.ts'
import { createQuitPolicyService, type QuitPolicyService } from './app/quit-policy-service.ts'
import {
  createWindowService,
  MAIN_WINDOW_LABEL,
  type WindowService,
  type WindowsHost,
} from './app/window-service.ts'
import {
  createNoteWindowsService,
  type NoteWindowsService,
  type WindowScopedServices,
} from './app/note-windows-service.ts'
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
 * What the host supplies to the app layer: the native primitives of the app.
 */
export interface AppHost {
  readonly windows: WindowsHost
  /**
   * The dialogs attached to the window `windowLabel`.
   */
  readonly dialog: (windowLabel: string) => DialogService
  /**
   * The media queries behind the reduced-motion and color-scheme signals;
   * defaults to the global `matchMedia`.
   */
  readonly media?: PlatformMedia
  /**
   * The lifecycle service the host built before the core services, which follow it as their activity port.
   */
  readonly lifecycle: AppLifecycleService
  readonly operations: OperationsService
  readonly clipboard: ClipboardService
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
   * The context menus of the window `windowLabel`. Without them, opening a
   * context menu rejects.
   */
  readonly contextMenu?: ((windowLabel: string) => ContextMenuService) | undefined
  /**
   * The shell that draws the mobile chrome natively; without one, the web
   * draws it.
   */
  readonly nativeChrome?: NativeChromeHost | undefined
}

/**
 * The app-layer services of one window, built over the core services. The
 * {@link WindowScopedServices} differ per window; every other service is
 * shared.
 */
export interface AppServices {
  readonly window: WindowService
  readonly noteWindows: NoteWindowsService
  readonly dialog: DialogService
  readonly systemPreferences: SystemPreferencesService
  readonly graphBoot: GraphBootService
  readonly mobileOnboarding: MobileOnboardingService
  readonly clipboard: ClipboardService
  readonly opener: OpenerService
  readonly keymap: KeymapService
  readonly commands: CommandService
  readonly appMenu: AppMenuService
  readonly contextMenu: ContextMenuService
  readonly paletteSearch: PaletteSearchService
  readonly allNotesSearch: AllNotesSearchService
  readonly exceptionTelemetry: ExceptionTelemetryService
  readonly theme: ThemeService
  readonly update: UpdateService
  readonly operations: OperationsService
  readonly keyboard: KeyboardService
  readonly nativeChrome: NativeChromeService
  readonly share: ShareService
  readonly autocompleteSuggestions: AutocompleteSuggestionService
  readonly calendarEvents: CalendarEventsService
  readonly navigation: NavigationService
  readonly noteVisits: NoteVisitService
  readonly deepLinkRouter: DeepLinkRouter
  readonly linkNavigation: LinkNavigationService
  readonly lifecycle: AppLifecycleService
  readonly quitPolicy: QuitPolicyService
  readonly whatsNew: WhatsNewService
  readonly review: ReviewService
}

/**
 * Build the app layer once, as the services of the main window.
 */
export function createAppServices(core: CoreServices, host: AppHost): AppServices {
  const systemPreferences = createSystemPreferencesService({ media: host.media })
  const keymap = createKeymapService({ platform: core.platform })
  const opener = createOpenerService({ transport: host.opener, logger: core.logger })
  const createWindowScopedServices = (
    label: string,
    noteWindows: NoteWindowsService,
  ): WindowScopedServices => {
    const window = createWindowService({ windows: host.windows, label, logger: core.logger })
    const navigation = createNavigationService()
    const deepLinkRouter = createDeepLinkRouter({
      intake:
        label === MAIN_WINDOW_LABEL
          ? core.deepLinkIntake
          : createWindowDeepLinkIntake(core.deepLinkIntake),
      logger: core.logger,
      graphSession: core.graphSession,
    })
    return {
      window,
      dialog: host.dialog(label),
      contextMenu: host.contextMenu?.(label) ?? createUnsupportedContextMenuService(),
      navigation,
      noteVisits: createNoteVisitService({
        navigation,
        graphSession: core.graphSession,
        ipc: core.ipc,
        clock: core.clock,
        logger: core.logger,
      }),
      commands: createCommandService({ platform: core.platform, logger: core.logger }),
      deepLinkRouter,
      linkNavigation: createLinkNavigationService({
        noteLinkResolver: core.noteLinkResolver,
        noteCreation: core.noteCreation,
        wikiResolver: core.wikiResolver,
        window,
        noteWindows,
        opener,
        deepLinkRouter,
        navigation,
        attachments: core.attachments,
        operations: host.operations,
        logger: core.logger,
        graphSession: core.graphSession,
      }),
    }
  }
  const noteWindows = createNoteWindowsService({
    windows: host.windows,
    enabled: !isMobilePlatform(core.platform.appPlatform) && !core.platform.surface.mobileApp,
    createWindowServices: createWindowScopedServices,
  })
  const {
    window,
    dialog,
    contextMenu,
    navigation,
    noteVisits,
    commands,
    deepLinkRouter,
    linkNavigation,
  } = noteWindows.main
  const appMenu = createAppMenuService({
    noteWindows,
    windows: host.windows,
    platform: core.platform,
    ipc: core.ipc,
    logger: core.logger,
    host: host.appMenuHost,
  })
  const paletteSearch = createPaletteSearchService({
    suggestions: core.suggestions,
    search: core.search,
    retrieval: core.retrieval,
    indexQuery: core.indexQuery,
    commands,
  })
  const allNotesSearch = createAllNotesSearchService({
    search: core.search,
    retrieval: core.retrieval,
    indexQuery: core.indexQuery,
    clock: core.clock,
  })
  return {
    window,
    noteWindows,
    dialog,
    systemPreferences,
    graphBoot: createGraphBootService({
      graphSession: core.graphSession,
      window,
      noteWindows,
      dialog,
      path: core.path,
      platform: core.platform,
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
    contextMenu,
    paletteSearch,
    allNotesSearch,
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
      window,
      platform: core.platform,
      persistenceFlush: core.persistenceFlush,
    }),
    whatsNew: createWhatsNewService({
      storage: core.storage,
      platform: core.platform,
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
