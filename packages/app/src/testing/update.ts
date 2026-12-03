import type { MaybePromise } from '@reflect/utils'
import { WritableStore, type Unlisten } from '@reflect/core'
import {
  retryUpdate,
  type AvailableUpdate,
  type UpdateDownloadEvent,
  type UpdaterAdapter,
  type UpdateService,
  type UpdateState,
} from '../app/update-service.ts'

export interface TestUpdaterOptions {
  /**
   * The update `check()` offers; `null` or absent means the app is current.
   */
  available?: { version: string } | null
  /**
   * When set, `check()` rejects with this message.
   */
  failCheck?: string
  /**
   * When set, `download` rejects with this message.
   */
  failInstall?: string
  /**
   * When true, `download` stays pending until {@link TestUpdaterAdapter.finishInstall}.
   */
  holdInstall?: boolean
  /**
   * What `canInstallSilently()` answers. Defaults to false.
   */
  silent?: boolean
}

export type TestUpdaterCall = 'check' | 'download' | 'install' | 'close' | 'relaunch'

/**
 * An {@link UpdaterAdapter} whose answers and download progress a test controls.
 */
export interface TestUpdaterAdapter extends UpdaterAdapter {
  /**
   * Every adapter call, in order.
   */
  readonly calls: readonly TestUpdaterCall[]
  /**
   * Replace the options that later calls answer with.
   */
  configure(options: TestUpdaterOptions): void
  /**
   * Make the next `check()` wait; the returned function lets it answer.
   */
  holdNextCheck(): () => void
  /**
   * Report `percent` of the held download as received.
   */
  progress(percent: number): void
  /**
   * Settle the held download: `Finished` then resolve, or reject under `failInstall`.
   */
  finishInstall(): void
}

const CONTENT_LENGTH = 100

class TestAvailableUpdate implements AvailableUpdate {
  readonly #download: (onEvent: (event: UpdateDownloadEvent) => void) => Promise<void>
  readonly #record: (call: TestUpdaterCall) => void

  readonly version: string

  constructor(
    version: string,
    download: (onEvent: (event: UpdateDownloadEvent) => void) => Promise<void>,
    record: (call: TestUpdaterCall) => void,
  ) {
    this.version = version
    this.#download = download
    this.#record = record
  }

  download(onEvent: (event: UpdateDownloadEvent) => void): Promise<void> {
    return this.#download(onEvent)
  }

  install(): Promise<void> {
    this.#record('install')
    return Promise.resolve()
  }

  close(): Promise<void> {
    this.#record('close')
    return Promise.resolve()
  }
}

