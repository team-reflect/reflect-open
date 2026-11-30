import { isDeepEqual, noop } from '@ocavue/utils'
import type {
  EventName,
  LocalCliAttachment,
  LocalCliProvider,
  LocalCliRunRequest,
  LocalCliRunResult,
  LocalCliStatus,
  LocalCliStreamEvent,
} from '@reflect/types'
import { z } from 'zod'
import { errorMessage, isAppError } from '../../errors.ts'
import type { IpcBridgeService } from '../../ipc/ipc-service.ts'
import type { IdService } from '../../ports/id-service.ts'
import type { LoggerService } from '../../ports/logger-service.ts'
import type { PlatformFacts } from '../../ports/platform-facts.ts'
import type { SettingsService } from '../../settings/settings-service.ts'
import { WritableStore, type Store } from '../../store.ts'
import type { Unlisten } from '../../unlisten.ts'

export type {
  LocalCliAttachment,
  LocalCliProvider,
  LocalCliRunRequest,
  LocalCliRunResult,
  LocalCliStatus,
  LocalCliStreamEvent,
}

/**
 * The Tauri event name carrying streamed output and lifecycle events for
 * local AI CLI invocations.
 */
export const LOCAL_CLI_EVENT = 'local-cli:event' satisfies EventName

const localCliStreamEventSchema: z.ZodType<LocalCliStreamEvent> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('textDelta'),
    requestId: z.string(),
    delta: z.string(),
  }),
  z.object({
    type: z.literal('done'),
    requestId: z.string(),
    text: z.string(),
    inputTokens: z.number().nullable(),
    outputTokens: z.number().nullable(),
  }),
  z.object({
    type: z.literal('error'),
    requestId: z.string(),
    kind: z.string(),
    message: z.string(),
  }),
])

/**
 * Detection state of locally installed AI CLIs on macOS desktop.
 */
export interface LocalCliState {
  readonly status: 'idle' | 'detecting' | 'ready' | 'unavailable'
  readonly clis: readonly LocalCliStatus[]
}

/**
 * Arguments for a local AI CLI invocation; {@link LocalCliService.runStream}
 * assigns a fresh `requestId`.
 */
export type LocalCliRunInput = Omit<LocalCliRunRequest, 'requestId'>

export interface LocalCliServiceDeps {
  readonly ipc: IpcBridgeService
  readonly platform: PlatformFacts
  readonly settings: SettingsService
  readonly id: IdService
  readonly logger: LoggerService
}

/**
 * Auto-detects locally installed, signed-in AI CLIs on macOS desktop and
 * streams isolated single-turn invocations over IPC.
 */
export interface LocalCliService extends Store<LocalCliState> {
  /**
   * Re-scan locally installed CLIs and their sign-in status. Concurrent calls
   * coalesce onto one IPC request. Returns `[]` without invoking IPC on
   * non-macOS platforms.
   */
  refresh(): Promise<readonly LocalCliStatus[]>
  /**
   * Run a single isolated CLI invocation and yield streamed events as they
   * arrive. Cancels the backend child process when `signal` aborts or the
   * consumer exits early.
   */
  runStream(request: LocalCliRunInput, signal?: AbortSignal): AsyncGenerator<LocalCliStreamEvent>
}

/**
 * Return any trailing text present in `finalText` that has not yet been
 * emitted in `streamedText`, or `''` if `streamedText` already covers it.
 */
