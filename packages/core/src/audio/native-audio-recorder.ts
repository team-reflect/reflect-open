import type { LoggerService } from '../ports/logger-service.ts'
import type { PlatformFacts } from '../ports/platform-facts.ts'
import type { IpcBridgeService, PluginSubscription } from '../ipc/ipc-service.ts'
import { WritableStore, type Store } from '../store.ts'
import type { Unlisten } from '../unlisten.ts'
import type { PluginEvent } from '../ipc/plugin.ts'
import {
  recordingLevelEvent,
  recordingNativeActionEvent,
  recordingSegmentEvent,
  recordingStoppedEvent,
  type RecordingLevelEvent,
  type RecordingNativeActionEvent,
  type RecordingSegmentEvent,
  type RecordingSessionStart,
  type RecordingStatus,
  type RecordingStoppedEvent,
  type RecordingStopResponse,
  type StagedRecordingFile,
  type StartRecordingOptions,
} from '../ipc/recording-plugin.ts'
import {
  MIN_RECORDING_DURATION_MS,
  type AudioRecorderFinalSegment,
  type AudioRecorderSegment,
  type AudioRecorderService,
  type AudioRecorderState,
  type AudioRecorderStopped,
} from './audio-recorder-service.ts'
import { noop } from '@ocavue/utils'

/**
 * All native recordings are AAC in an `.m4a` container.
 */
export const NATIVE_RECORDING_MIME = 'audio/mp4'

/**
 * The shell answers the native recorder's commands: the Swift iOS shell. The
 * Android shell runs the mobile app without a native recorder.
 */
export function hasNativeRecorder(platform: PlatformFacts): boolean {
  return platform.isNativeShell && platform.appPlatform !== 'android'
}

export interface NativeAudioRecorderDeps {
  readonly ipc: IpcBridgeService
  readonly logger: LoggerService
}

/**
 * Fan one plugin event out to listeners. The native registration is made
 * on the first listener and dropped with the last, and each payload is
 * handled once however many listeners there are.
 */
class PluginEventFanOut<Payload, Value> {
  readonly #deps: NativeAudioRecorderDeps
  readonly #event: PluginEvent<Payload>
  readonly #handle: (payload: Payload, deliver: (value: Value) => void) => void
  readonly #listeners = new Set<(value: Value) => void>()
  #subscription: PluginSubscription | null = null

  readonly #deliver = (value: Value): void => {
    for (const listener of this.#listeners) {
      listener(value)
    }
  }

  constructor(
    deps: NativeAudioRecorderDeps,
    event: PluginEvent<Payload>,
    handle: (payload: Payload, deliver: (value: Value) => void) => void,
  ) {
    this.#deps = deps
    this.#event = event
    this.#handle = handle
  }

  subscribe(listener: (value: Value) => void): Unlisten {
    const { ipc, logger } = this.#deps
    const entry = (value: Value): void => {
      listener(value)
    }
    this.#listeners.add(entry)
    if (this.#subscription === null) {
      this.#subscription = this.#event(ipc, (payload) => {
        this.#handle(payload, this.#deliver)
      })
      this.#subscription.ready.catch((error: unknown) => {
        logger.error('recording plugin events unavailable', error)
      })
    }
    return () => {
      this.#listeners.delete(entry)
      if (this.#listeners.size === 0 && this.#subscription !== null) {
        this.#subscription.unlisten()
        this.#subscription = null
      }
    }
  }
}

class NativeAudioRecorderImpl implements AudioRecorderService {
  readonly #deps: NativeAudioRecorderDeps
  readonly #state = new WritableStore<AudioRecorderState>('idle')
  readonly state: Store<AudioRecorderState> = this.#state
  readonly #claimed = new Set<string>()
  #stopping: Promise<AudioRecorderFinalSegment | null> | null = null
  readonly #levelEvents: PluginEventFanOut<RecordingLevelEvent, RecordingLevelEvent>
  readonly #segmentEvents: PluginEventFanOut<RecordingSegmentEvent, AudioRecorderSegment>
  readonly #stoppedEvents: PluginEventFanOut<RecordingStoppedEvent, AudioRecorderStopped>
  readonly #nativeActionEvents: PluginEventFanOut<
    RecordingNativeActionEvent,
    RecordingNativeActionEvent
  >

