import type { MaybePromise } from '@reflect/utils'
import {
  isMobilePlatform,
  type ClockService,
  type LoggerService,
  type PlatformFacts,
  type SettingsService,
  WritableStore,
  type Store,
  type TimerHandle,
  type Unlisten,
} from '@reflect/core'
import type { AppLifecycleService } from './lifecycle-service.ts'
import type { WindowService } from './window-service.ts'
import { noop } from '@ocavue/utils'

/**
 * The auto-update lifecycle. Where the host installs silently and the user
 * allows it, a found update downloads and installs in the background and
 * lands on `ready`; otherwise it waits on `available` for the user.
 */
export type UpdateState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'upToDate' }
  /**
   * `dismissed`: the user chose "Later" for this version in this run.
   */
  | { phase: 'available'; version: string; dismissed: boolean }
  /**
   * `silent`: the background install started it, not the user.
   */
  | { phase: 'downloading'; version: string; percent: number | null; silent: boolean }
  /**
   * Installed on disk: a restart, or the next launch, runs it.
   */
  | { phase: 'ready'; version: string; dismissed: boolean }
  /**
   * `during` tells surfaces what failed: a check retries by re-checking, a
   * failed install still has its found update and retries by installing.
   */
  | { phase: 'error'; message: string; during: 'check' | 'install' }

/**
 * A download progress event, shaped like the Tauri updater plugin's `DownloadEvent`.
 */
export type UpdateDownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' }

/**
 * An update the release endpoint offers.
 */
export interface AvailableUpdate {
  readonly version: string
  /**
   * Download and verify the update, reporting progress through `onEvent`.
   */
  download(onEvent: (event: UpdateDownloadEvent) => void): Promise<void>
  /**
   * Install the downloaded update. Exits the app where
   * {@link UpdaterAdapter.installQuitsApp} is true.
   */
  install(): Promise<void>
  /**
   * Release the native resource that holds this update.
   */
  close(): Promise<void>
}

/**
 * The native updater and process relaunch behind an {@link UpdateService}.
 */
export interface UpdaterAdapter {
  /**
   * The newer release, or `null` when the app is current.
   */
  check(): Promise<AvailableUpdate | null>
  relaunch(): MaybePromise<void>
  /**
   * Whether an install replaces the app on disk with no prompt and keeps it running.
   */
  canInstallSilently(): Promise<boolean>
  /**
   * Whether an install hands over to an installer and exits the app.
   */
  readonly installQuitsApp: boolean
}

export interface UpdateService extends Store<UpdateState> {
  /**
   * False outside a desktop native shell (browser dev, iOS, Android): hide
   * update UI entirely.
   */
  readonly supported: boolean
  /**
   * Whether found updates can install in the background on this host.
   */
  canInstallSilently(): Promise<boolean>
  /**
   * Begin auto-checking in the main window: once now, then every six hours.
   */
  start(): void
  /**
   * User-initiated check: surfaces "up to date" and failures, unlike auto,
   * and prompts again for a version the user put off.
   */
  checkNow(): MaybePromise<void>
  /**
   * Download and install the found update; progress lands in the state.
   */
  install(): MaybePromise<void>
  /**
   * Flush every window, then relaunch into the installed update.
   */
  restart(): MaybePromise<void>
  /**
   * Retry what failed: an install after a failed install, otherwise a check.
   */
  retryAction(): MaybePromise<void>
  /**
   * Stop prompting for the current version in this run.
   */
  dismiss(): void
  /**
   * Stop auto-checking.
   */
  dispose(): void
}

export interface UpdateServiceDeps {
  /**
   * The native updater, or `undefined` on a host without one: updates are
   * then unsupported.
   */
  readonly updater: UpdaterAdapter | undefined
  readonly clock: ClockService
  readonly logger: LoggerService
  readonly platform: PlatformFacts
  readonly window: WindowService
  readonly settings: SettingsService
  readonly lifecycle: Pick<AppLifecycleService, 'flushWindows'>
}

/**
 * Six hours: frequent enough to catch releases, quiet enough to be free.
 */
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Runs the retry that matches the failure in `service`'s state.
 */
