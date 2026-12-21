import { isShallowEqual, noop } from '@ocavue/utils'
import {
  DEFAULT_GRAPH_NAME,
  errorMessage,
  graphNameFromRoot,
  isMobilePlatform,
  WritableStore,
  type ActivityPort,
  type ClockService,
  type GraphSessionService,
  type LoggerService,
  type MobileStorageInfo,
  type MobileStorageKind,
  type MobileStorageService,
  type PlatformFacts,
  type SettingsLoadOutcome,
  type SettingsService,
  type Store,
  type TimerHandle,
  type Unlisten,
} from '@reflect/core'

/**
 * Backoff for the onboarding container resolve. A failed lookup is usually
 * transient, so the iCloud card shows its signed-out state only after these retries.
 */
const ONBOARDING_RESOLVE_RETRY_DELAYS_MS = [2_000, 8_000]

/**
 * The absolute root for a persisted storage kind and graph name, or null when
 * iCloud is unavailable. An iCloud root prefers the named graph, then the first
 * existing graph (a rename on another device keeps the phone working), and only
 * an empty container yields a fresh directory to create.
 */
function storageRoot(
  info: MobileStorageInfo,
  kind: MobileStorageKind,
  graphName: string,
): string | null {
  if (kind === 'local') {
    return info.localRoot
  }
  if (info.icloudDocumentsRoot === null) {
    return null
  }
  const byName = info.icloudGraphRoots.find((root) => graphNameFromRoot(root) === graphName)
  return (
    byName ??
    info.icloudGraphRoots[0] ??
    `${info.icloudDocumentsRoot}/${graphName === '' ? DEFAULT_GRAPH_NAME : graphName}`
  )
}

/**
 * Replaced, never mutated, on every change.
 */
export interface MobileOnboardingState {
  /**
   * The user has not chosen where their notes live yet (Plan 19, step 6), so
   * both fixed roots stay untouched. Always false on desktop.
   */
  readonly needsOnboarding: boolean
  /**
   * The storage roots available to the graph (Plan 21), derived fresh at
   * bootstrap. Never persist these paths: iOS container paths change across
   * restore and update. A fresh install seeds the sandbox root alone while
   * {@link resolving} is true.
   */
  readonly storageInfo: MobileStorageInfo | null
  /**
   * True while the iCloud container resolves, which is slow on a fresh install.
   * It separates "pending" from "signed out", since both have a null `icloudDocumentsRoot`.
   */
  readonly resolving: boolean
  /**
   * The root of the open graph: `'icloud'` for the iCloud Drive container,
   * `'local'` for the app sandbox. Null until a graph is open, and on desktop.
   */
  readonly kind: MobileStorageKind | null
}

/**
 * The mobile graph bootstrap (Plans 19/21). The graph lives in one of two
 * fixed roots (the iCloud Drive container or the sandbox `Documents/`). Only the
 * kind persists; absolute paths are derived fresh every launch.
 */
export interface MobileOnboardingService extends Store<MobileOnboardingState> {
  /**
   * Start the storage resolve early, since it is the slowest IPC on the mobile
   * boot path and depends on nothing else. The next {@link boot} adopts it once.
   * It is a boot hint, not a cache: container paths change across restore and update.
   */
  warm(): void
  /**
   * Run the mobile boot path: a fresh install parks on onboarding (sandbox
   * root seeded instantly, iCloud section pending); an onboarded graph opens
   * from its persisted kind and name. When the settings load failed, it
   * reloads them and runs again the next time the app is focused or visible.
   * Inert on desktop.
   */
  boot(): Unlisten
  /**
   * Open a storage choice and persist the onboarded flag, the storage kind,
   * and for iCloud the graph name. `root` selects a container graph or a fresh
   * directory to create; without it, the kind's default root opens.
   */
  completeOnboarding(kind: MobileStorageKind, root?: string): Promise<void>
}

