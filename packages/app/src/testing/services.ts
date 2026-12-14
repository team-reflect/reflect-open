import type { CoreServices } from '@reflect/core'
import type { TestActivityPort } from '@reflect/core/testing'
import type { OperationsService } from '../app/operations-service.ts'
import { createThemeService } from '../settings/theme-service.ts'
import { createTestDialogService, type TestDialogService } from './dialog.ts'
import {
  createTestMobileOnboardingService,
  type TestMobileOnboardingService,
} from './mobile-onboarding.ts'
import { createTestWindowsHost, type TestWindowsHost } from './window.ts'
import { createAppServices, type AppHost, type AppServices } from '../create-app-services.ts'
import { createTestClipboardService, type TestClipboardService } from './clipboard.ts'
import { createTestAppMenuHost } from './app-menu.ts'
import { createTestContextMenuService, type TestContextMenuService } from './context-menu.ts'
import { createTestOpenerService, type TestOpenerService } from './opener.ts'
import { createLinkNavigationService } from '../navigation/link-navigation-service.ts'
import { createNoteVisitService } from '../navigation/note-visit-service.ts'
import { createTestNavigationService, type TestNavigationService } from './navigation.ts'
import { createTestLifecycleService, type TestLifecycleService } from './lifecycle.ts'
import { createTestOperationsService } from './operations.ts'
import { createTestUpdaterAdapter } from './update.ts'
import {
  createTestSystemPreferencesService,
  type TestSystemPreferencesService,
} from './system-preferences.ts'
import { noop } from '@ocavue/utils'

/**
 * {@link AppServices} where each service with a test double is that double.
 */
export type TestAppServices = Omit<
  AppServices,
  | 'navigation'
  | 'clipboard'
  | 'opener'
  | 'lifecycle'
  | 'dialog'
  | 'mobileOnboarding'
  | 'systemPreferences'
  | 'contextMenu'
> & {
  /**
   * The native windows under {@link AppServices.window} and the note windows.
   */
  readonly windowsHost: TestWindowsHost
  readonly dialog: TestDialogService
  readonly systemPreferences: TestSystemPreferencesService
  readonly mobileOnboarding: TestMobileOnboardingService
  readonly clipboard: TestClipboardService
  readonly opener: TestOpenerService
  readonly navigation: TestNavigationService
  readonly lifecycle: TestLifecycleService
  readonly contextMenu: TestContextMenuService
}

/**
 * A host of silent doubles. `overrides` replace fields of the result.

 */
export function createTestAppHost(overrides: Partial<AppHost> = {}): AppHost {
  const dialog = createTestDialogService()
  return {
    windows: createTestWindowsHost(),
    dialog: () => dialog,
    lifecycle: createTestLifecycleService(),
    operations: createTestOperationsService(),
    clipboard: createTestClipboardService(),
    opener: { openUrl: noop, revealItemInDir: noop },
    ...overrides,
  }
}

/**
 * The app layer over test core services. `core` is the core services a test built
 * (and observes), shared with the app layer; their `progress` port, when
 * there is one, is the app's operations list. `windowsHost` defaults to a
 * host with note windows. `overrides` replace fields of the result and reach
 * the app services built over them.
 */
export function createTestAppServices(
  core: CoreServices & {
    readonly progress?: OperationsService
  },
  overrides: Partial<AppServices> & { readonly windowsHost?: TestWindowsHost } = {},
): TestAppServices {
  const operations = overrides.operations ?? core.progress ?? createTestOperationsService()
  const windowsHost = overrides.windowsHost ?? createTestWindowsHost()
  const dialog = overrides.dialog ?? createTestDialogService()
  const systemPreferences = overrides.systemPreferences ?? createTestSystemPreferencesService()
  const clipboard = overrides.clipboard ?? createTestClipboardService()
  const opener = overrides.opener ?? createTestOpenerService({ logger: core.logger })
  const navigation = overrides.navigation ?? createTestNavigationService()
  // Over the core's test activity port, so one emit reaches both layers.
  const activity = (core as { activity?: TestActivityPort }).activity
  const lifecycle = overrides.lifecycle ?? createTestLifecycleService({ activity })
  const contextMenu = overrides.contextMenu ?? createTestContextMenuService()
  const app = createAppServices(core, {
    ...createTestAppHost({
      windows: windowsHost,
      dialog: () => dialog,
      operations,
      clipboard,
      lifecycle,
    }),
    updater: createTestUpdaterAdapter(),
    appMenuHost: createTestAppMenuHost(),
    contextMenu: () => contextMenu,
  })
  const deepLinkRouter = overrides.deepLinkRouter ?? app.deepLinkRouter
  const mobileOnboarding =
    overrides.mobileOnboarding ??
    createTestMobileOnboardingService({
      mobileStorage: core.mobileStorage,
      settings: core.settings,
      graphSession: core.graphSession,
      platform: core.platform,
      clock: core.clock,
      activity: lifecycle,
      logger: core.logger,
    })
  // Over the test navigation, which replaces the one `createAppServices` built.
  const noteVisits =
    overrides.noteVisits ??
    createNoteVisitService({
      navigation,
      graphSession: core.graphSession,
      ipc: core.ipc,
      clock: core.clock,
      logger: core.logger,
    })
  const linkNavigation =
    overrides.linkNavigation ??
    createLinkNavigationService({
      noteLinkResolver: core.noteLinkResolver,
      noteCreation: core.noteCreation,
      wikiResolver: core.wikiResolver,
      window: overrides.window ?? app.window,
      noteWindows: app.noteWindows,
      opener,
      deepLinkRouter,
      navigation,
      attachments: core.attachments,
      operations,
      logger: core.logger,
      graphSession: core.graphSession,
    })
  return {
    ...app,
    theme: createThemeService({
      settings: core.settings,
      storage: core.storage,
      systemPreferences,
    }),
    ...overrides,
    windowsHost,
    dialog,
    systemPreferences,
    mobileOnboarding,
    clipboard,
    opener,
    lifecycle,
    navigation,
    noteVisits,
    deepLinkRouter,
    linkNavigation,
    contextMenu,
  } as TestAppServices
}