export function retryUpdate(service: UpdateService): MaybePromise<void> {
  const state = service.get()
  return state.phase === 'error' && state.during === 'install'
    ? service.install()
    : service.checkNow()
}

/**
 * Drives the native updater as a subscribable state machine. The Tauri
 * updater verifies every downloaded payload against the minisign pubkey in
 * `tauri.conf.json` before installing: a tampered or unsigned artifact
 * surfaces here as a failed install, never as an installed update.
 *
 * Background work fails silently by design: offline is a normal condition,
 * and the next check retries.
 */
class UpdateServiceImpl implements UpdateService {
  readonly #deps: UpdateServiceDeps & { readonly updater: UpdaterAdapter }
  readonly #state = new WritableStore<UpdateState>({ phase: 'idle' })
  #pendingUpdate: AvailableUpdate | null = null
  #dismissedVersion: string | null = null
  #canInstallSilently: Promise<boolean> | null = null
  #timer: TimerHandle | null = null
  #removeSettingsListener: Unlisten | null = null

  readonly #mainWindow: boolean

  readonly supported: boolean

  constructor(deps: UpdateServiceDeps & { readonly updater: UpdaterAdapter }) {
    this.#deps = deps
    this.#mainWindow = deps.window.isMainWindow()
    this.supported = deps.platform.isNativeShell && !isMobilePlatform(deps.platform.appPlatform)
  }

  readonly get = this.#state.get

  readonly subscribe = this.#state.subscribe

  canInstallSilently(): Promise<boolean> {
    this.#canInstallSilently ??= this.#readCanInstallSilently()
    return this.#canInstallSilently
  }