export function reconcileTrailingText(streamedText: string, finalText: string): string {
  if (finalText.length > streamedText.length && finalText.startsWith(streamedText)) {
    return finalText.slice(streamedText.length)
  }
  return ''
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

interface StreamEventQueue {
  readonly push: (event: LocalCliStreamEvent) => void
  readonly finish: () => void
  readonly hasTerminal: () => boolean
  readonly isEnded: () => boolean
  readonly next: () => Promise<LocalCliStreamEvent | null>
}

function createStreamEventQueue(): StreamEventQueue {
  const queue: LocalCliStreamEvent[] = []
  let wake: (() => void) | null = null
  let ended = false
  let terminalSeen = false

  const notify = (): void => {
    const resolve = wake
    wake = null
    resolve?.()
  }

  return {
    push(event: LocalCliStreamEvent): void {
      if (ended) {
        return
      }
      queue.push(event)
      if (event.type === 'done' || event.type === 'error') {
        terminalSeen = true
      }
      notify()
    },
    finish(): void {
      ended = true
      notify()
    },
    hasTerminal: () => terminalSeen,
    isEnded: () => ended,
    async next(): Promise<LocalCliStreamEvent | null> {
      while (queue.length === 0) {
        if (ended) {
          return null
        }
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
      return queue.shift()!
    },
  }
}

class LocalCliServiceImpl implements LocalCliService {
  readonly #deps: LocalCliServiceDeps
  readonly #store: WritableStore<LocalCliState>
  #started = false
  #inFlight: Promise<readonly LocalCliStatus[]> | null = null

  constructor(deps: LocalCliServiceDeps) {
    this.#deps = deps
    this.#store = new WritableStore<LocalCliState>(
      {
        status: deps.platform.isMacosDesktop ? 'idle' : 'unavailable',
        clis: [],
      },
      isDeepEqual,
    )
  }

  readonly get = (): LocalCliState => {
    this.#ensureStarted()
    return this.#store.get()
  }

  readonly subscribe = (listener: VoidFunction): Unlisten => {
    this.#ensureStarted()
    return this.#store.subscribe(listener)
  }

  refresh(): Promise<readonly LocalCliStatus[]> {
    if (!this.#deps.platform.isMacosDesktop) {
      return Promise.resolve([])
    }
    if (this.#inFlight !== null) {
      return this.#inFlight
    }
    const previousClis = this.#store.get().clis
    const promise = this.#detect()
    this.#inFlight = promise
    this.#store.set({ status: 'detecting', clis: previousClis })
    return promise
  }

  async *runStream(
    request: LocalCliRunInput,
    signal?: AbortSignal,
  ): AsyncGenerator<LocalCliStreamEvent> {
    const { ipc, platform, id, logger } = this.#deps
    const requestId = id.uuid()
    if (!platform.isMacosDesktop) {
      yield {
        type: 'error',
        requestId,
        kind: 'unsupported',
        message: 'Local AI CLIs are only supported on macOS desktop.',
      }
      return
    }
    if (isAborted(signal)) {
      return
    }

    const eventQueue = createStreamEventQueue()
    let cancelled = false

    // Subscribe BEFORE starting `local_cli_run` so early deltas or fast errors
    // emitted by the backend cannot race past our listener.
    const unlisten = await ipc.listen(LOCAL_CLI_EVENT, (rawPayload) => {
      const parsed = localCliStreamEventSchema.safeParse(rawPayload)
      if (!parsed.success) {
        logger.warn('Dropping malformed local-cli:event payload', parsed.error)
        return
      }
      if (parsed.data.requestId !== requestId) {
        return
      }
      eventQueue.push(parsed.data)
    })

    if (isAborted(signal)) {
      unlisten()
      return
    }

    const cancelBackend = (): void => {
      if (cancelled) {
        return
      }
      cancelled = true
      void ipc.call('local_cli_cancel', { requestId }).catch(noop)
    }

    const onAbort = (): void => {
      cancelBackend()
      eventQueue.finish()
    }

    signal?.addEventListener('abort', onAbort, { once: true })

    const wireRequest: LocalCliRunRequest = {
      ...request,
      requestId,
    }

    void ipc.call('local_cli_run', { request: wireRequest }).then(
      (result: LocalCliRunResult) => {
        if (!cancelled && !eventQueue.hasTerminal()) {
          eventQueue.push({
            type: 'done',
            requestId,
            text: result.text,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
          })
        }
        eventQueue.finish()
      },
      (error: unknown) => {
        if (!cancelled && !eventQueue.hasTerminal()) {
          eventQueue.push({
            type: 'error',
            requestId,
            kind: isAppError(error) ? error.kind : 'unknown',
            message: errorMessage(error),
          })
        }
        eventQueue.finish()
      },
    )

    try {
      let emittedText = ''
      while (true) {
        const nextEvent = await eventQueue.next()
        if (nextEvent === null) {
          return
        }
        if (nextEvent.type === 'textDelta') {
          emittedText += nextEvent.delta
          yield nextEvent
          continue
        }
        if (nextEvent.type === 'done') {
          const missingDelta = reconcileTrailingText(emittedText, nextEvent.text)
          if (missingDelta !== '') {
            emittedText = nextEvent.text
            yield { type: 'textDelta', requestId, delta: missingDelta }
          }
          yield nextEvent
          return
        }
        yield nextEvent
        return
      }
    } finally {
      if (!eventQueue.isEnded() && !eventQueue.hasTerminal() && !cancelled) {
        cancelBackend()
      }
      signal?.removeEventListener('abort', onAbort)
      unlisten()
    }
  }

  #ensureStarted(): void {
    if (this.#started || !this.#deps.platform.isMacosDesktop) {
      return
    }
    this.#started = true
    const { settings } = this.#deps
    const triggerIfEnabledAndIdle = (): void => {
      if (settings.get().localCliEnabled && this.#store.get().status === 'idle') {
        void this.refresh()
      }
    }
    void settings.whenLoaded().then(() => {
      triggerIfEnabledAndIdle()
      settings.subscribe(triggerIfEnabledAndIdle)
    })
  }

  async #detect(): Promise<readonly LocalCliStatus[]> {
    const { ipc, logger } = this.#deps
    try {
      const clis = await ipc.call('local_cli_detect', {})
      this.#store.set({ status: 'ready', clis })
      return clis
    } catch (error) {
      logger.warn('Failed to detect local AI CLIs', error)
      this.#store.set({ status: 'ready', clis: [] })
      return []
    } finally {
      this.#inFlight = null
    }
  }
}

/**
 * Create the {@link LocalCliService} over the native IPC bridge.
 */
export function createLocalCliService(deps: LocalCliServiceDeps): LocalCliService {
  return new LocalCliServiceImpl(deps)
}