export interface MobileOnboardingServiceDeps {
  readonly mobileStorage: MobileStorageService
  readonly settings: SettingsService
  /**
   * The session's serialized open, and its 'choosing' state for a boot that opens nothing.
   */
  readonly graphSession: GraphSessionService
  readonly platform: PlatformFacts
  readonly clock: ClockService
  readonly activity: ActivityPort
  readonly logger: LoggerService
}

class MobileOnboardingServiceImpl implements MobileOnboardingService {
  readonly #deps: MobileOnboardingServiceDeps
  readonly #state = new WritableStore<MobileOnboardingState>(
    {
      needsOnboarding: false,
      storageInfo: null,
      resolving: false,
      kind: null,
    },
    isShallowEqual,
  )
  #warmed: Promise<MobileStorageInfo> | null = null

  constructor(deps: MobileOnboardingServiceDeps) {
    this.#deps = deps
  }

  readonly get = this.#state.get

  readonly subscribe = this.#state.subscribe

  /**
   * The taker of the promise handles rejections; the `catch` only silences the
   * unhandled-rejection report when nothing takes it.
   */
  warm(): void {
    if (this.#warmed === null) {
      this.#warmed = this.#deps.mobileStorage.resolve()
      this.#warmed.catch(noop)
    }
  }

  /**
   * The container resolve runs in parallel with the shared app-wide settings
   * load, so nothing on this path waits on work that could overlap.
   */
  boot(): Unlisten {
    const {
      mobileStorage,
      settings: settingsService,
      graphSession,
      platform,
      clock,
      activity,
      logger,
    } = this.#deps
    if (!isMobilePlatform(platform.appPlatform)) {
      return noop
    }
    let active = true
    let retryTimer: TimerHandle | undefined
    let removeSettingsRetry: Unlisten | undefined
    // Each consumer below attaches its own handlers; this `catch` only
    // silences the paths that never do.
    const storagePromise = this.#takeWarm() ?? mobileStorage.resolve()
    storagePromise.catch(noop)
    // The early resolve can hit a transient failure, so one fresh retry follows it.
    const resolveStorageInBackground = (): void => {
      void storagePromise
        .catch(() => mobileStorage.resolve())
        .then(
          (storage) => {
            if (active) {
              this.#setState({ storageInfo: storage })
            }
          },
          (err) => {
            logger.error('mobile storage resolution failed:', errorMessage(err))
          },
        )
    }
    const retrySettingsOnReturn = (): void => {
      const retry = (): void => {
        removeSettingsRetry?.()
        removeSettingsRetry = undefined
        if (active) {
          run(() => settingsService.reload())
        }
      }
      const removeFocus = activity.subscribeFocus(retry)
      const removeVisible = activity.subscribeVisible(retry)
      removeSettingsRetry = () => {
        removeFocus()
        removeVisible()
      }
    }
    const run = (loadSettings: () => Promise<SettingsLoadOutcome>): void => {
      void (async () => {
        try {
          if ((await loadSettings()) === 'failed') {
            if (active) {
              graphSession.park('Couldn’t load your settings.')
              retrySettingsOnReturn()
            }
            return
          }
          const settings = settingsService.get()
          if (!active) {
            return
          }
          // A fresh install defers the open until the user chooses (Plan 19,
          // step 6): opening now would seed a root they may not want.
          if (settings.mobileOnboarded !== true) {
            // The sandbox root resolves fast and unlocks the on-device choice;
            // the iCloud section stays pending until the container resolves.
            this.#setState({ needsOnboarding: true, resolving: true })
            graphSession.park(null)
            void mobileStorage.resolveLocal().then(
              (localRoot) => {
                if (active) {
                  this.#setState({
                    storageInfo: this.#state.get().storageInfo ?? {
                      localRoot,
                      icloudDocumentsRoot: null,
                      icloudGraphRoots: [],
                    },
                  })
                }
              },
              // Non-fatal: the full resolve below carries the local root too.
              noop,
            )
            const resolveWithRetries = (
              attempt: number,
              pending: Promise<MobileStorageInfo>,
            ): void => {
              void pending.then(
                (storage) => {
                  if (active) {
                    this.#setState({ storageInfo: storage, resolving: false })
                  }
                },
                (err) => {
                  logger.error('mobile storage resolution failed:', errorMessage(err))
                  if (!active) {
                    return
                  }
                  const delay = ONBOARDING_RESOLVE_RETRY_DELAYS_MS[attempt]
                  if (delay === undefined) {
                    this.#setState({ resolving: false })
                    return
                  }
                  retryTimer = clock.setTimeout(() => {
                    if (active) {
                      resolveWithRetries(attempt + 1, mobileStorage.resolve())
                    }
                  }, delay)
                },
              )
            }
            resolveWithRetries(0, storagePromise)
            return
          }
          const kind = settings.mobileStorage
          if (kind === 'local') {
            // The sandbox graph needs no container, so the full storage info
            // resolves in the background.
            const localRoot = await mobileStorage.resolveLocal()
            if (!active) {
              return
            }
            resolveStorageInBackground()
            this.#setState({ kind: 'local' })
            await graphSession.openRecent(localRoot)
            return
          }
          const storage = await storagePromise.catch(() => mobileStorage.resolve())
          if (!active) {
            return
          }
          this.#setState({ storageInfo: storage })
          const root = storageRoot(storage, kind, settings.mobileGraphName)
          if (root === null) {
            // The graph lives in iCloud but iCloud is unavailable. Opening the
            // empty local root would silently start a second graph.
            graphSession.park(
              'Your notes are stored in iCloud Drive, but iCloud isn’t available on this device. Sign in to iCloud in Settings, then reopen Reflect.',
            )
            return
          }
          this.#setState({ kind })
          await graphSession.openRecent(root)
        } catch (err) {
          if (active) {
            graphSession.park(errorMessage(err))
          }
        }
      })()
    }
    run(() => settingsService.whenLoaded())
    return () => {
      active = false
      removeSettingsRetry?.()
      if (retryTimer !== undefined) {
        clock.clearTimeout(retryTimer)
      }
    }
  }

  async completeOnboarding(kind: MobileStorageKind, chosenRoot?: string): Promise<void> {
    const { mobileStorage, settings: settingsService, graphSession } = this.#deps
    const storageInfo = this.#state.get().storageInfo
    const root = chosenRoot ?? (storageInfo === null ? null : storageRoot(storageInfo, kind, ''))
    if (root === null) {
      throw new Error(
        kind === 'icloud'
          ? 'iCloud Drive isn’t available on this device.'
          : 'No graph folder available.',
      )
    }
    const shouldCreateIcloudRoot =
      kind === 'icloud' && storageInfo?.icloudGraphRoots.includes(root) !== true
    if (shouldCreateIcloudRoot) {
      await mobileStorage.createGraph(root)
    }
    // The onboarding gate stays up during the open, so the shell never flashes.
    // A failure throws and keeps the user on onboarding, where re-choosing retries.
    const opened = await graphSession.openRecent(root)
    if (!opened) {
      throw new Error('Couldn’t open your notes — please try again.')
    }
    this.#setState({ kind, needsOnboarding: false })
    // Persist only after the open succeeds, and only after hydration: after a
    // failed load the update stays session-only and the next launch re-onboards.
    await settingsService.whenLoaded()
    settingsService.update({
      mobileOnboarded: true,
      mobileStorage: kind,
      // By name, never by path: container paths change across restore and update.
      mobileGraphName: kind === 'icloud' ? graphNameFromRoot(root) : '',
    })
  }

  #setState(patch: Partial<MobileOnboardingState>): void {
    this.#state.set({ ...this.#state.get(), ...patch })
  }

  #takeWarm(): Promise<MobileStorageInfo> | null {
    const pending = this.#warmed
    this.#warmed = null
    return pending
  }
}

export function createMobileOnboardingService(
  deps: MobileOnboardingServiceDeps,
): MobileOnboardingService {
  return new MobileOnboardingServiceImpl(deps)
}