  start(): void {
    if (!this.supported || !this.#mainWindow || this.#timer !== null) {
      return
    }
    void this.#runCheck(true)
    this.#timer = this.#deps.clock.setInterval(
      () => void this.#runCheck(true),
      AUTO_CHECK_INTERVAL_MS,
    )
    const { settings } = this.#deps
    let autoInstall = settings.get().autoInstallUpdates
    this.#removeSettingsListener = settings.subscribe(() => {
      const next = settings.get().autoInstallUpdates
      if (next && !autoInstall && this.#state.get().phase === 'available') {
        void this.#installsInBackground().then(async (background) => {
          if (background) {
            await this.#install(true)
          }
        })
      }
      autoInstall = next
    })
  }

  checkNow(): Promise<void> {
    // The user's own check prompts again for a version they put off.
    this.#dismissedVersion = null
    const state = this.#state.get()
    if ((state.phase === 'available' || state.phase === 'ready') && state.dismissed) {
      this.#state.set({ ...state, dismissed: false })
    }
    return this.#runCheck(false)
  }

  install(): Promise<void> {
    return this.#install(false)
  }

  async restart(): Promise<void> {
    await this.#deps.lifecycle.flushWindows()
    await this.#deps.updater.relaunch()
  }

  retryAction(): MaybePromise<void> {
    return retryUpdate(this)
  }

  dismiss(): void {
    const state = this.#state.get()
    if (state.phase === 'available' || state.phase === 'ready') {
      this.#dismissedVersion = state.version
      this.#state.set({ ...state, dismissed: true })
    }
  }

  dispose(): void {
    if (this.#timer !== null) {
      this.#deps.clock.clearInterval(this.#timer)
      this.#timer = null
    }
    this.#removeSettingsListener?.()
    this.#removeSettingsListener = null
  }

  async #readCanInstallSilently(): Promise<boolean> {
    try {
      return await this.#deps.updater.canInstallSilently()
    } catch (error) {
      this.#deps.logger.warn('reading silent install support failed', error)
      return false
    }
  }

  async #close(update: AvailableUpdate | null): Promise<void> {
    try {
      await update?.close()
    } catch (error) {
      this.#deps.logger.warn('closing an update failed', error)
    }
  }

  async #installsInBackground(): Promise<boolean> {
    const { settings } = this.#deps
    // The first check runs at launch, before the stored settings may have loaded.
    await settings.whenLoaded()
    return settings.get().autoInstallUpdates && (await this.canInstallSilently())
  }

  async #install(silent: boolean): Promise<void> {
    const update: AvailableUpdate | null = this.#pendingUpdate
    const before = this.#state.get()
    if (!update || before.phase === 'downloading' || before.phase === 'ready') {
      return
    }
    const { lifecycle, updater, logger } = this.#deps
    let contentLength: number | null = null
    let received = 0
    const setPercent = (percent: number | null): void => {
      this.#state.set({ phase: 'downloading', version: update.version, percent, silent })
    }
    setPercent(null)
    try {
      await update.download((event) => {
        switch (event.event) {
          case 'Started':
            contentLength = event.data.contentLength ?? null
            received = 0
            break
          case 'Progress':
            received += event.data.chunkLength
            if (contentLength !== null && contentLength > 0) {
              setPercent(Math.min(100, Math.round((received / contentLength) * 100)))
            }
            break
          case 'Finished':
            setPercent(100)
            break
        }
      })
      if (updater.installQuitsApp) {
        await lifecycle.flushWindows()
      }
      await update.install()
      this.#state.set({
        phase: 'ready',
        version: update.version,
        dismissed: update.version === this.#dismissedVersion,
      })
    } catch (error) {
      if (silent) {
        logger.warn('background update install failed (ignored)', error)
        this.#state.set(before)
      } else {
        this.#state.set({ phase: 'error', message: errorMessage(error), during: 'install' })
      }
    }
  }

  async #runCheck(silent: boolean): Promise<void> {
    const phase = this.#state.get().phase
    if (phase === 'checking' || phase === 'downloading' || phase === 'ready') {
      return
    }
    // A silent check never touches visible state except to add a found
    // update: no "Checking…" blink, and no retracting anything on an empty
    // answer (transient: release mid-edit, manifest propagation) or a
    // failure (offline is normal). Only the user's own check shows its
    // lifecycle, and only its answer is authoritative.
    if (!silent) {
      this.#state.set({ phase: 'checking' })
    }
    // Every set replaces the object, so identity means "nothing else
    // (e.g. an install of a previously found update) transitioned while we awaited".
    const baseline = this.#state.get()
    try {
      const update: AvailableUpdate | null = await this.#deps.updater.check()
      const background = update !== null && (await this.#installsInBackground())
      if (this.#state.get() !== baseline) {
        void this.#close(update)
        return
      }
      if (update) {
        void this.#close(this.#pendingUpdate)
        this.#pendingUpdate = update
        if (background) {
          // The user's own check shows the install it starts, failures included.
          await this.#install(silent)
        } else {
          this.#state.set({
            phase: 'available',
            version: update.version,
            dismissed: update.version === this.#dismissedVersion,
          })
        }
      } else if (!silent) {
        void this.#close(this.#pendingUpdate)
        this.#pendingUpdate = null
        this.#state.set({ phase: 'upToDate' })
      }
    } catch (error) {
      if (this.#state.get() !== baseline) {
        return
      }
      if (silent) {
        this.#deps.logger.warn('update check failed (ignored)', error)
      } else {
        this.#state.set({ phase: 'error', message: errorMessage(error), during: 'check' })
      }
    }
  }
}

const IDLE: UpdateState = { phase: 'idle' }

/**
 * An {@link UpdateService} for hosts without an updater: always idle, every
 * action a no-op.
 */
class UnsupportedUpdateService implements UpdateService {
  readonly supported = false

  readonly get = (): UpdateState => IDLE

  readonly subscribe = (): Unlisten => noop

  canInstallSilently(): Promise<boolean> {
    return Promise.resolve(false)
  }

  start(): void {}

  async checkNow(): Promise<void> {}

  async install(): Promise<void> {}

  async restart(): Promise<void> {}

  async retryAction(): Promise<void> {}

  dismiss(): void {}

  dispose(): void {}
}

export function createUpdateService(deps: UpdateServiceDeps): UpdateService {
  const { updater } = deps
  return updater === undefined
    ? new UnsupportedUpdateService()
    : new UpdateServiceImpl({ ...deps, updater })
}
