import type { ClockService, TimerHandle } from '../ports/clock-service.ts'
import type { LoggerService } from '../ports/logger-service.ts'
import type { PlatformFacts } from '../ports/platform-facts.ts'
import type { Unlisten } from '../unlisten.ts'
import type { AudioRecorderFinalSegment, AudioRecorderService } from './audio-recorder-service.ts'
import { noop } from '@ocavue/utils'

/**
 * How long the recording UI must survive before a delivered native action is
 * confirmed. A webview crash during presentation leaves the action queued,
 * so it re-fires on the next launch.
 */
const ACTION_CONFIRM_DELAY_MS = 2000

/**
 * The recording surface that answers the OS entry points.
 */
export interface NativeRecordActionHandler {
  start(): Promise<void>
  /**
   * Receives the final segment of a recording that outlived its UI.
   */
  onReconciledSegment(segment: AudioRecorderFinalSegment): void
}

export interface NativeActionServiceDeps {
  readonly audioRecorder: AudioRecorderService
  readonly clock: ClockService
  readonly platform: PlatformFacts
  readonly logger: LoggerService
}

/**
 * The webview side of the native-action handshake, sequenced behind the
 * live-recording reconcile.
 *
 * Reconcile first: a fresh surface started no recording, so a native one
 * still running (after a webview reload or crash, or a graph switch) has no
 * UI. It is stopped and saved, so no hidden microphone stays hot.
 *
 * Then the handshake: OS entry points (Siri, the quick action, the widget)
 * queue a `recordAudio` request in the plugin until this surface confirms it
 * ran (`docs/porting/reflect-mobile/native-entry-points.md`). The order
 * keeps a queued record delivered at `actionsReady` from racing the
 * reconcile's stop.
 */
export interface NativeActionService {
  /**
   * Mount the reconcile-then-handshake lifecycle for `handler`; the returned
   * function ends it. Does nothing outside the Swift shell.
   */
  open(handler: NativeRecordActionHandler): Unlisten
}

class NativeActionServiceImpl implements NativeActionService {
  readonly #deps: NativeActionServiceDeps

  constructor(deps: NativeActionServiceDeps) {
    this.#deps = deps
  }

  open(handler: NativeRecordActionHandler): Unlisten {
    const { audioRecorder, clock, platform, logger } = this.#deps
    if (!platform.isSwiftMobile) {
      return noop
    }
    let disposed = false
    const stopped = new AbortController()
    let confirmTimer: TimerHandle | null = null
    let unlisten: Unlisten | null = null
    void (async () => {
      try {
        const status = await audioRecorder.status()
        if (status.recording) {
          const final = await audioRecorder.stop()
          if (final !== null) {
            handler.onReconciledSegment(final)
          }
        }
      } catch (cause) {
        // A user stop or native finalize won the race. The memo arrives
        // through that path or the orphan scan.
        logger.warn('reconciling a live native recording failed:', cause)
      }
      if (disposed) {
        return
      }
      unlisten = audioRecorder.subscribeNativeAction((event) => {
        if (event.action !== 'recordAudio') {
          return
        }
        void handler.start()
        // A repeat delivery (double widget open, or a redelivery while the
        // action is still queued) restarts the confirm window, so the latest
        // start's UI must survive its full window.
        if (confirmTimer !== null) {
          clock.clearTimeout(confirmTimer)
        }
        // Confirmation is about delivery, not success: a mic-denied start
        // still confirms, so the queue does not repeat the failure each launch.
        confirmTimer = clock.setTimeout(this.#confirmNativeAction, ACTION_CONFIRM_DELAY_MS)
      })
      try {
        await audioRecorder.actionsReady({ signal: stopped.signal })
      } catch (cause) {
        logger.error('the native-action handshake is unavailable:', cause)
      }
    })()
    return () => {
      disposed = true
      stopped.abort()
      if (confirmTimer !== null) {
        clock.clearTimeout(confirmTimer)
      }
      unlisten?.()
    }
  }

  readonly #confirmNativeAction = async (): Promise<void> => {
    const { audioRecorder, logger } = this.#deps
    try {
      await audioRecorder.actionPerformed()
    } catch (cause: unknown) {
      logger.warn('confirming a native action failed:', cause)
    }
  }
}

export function createNativeActionService(deps: NativeActionServiceDeps): NativeActionService {
  return new NativeActionServiceImpl(deps)
}