class TestUpdaterAdapterImpl implements TestUpdaterAdapter {
  #options: TestUpdaterOptions
  #checkGate: Promise<void> | null = null
  #download: {
    onEvent: (event: UpdateDownloadEvent) => void
    received: number
    settle: () => void
  } | null = null

  readonly calls: TestUpdaterCall[] = []
  readonly installQuitsApp: boolean

  constructor(initial: TestUpdaterOptions | undefined, installQuitsApp: boolean) {
    this.installQuitsApp = installQuitsApp
    this.#options = { ...initial }
  }

  async check(): Promise<AvailableUpdate | null> {
    this.calls.push('check')
    const gate = this.#checkGate
    this.#checkGate = null
    if (gate) {
      await gate
    }
    if (this.#options.failCheck !== undefined) {
      throw new Error(this.#options.failCheck)
    }
    return this.#options.available ? this.#offer(this.#options.available.version) : null
  }

  relaunch(): void {
    this.calls.push('relaunch')
  }

  canInstallSilently(): Promise<boolean> {
    return Promise.resolve(this.#options.silent ?? false)
  }

  configure(options: TestUpdaterOptions): void {
    this.#options = { ...options }
  }

  holdNextCheck(): () => void {
    const { promise, resolve } = Promise.withResolvers<void>()
    this.#checkGate = promise
    return resolve
  }

  progress(percent: number): void {
    if (!this.#download) {
      throw new Error('No download is in progress')
    }
    const target = Math.round((percent / 100) * CONTENT_LENGTH)
    this.#download.onEvent({
      event: 'Progress',
      data: { chunkLength: target - this.#download.received },
    })
    this.#download.received = target
  }

  finishInstall(): void {
    if (!this.#download) {
      throw new Error('No download is in progress')
    }
    const { settle } = this.#download
    this.#download = null
    settle()
  }

  #settleDownload(onEvent: (event: UpdateDownloadEvent) => void): Promise<void> {
    if (this.#options.failInstall !== undefined) {
      return Promise.reject(new Error(this.#options.failInstall))
    }
    onEvent({ event: 'Finished' })
    return Promise.resolve()
  }

  #offer(version: string): AvailableUpdate {
    return new TestAvailableUpdate(
      version,
      (onEvent) => {
        this.calls.push('download')
        onEvent({ event: 'Started', data: { contentLength: CONTENT_LENGTH } })
        if (!this.#options.holdInstall) {
          return this.#settleDownload(onEvent)
        }
        const { promise, resolve, reject } = Promise.withResolvers<void>()
        this.#download = {
          onEvent,
          received: 0,
          settle: () => this.#settleDownload(onEvent).then(resolve, reject),
        }
        return promise
      },
      (call) => {
        this.calls.push(call)
      },
    )
  }
}

/**
 * A test updater; the download reports a content length of 100 bytes.
 * `installQuitsApp` stands in for a host whose installer exits the app.
 */
export function createTestUpdaterAdapter(
  initial?: TestUpdaterOptions,
  { installQuitsApp = false }: { installQuitsApp?: boolean } = {},
): TestUpdaterAdapter {
  return new TestUpdaterAdapterImpl(initial, installQuitsApp)
}

export type TestUpdateCall =
  | 'start'
  | 'checkNow'
  | 'install'
  | 'restart'
  | 'retryAction'
  | 'dismiss'
  | 'dispose'

/**
 * An {@link UpdateService} whose state a test sets directly.
 */
export interface TestUpdateService extends UpdateService {
  /**
   * Every action call, in order.
   */
  readonly calls: readonly TestUpdateCall[]
  /**
   * Replace the state and notify subscribers.
   */
  setState(state: UpdateState): void
}

class TestUpdateServiceImpl implements TestUpdateService {
  readonly #state: WritableStore<UpdateState>

  readonly #silent: boolean

  readonly supported = true
  readonly calls: TestUpdateCall[] = []

  constructor(state: UpdateState, silent: boolean) {
    this.#state = new WritableStore(state)
    this.#silent = silent
  }

  readonly get = (): UpdateState => this.#state.get()

  readonly subscribe = (listener: VoidFunction): Unlisten => this.#state.subscribe(listener)

  canInstallSilently(): Promise<boolean> {
    return Promise.resolve(this.#silent)
  }

  start(): void {
    this.calls.push('start')
  }

  checkNow(): void {
    this.calls.push('checkNow')
  }

  install(): void {
    this.calls.push('install')
  }

  restart(): void {
    this.calls.push('restart')
  }

  retryAction(): MaybePromise<void> {
    this.calls.push('retryAction')
    return retryUpdate(this)
  }

  dismiss(): void {
    this.calls.push('dismiss')
  }

  dispose(): void {
    this.calls.push('dispose')
  }

  setState(state: UpdateState): void {
    this.#state.set(state)
  }
}

/**
 * A supported update service that starts in `state` (idle by default); actions only record.
 * `silent` is what `canInstallSilently()` answers.
 */
export function createTestUpdateService(
  state?: UpdateState,
  { silent = false }: { silent?: boolean } = {},
): TestUpdateService {
  return new TestUpdateServiceImpl(state ?? { phase: 'idle' }, silent)
}
