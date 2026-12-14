import type { MaybePromise } from '@reflect/utils'
import type { Unlisten } from '@reflect/core'
import {
  MAIN_WINDOW_LABEL,
  type CloseRequestedHandler,
  type WindowHost,
  type WindowsHost,
} from '../app/window-service.ts'

/**
 * What a {@link TestWindowsHost} recorded for one window.
 */
export interface TestWindowRecord {
  /**
   * The last title set, or `null`.
   */
  readonly title: string | null
  readonly reveals: number
  readonly focuses: number
  readonly hidden: boolean
  readonly destroyed: boolean
  readonly prints: number
  readonly devtoolsToggles: number
  readonly drags: number
}

export interface TestWindowsHost extends WindowsHost {
  /**
   * The calls recorded for `label`.
   */
  record(label: string): TestWindowRecord
  /**
   * Ask the close-requested handlers of `label`. Resolves whether one kept it open.
   */
  requestClose(label: string): Promise<boolean>
  setFocusedWindowLabel(label: string | null): void
}

export interface TestWindowsHostOptions {
  /**
   * Defaults to true.
   */
  multiWindow?: boolean | undefined
  focus?: ((label: string) => MaybePromise<void>) | undefined
}

const EMPTY_RECORD: TestWindowRecord = {
  title: null,
  reveals: 0,
  focuses: 0,
  hidden: false,
  destroyed: false,
  prints: 0,
  devtoolsToggles: 0,
  drags: 0,
}

class TestWindowsHostImpl implements TestWindowsHost {
  readonly multiWindow: boolean
  readonly #options: TestWindowsHostOptions | undefined
  readonly #records = new Map<string, TestWindowRecord>()
  readonly #closeHandlers = new Map<string, Set<CloseRequestedHandler>>()
  #focused: string | null = MAIN_WINDOW_LABEL

  constructor(options: TestWindowsHostOptions | undefined) {
    this.#options = options
    this.multiWindow = options?.multiWindow ?? true
  }

  window(label: string): WindowHost {
    const update = (change: (record: TestWindowRecord) => Partial<TestWindowRecord>): void => {
      const record = this.record(label)
      this.#records.set(label, { ...record, ...change(record) })
    }
    return {
      label,
      setTitle: (title) => update(() => ({ title })),
      onCloseRequested: (handler): Unlisten => {
        let handlers = this.#closeHandlers.get(label)
        if (handlers === undefined) {
          handlers = new Set()
          this.#closeHandlers.set(label, handlers)
        }
        handlers.add(handler)
        return () => {
          handlers.delete(handler)
        }
      },
      hide: () => update(() => ({ hidden: true })),
      reveal: () => update((record) => ({ reveals: record.reveals + 1 })),
      focus: async () => {
        update((record) => ({ focuses: record.focuses + 1 }))
        await this.#options?.focus?.(label)
      },
      destroy: () => update(() => ({ destroyed: true })),
      startDragging: () => update((record) => ({ drags: record.drags + 1 })),
      print: () => update((record) => ({ prints: record.prints + 1 })),
      toggleDevtools: () => update((record) => ({ devtoolsToggles: record.devtoolsToggles + 1 })),
    }
  }

  focusedWindowLabel(): string | null {
    return this.#focused
  }

  record(label: string): TestWindowRecord {
    return this.#records.get(label) ?? EMPTY_RECORD
  }

  async requestClose(label: string): Promise<boolean> {
    let prevented = false
    const event = {
      preventDefault: () => {
        prevented = true
      },
    }
    for (const handler of this.#closeHandlers.get(label) ?? []) {
      await handler(event)
    }
    return prevented
  }

  setFocusedWindowLabel(label: string | null): void {
    this.#focused = label
  }
}

/**
 * In-memory native windows that record every call, by window label.
 */
export function createTestWindowsHost(options?: TestWindowsHostOptions): TestWindowsHost {
  return new TestWindowsHostImpl(options)
}
