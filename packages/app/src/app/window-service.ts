import type { MaybePromise } from '@reflect/utils'
import { errorMessage, listenNow, type LoggerService, type Unlisten } from '@reflect/core'
import { noop } from '@ocavue/utils'

/**
 * The label of the window the app opens at launch.
 */
export const MAIN_WINDOW_LABEL = 'main'

export interface CloseRequestedEvent {
  /**
   * Keep the window open. Call it before the handler's first `await`.
   */
  preventDefault(): void
}

export type CloseRequestedHandler = (event: CloseRequestedEvent) => MaybePromise<void>

/**
 * The native operations of one window, addressed by its label.
 */
export interface WindowHost {
  readonly label: string
  setTitle(title: string): MaybePromise<void>
  onCloseRequested(handler: CloseRequestedHandler): MaybePromise<Unlisten>
  hide(): MaybePromise<void>
  /**
   * Show the window for the first time, once its first screen is ready.
   */
  reveal(): MaybePromise<void>
  /**
   * Show, unminimize, and focus the window.
   */
  focus(): MaybePromise<void>
  /**
   * Close the window without asking its close-requested handlers.
   */
  destroy(): MaybePromise<void>
  /**
   * Start a native window drag with the pressed mouse button.
   */
  startDragging(): MaybePromise<void>
  /**
   * Open the print dialog of the window's page.
   */
  print(): MaybePromise<void>
  /**
   * Open or close the native web inspector of the window.
   */
  toggleDevtools(): MaybePromise<void>
}

/**
 * The native windows of the app.
 */
export interface WindowsHost {
  /**
   * True when the host can open note windows.
   */
  readonly multiWindow: boolean
  window(label: string): WindowHost
  /**
   * The label of the focused window, or `null` when none has focus.
   */
  focusedWindowLabel(): MaybePromise<string | null>
}

/**
 * One window of the app: the main window or a note window. Every method
 * except `hide` logs a failure and never rejects.
 */
export interface WindowService {
  readonly label: string
  isMainWindow(): boolean
  setTitle(title: string): MaybePromise<void>
  /**
   * Show the window for the first time, once its first screen is ready.
   */
  reveal(): MaybePromise<void>
  /**
   * Show, unminimize, and focus this window.
   */
  focus(): MaybePromise<void>
  /**
   * Show, unminimize, and focus the main window.
   */
  focusMainWindow(): MaybePromise<void>
  onCloseRequested(handler: CloseRequestedHandler): Unlisten
  hide(): MaybePromise<void>
  /**
   * Close the window without asking its close-requested handlers.
   */
  destroy(): MaybePromise<void>
  startDragging(): MaybePromise<void>
  print(): MaybePromise<void>
  toggleDevtools(): MaybePromise<void>
}

export interface WindowServiceDeps {
  readonly windows: WindowsHost
  readonly label: string
  readonly logger: LoggerService
}

class WindowServiceImpl implements WindowService {
  readonly #deps: WindowServiceDeps
  readonly #host: WindowHost

  readonly label: string

  constructor(deps: WindowServiceDeps) {
    this.#deps = deps
    this.label = deps.label
    this.#host = deps.windows.window(deps.label)
  }

  isMainWindow(): boolean {
    return this.label === MAIN_WINDOW_LABEL
  }

  setTitle(title: string): Promise<void> {
    return this.#attempt('setting the window title', () => this.#host.setTitle(title))
  }

  reveal(): Promise<void> {
    return this.#attempt('revealing the window', () => this.#host.reveal())
  }

  focus(): Promise<void> {
    return this.#attempt('focusing the window', () => this.#host.focus())
  }

  focusMainWindow(): Promise<void> {
    return this.#attempt('focusing the main window', () => {
      return this.#deps.windows.window(MAIN_WINDOW_LABEL).focus()
    })
  }

  onCloseRequested(handler: CloseRequestedHandler): Unlisten {
    return listenNow(
      () => this.#host.onCloseRequested(handler),
      (cause) => {
        this.#deps.logger.error('close-requested listener failed:', cause)
      },
    )
  }

  hide(): MaybePromise<void> {
    return this.#host.hide()
  }

  destroy(): Promise<void> {
    return this.#attempt('closing the window', () => this.#host.destroy())
  }

  startDragging(): Promise<void> {
    return this.#attempt('dragging the window', () => this.#host.startDragging())
  }

  print(): Promise<void> {
    return this.#attempt('printing', () => this.#host.print())
  }

  toggleDevtools(): Promise<void> {
    return this.#attempt('toggling devtools', () => this.#host.toggleDevtools())
  }

  async #attempt(what: string, run: () => MaybePromise<void>): Promise<void> {
    try {
      await run()
    } catch (cause) {
      this.#deps.logger.error(`${what} failed:`, errorMessage(cause))
    }
  }
}

export function createWindowService(deps: WindowServiceDeps): WindowService {
  return new WindowServiceImpl(deps)
}

class SingleWindowsHostImpl implements WindowsHost {
  readonly multiWindow = false
  readonly #main: WindowHost

  constructor(main: WindowHost) {
    this.#main = main
  }

  window(_label: string): WindowHost {
    return this.#main
  }

  focusedWindowLabel(): string {
    return MAIN_WINDOW_LABEL
  }
}

/**
 * The windows of a host whose only window is `main`.
 */
export function createSingleWindowsHost(main: WindowHost = createInertWindowHost()): WindowsHost {
  return new SingleWindowsHostImpl(main)
}

class InertWindowHostImpl implements WindowHost {
  readonly label = MAIN_WINDOW_LABEL

  setTitle(_title: string): void {}

  onCloseRequested(_handler: CloseRequestedHandler): Unlisten {
    return noop
  }

  hide(): void {}

  reveal(): void {}

  focus(): void {}

  destroy(): void {}

  startDragging(): void {}

  print(): void {}

  toggleDevtools(): void {}
}

/**
 * A main window whose native operations do nothing.
 */
export function createInertWindowHost(): WindowHost {
  return new InertWindowHostImpl()
}
