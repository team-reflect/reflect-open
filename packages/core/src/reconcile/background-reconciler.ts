import type { ActivityPort } from '../ports/activity-port.ts'

/**
 * A single-flight background reconcile loop with a stale gate. Each feature
 * supplies its own `pass` body and registers its own triggers through
 * {@link BackgroundReconciler.onDispose}.
 */

/**
 * One iteration of a feature's reconcile work. It threads `isStale` into its
 * reads and writes and checks it between awaits. `'stop'` ends the loop even
 * when a follow-up was queued mid-pass, e.g. a transient provider failure that
 * waits for the next external trigger instead of spinning.
 */
export type ReconcilePass = (isStale: () => boolean) => Promise<void | 'stop'>

export interface BackgroundReconcilerOptions {
  pass: ReconcilePass
  /**
   * Runs each time the loop ends, including after `'stop'` or a throw.
   */
  onSettled?: () => void
}

export interface BackgroundReconciler {
  /**
   * Request a pass; if one is running, queue exactly one follow-up after it.
   */
  schedule(): void
  /**
   * True once {@link dispose} has run: the `pass` body's `isStale` gate.
   */
  isStale(): boolean
  /**
   * Retry the loop on window `focus` / `online` (the network's natural signals).
   */
  retryOnWake(): void
  /**
   * Register a teardown to run on {@link dispose} (an `unlisten`, etc.). Runs
   * immediately if already disposed, so a subscription that resolves after
   * teardown is still cleaned up.
   */
  onDispose(teardown: () => void): void
  /**
   * Terminal. Flips the stale gate, so the in-flight pass aborts at its next
   * check, and runs every registered teardown once.
   */
  dispose(): void
}

export interface BackgroundReconcilerFactory {
  create(options: BackgroundReconcilerOptions): BackgroundReconciler
}

export interface BackgroundReconcilerFactoryDeps {
  readonly activity: ActivityPort
}

class BackgroundReconcilerImpl implements BackgroundReconciler {
  readonly #activity: ActivityPort
  readonly #options: BackgroundReconcilerOptions
  #disposed = false
  #running = false
  /**
   * A trigger landed mid-pass; run exactly one follow-up after it.
   */
  #queued = false
  readonly #disposers: Array<() => void> = []

  constructor(activity: ActivityPort, options: BackgroundReconcilerOptions) {
    this.#activity = activity
    this.#options = options
  }

  schedule(): void {
    if (!this.#disposed) {
      void this.#run()
    }
  }

  isStale(): boolean {
    return this.#disposed
  }

  retryOnWake(): void {
    this.#disposers.push(
      this.#activity.subscribeWake(() => {
        this.schedule()
      }),
    )
  }

  onDispose(teardown: () => void): void {
    if (this.#disposed) {
      teardown()
      return
    }
    this.#disposers.push(teardown)
  }

  dispose(): void {
    this.#disposed = true
    for (const teardown of this.#disposers.splice(0)) {
      teardown()
    }
  }

  async #run(): Promise<void> {
    if (this.#running) {
      this.#queued = true
      return
    }
    this.#running = true
    try {
      do {
        this.#queued = false
        if ((await this.#options.pass(() => this.#disposed)) === 'stop') {
          break // a queued follow-up waits for the next external trigger
        }
      } while (this.#queued && !this.#disposed)
    } finally {
      this.#running = false
      this.#options.onSettled?.()
    }
  }
}

class BackgroundReconcilerFactoryImpl implements BackgroundReconcilerFactory {
  readonly #deps: BackgroundReconcilerFactoryDeps

  constructor(deps: BackgroundReconcilerFactoryDeps) {
    this.#deps = deps
  }

  create(options: BackgroundReconcilerOptions): BackgroundReconciler {
    return new BackgroundReconcilerImpl(this.#deps.activity, options)
  }
}

export function createBackgroundReconcilerFactory(
  deps: BackgroundReconcilerFactoryDeps,
): BackgroundReconcilerFactory {
  return new BackgroundReconcilerFactoryImpl(deps)
}
