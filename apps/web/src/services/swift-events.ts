import { AppError, type LoggerService, type Unlisten } from '@reflect/core'
import { createHostEvents, type HostEvents } from '@/services/host-events.ts'

/**
 * The script message handler of the Swift shell. Its presence tells that the
 * Swift shell hosts the page.
 */
export interface SwiftMessageHandler {
  postMessage(message: unknown): void
}

declare global {
  interface Window {
    __reflectHost?: Pick<HostEvents, 'dispatch'> | undefined
    webkit?: { messageHandlers?: { reflectHost?: SwiftMessageHandler | undefined } | undefined }
  }
}

let hostEvents: HostEvents | undefined

/**
 * Give the Swift shell `target.__reflectHost.dispatch` and tell it that the
 * page takes events. The shell keeps its events until then.
 */
export function installHostEvents(target: Window, logger: LoggerService): void {
  const events = createHostEvents(logger)
  hostEvents = events
  target.__reflectHost = {
    dispatch: (name, payload) => {
      events.dispatch(name, payload)
    },
  }
  target.webkit?.messageHandlers?.reflectHost?.postMessage('ready')
}

/**
 * Subscribe to an event of the Swift shell. Throws an `io` error before
 * `installHostEvents`.
 */
export function listenHostEvent(name: string, handler: (payload: unknown) => void): Unlisten {
  if (hostEvents === undefined) {
    throw new AppError('io', `no Swift host delivers "${name}"`)
  }
  return hostEvents.on(name, handler)
}