  constructor(deps: NativeAudioRecorderDeps) {
    this.#deps = deps
    this.#levelEvents = new PluginEventFanOut(deps, recordingLevelEvent, (event, deliver) => {
      if (this.#state.get() === 'recording') {
        deliver(event)
      }
    })
    this.#segmentEvents = new PluginEventFanOut(deps, recordingSegmentEvent, (event, deliver) => {
      this.#claimed.add(event.path)
      deliver({
        audio: { kind: 'staged', path: event.path },
        mimeType: NATIVE_RECORDING_MIME,
        sessionStartedMs: event.sessionStartedMs,
        part: event.part,
        end: false,
      })
    })
    this.#stoppedEvents = new PluginEventFanOut(deps, recordingStoppedEvent, (event, deliver) => {
      this.#state.set('idle')
      deliver({ segment: this.#claimFinal(event), reason: event.reason })
    })
    this.#nativeActionEvents = new PluginEventFanOut(
      deps,
      recordingNativeActionEvent,
      (event, deliver) => {
        deliver(event)
      },
    )
  }

  isSupported(): boolean {
    return true
  }

  stream(): MediaStream | null {
    return null
  }

  async start(options: StartRecordingOptions): Promise<RecordingSessionStart | null> {
    const { ipc } = this.#deps
    if (this.#state.get() !== 'idle') {
      return null
    }
    this.#state.set('requesting')
    let session: RecordingSessionStart
    try {
      session = await ipc.call('plugin:recording|start_recording', {
        request: { segmentMs: options.segmentMs, reminderMs: options.reminderMs },
      })
    } catch (error) {
      this.#state.set('idle')
      throw error
    }
    // A `recordingStopped` event can end the session while the start is in
    // flight; do not resurrect it.
    if (this.#state.get() === 'requesting') {
      this.#state.set('recording')
    }
    return session
  }

  stop(): Promise<AudioRecorderFinalSegment | null> {
    const { ipc } = this.#deps
    if (this.#stopping !== null) {
      return this.#stopping
    }
    const stopped = (async (): Promise<AudioRecorderFinalSegment | null> => {
      try {
        return this.#claimFinal(await ipc.call('plugin:recording|stop_recording', {}))
      } finally {
        this.#state.set('idle')
      }
    })().finally(() => {
      this.#stopping = null
    })
    this.#stopping = stopped
    return stopped
  }

  async cancel(): Promise<void> {
    // Also aborts a pending permission request natively.
    try {
      await this.#deps.ipc.call('plugin:recording|cancel_recording', {})
    } finally {
      this.#state.set('idle')
    }
  }

  status(): Promise<RecordingStatus> {
    return this.#deps.ipc.call('plugin:recording|recording_status', {})
  }

  async listStaged(): Promise<StagedRecordingFile[]> {
    return (await this.#deps.ipc.call('plugin:recording|list_staged', {})).files
  }

  async deleteStaged(path: string): Promise<void> {
    await this.#deps.ipc.call('plugin:recording|delete_staged', { request: { path } })
  }

  claimStaged(path: string): void {
    this.#claimed.add(path)
  }

  releaseStaged(path: string): void {
    this.#claimed.delete(path)
  }

  isStagedClaimed(path: string): boolean {
    return this.#claimed.has(path)
  }

  async actionsReady(options?: { signal?: AbortSignal }): Promise<void> {
    const { ipc } = this.#deps
    // A queued action is delivered on this call, so the `nativeAction`
    // listener must be registered first.
    const probe = recordingNativeActionEvent(ipc, noop)
    try {
      await probe.ready
    } finally {
      probe.unlisten()
    }
    if (options?.signal?.aborted === true) {
      return
    }
    await ipc.call('plugin:recording|actions_ready', {})
  }

  async actionPerformed(): Promise<void> {
    await this.#deps.ipc.call('plugin:recording|action_performed', {})
  }

  subscribeLevel(listener: (event: RecordingLevelEvent) => void): Unlisten {
    return this.#levelEvents.subscribe(listener)
  }

  subscribeSegment(listener: (segment: AudioRecorderSegment) => void): Unlisten {
    return this.#segmentEvents.subscribe(listener)
  }

  subscribeStopped(listener: (stopped: AudioRecorderStopped) => void): Unlisten {
    return this.#stoppedEvents.subscribe(listener)
  }

  // The plugin schedules reminders as notifications itself.
  subscribeReminder(): Unlisten {
    return noop
  }

  subscribeNativeAction(listener: (event: RecordingNativeActionEvent) => void): Unlisten {
    return this.#nativeActionEvents.subscribe(listener)
  }

  /**
   * Claim a finished session's last segment, or drop it as a misclick. Only a
   * one-segment session can be too short to keep: a later segment carries
   * the end marker the session needs to close.
   */
  #claimFinal(stop: RecordingStopResponse): AudioRecorderFinalSegment | null {
    this.#claimed.add(stop.path)
    if (stop.part === 1 && stop.durationMs < MIN_RECORDING_DURATION_MS) {
      void this.#deleteMisclick(stop.path)
      this.#claimed.delete(stop.path)
      return null
    }
    return {
      audio: { kind: 'staged', path: stop.path },
      mimeType: NATIVE_RECORDING_MIME,
      sessionStartedMs: stop.sessionStartedMs,
      part: stop.part,
      end: true,
      durationMs: stop.durationMs,
    }
  }

  /**
   * Delete the staged file of a misclick. A failure is logged and the file stays.
   */
  async #deleteMisclick(path: string): Promise<void> {
    try {
      await this.deleteStaged(path)
    } catch (cause) {
      this.#deps.logger.warn('deleting a misclick recording failed:', cause)
    }
  }
}

/**
 * The recorder over the `plugin:recording` commands. Capture is native:
 * the iOS app writes straight into a staging directory it owns, rotates
 * segments and schedules reminders itself, and finalizes the file on
 * interruptions without JS. This service presents that state and claims the
 * staged files it hands out.
 */
export function createNativeAudioRecorder(deps: NativeAudioRecorderDeps): AudioRecorderService {
  return new NativeAudioRecorderImpl(deps)
}
