import { errorMessage } from '../errors.ts'
import type { ICloudNativeService } from '../ipc/icloud-native-service.ts'
import type { ClockService, TimerHandle } from '../ports/clock-service.ts'
import type { LoggerService } from '../ports/logger-service.ts'
import type { StorageService } from '../ports/storage-service.ts'
import { WritableStore, type Store } from '../store.ts'

/**
 * A note that is still evicted one check later is stuck.
 */
const CHECK_INTERVAL_MS = 5 * 60_000

const CONFIRM_SNOOZE_MS = 14 * 24 * 60 * 60_000

const CONFIRMED_AT_STORAGE_KEY = 'icloud-keep-downloaded-confirmed-at'

/**
 * The note the last check found evicted. Kept across launches, because iOS
 * suspends and ends the app long before two checks run in one process.
 */
const LAST_PENDING_STORAGE_KEY = 'icloud-stall-last-pending'

/**
 * The graph one {@link ICloudStallService} checks.
 */
export interface ICloudStallServiceOptions {
  readonly root: string
}

/**
 * The services an {@link ICloudStallService} runs on.
 */
export interface ICloudStallServiceDeps {
  readonly icloudNative: ICloudNativeService
  readonly clock: ClockService
  readonly storage: StorageService
  readonly logger: LoggerService
}

/**
 * Whether to ask the user to turn on Keep Downloaded for the open iCloud
 * graph: true when the same note stays evicted across two checks (one at
 * launch, then one every five minutes, across launches), unless the
 * user confirmed the setting in the last two weeks.
 */
export interface ICloudStallService extends Store<boolean> {
  /**
   * Records that the user turned on Keep Downloaded, and hides the hint.
   */
  confirm(): void
  dispose(): void
}

class ICloudStallServiceImpl implements ICloudStallService {
  readonly #deps: ICloudStallServiceDeps
  readonly #root: string
  readonly #store = new WritableStore(false)
  readonly #timer: TimerHandle

  readonly get = this.#store.get
  readonly subscribe = this.#store.subscribe

  constructor(deps: ICloudStallServiceDeps, options: ICloudStallServiceOptions) {
    this.#deps = deps
    this.#root = options.root
    this.#timer = deps.clock.setInterval(() => void this.#check(), CHECK_INTERVAL_MS)
    void this.#check()
  }

  confirm(): void {
    this.#deps.storage.local.set(CONFIRMED_AT_STORAGE_KEY, String(this.#deps.clock.now()))
    this.#store.set(false)
  }

  dispose(): void {
    this.#deps.clock.clearInterval(this.#timer)
  }

  async #check(): Promise<void> {
    const { icloudNative, clock, storage, logger } = this.#deps
    let pending: string | null
    try {
      pending = await icloudNative.firstPending(this.#root)
    } catch (err: unknown) {
      logger.error('iCloud stall check failed:', errorMessage(err))
      return
    }
    const stalled = pending !== null && pending === storage.local.get(LAST_PENDING_STORAGE_KEY)
    storage.local.set(LAST_PENDING_STORAGE_KEY, pending)
    const confirmedAt = storage.local.get(CONFIRMED_AT_STORAGE_KEY)
    const snoozed = confirmedAt !== null && clock.now() - Number(confirmedAt) < CONFIRM_SNOOZE_MS
    const show = stalled && !snoozed
    if (show && !this.#store.get()) {
      logger.info('iCloud note download stalled: showing the Keep Downloaded hint')
    }
    this.#store.set(show)
  }
}

export function createICloudStallService(
  deps: ICloudStallServiceDeps,
  options: ICloudStallServiceOptions,
): ICloudStallService {
  return new ICloudStallServiceImpl(deps, options)
}
