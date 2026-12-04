import type { LoggerService, Unlisten } from '@reflect/core'

type Handler = (payload: unknown) => void

/**
 * The most events of one name that wait for their first listener.
 */
const PENDING_LIMIT = 64

/**
 * The events of the native shell. The shell delivers an event with
 * `dispatch(name, payload)`, and every handler of `name` runs. An event whose
 * name has no listener yet waits: the first listener of that name gets the
 * waiting events in order, before any later event.
 */
export interface HostEvents {
  /**
   * Subscribe to a shell event; returns the unsubscribe.
   */
  on(name: string, handler: Handler): Unlisten
  /**
   * Deliver one event of the shell.
   */
  dispatch(name: string, payload: unknown): void
}

export function createHostEvents(logger: LoggerService): HostEvents {
  const listeners = new Map<string, Set<Handler>>()
  const pending = new Map<string, unknown[]>()

  function run(name: string, handler: Handler, payload: unknown): void {
    try {
      handler(payload)
    } catch (error) {
      logger.error(`A listener of "${name}" threw`, error)
    }
  }

  return {
    on(name, handler) {
      let handlers = listeners.get(name)
      if (handlers === undefined) {
        handlers = new Set()
        listeners.set(name, handlers)
      }
      handlers.add(handler)
      const waiting = pending.get(name)
      if (waiting !== undefined) {
        pending.delete(name)
        queueMicrotask(() => {
          for (const payload of waiting) {
            if (handlers.has(handler)) {
              run(name, handler, payload)
            }
          }
        })
      }
      return () => {
        handlers.delete(handler)
      }
    },
    dispatch(name, payload) {
      const handlers = listeners.get(name)
      if (handlers === undefined || handlers.size === 0) {
        const waiting = pending.get(name) ?? []
        waiting.push(payload)
        if (waiting.length > PENDING_LIMIT) {
          waiting.shift()
        }
        pending.set(name, waiting)
        return
      }
      for (const handler of handlers) {
        run(name, handler, payload)
      }
    },
  }
}
