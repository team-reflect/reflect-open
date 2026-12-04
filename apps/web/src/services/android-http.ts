import { AppError, type HttpService, type IpcBridge } from '@reflect/core'
import { noop } from '@ocavue/utils'

interface ResponseHead {
  readonly stream: number
  readonly status: number
  readonly statusText: string
  readonly headers: [string, string][]
}

const NULL_BODY_STATUSES = new Set([204, 205, 304])

const unreadBodies = new FinalizationRegistry<() => Promise<void>>((cancel) => void cancel())

/**
 * HTTP through the Android shell's `host.http_*` commands. The shell sends the
 * request from native code, so webview CORS does not apply, and the page pulls
 * the response body chunk by chunk. Aborting the request's signal, or the
 * garbage collection of an unfinished body, cancels the native request.
 */
export function createAndroidHttpService(ipc: IpcBridge): HttpService {
  return {
    fetch: async (input, init) => {
      const request = new Request(input, init)
      const body = new Uint8Array(await request.arrayBuffer())
      request.signal.throwIfAborted()
      if (ipc.invokeBinary === undefined) {
        throw new AppError('unknown', 'the Android transport has no binary calls')
      }
      const head = (await ipc.invokeBinary('host.http_start', body, {
        url: request.url,
        method: request.method,
        headers: JSON.stringify([...request.headers]),
      })) as ResponseHead
      const cancel = (): Promise<void> => {
        return ipc.invoke('host.http_cancel', { stream: head.stream }).then(noop)
      }
      // `host.http_start` answers after the headers arrive, so an abort while
      // it was pending cancels here.
      if (request.signal.aborted) {
        void cancel()
      }
      request.signal.throwIfAborted()
      const responseInit = {
        status: head.status,
        statusText: head.statusText,
        headers: head.headers,
      }
      if (NULL_BODY_STATUSES.has(head.status)) {
        void cancel()
        return new Response(null, responseInit)
      }
      const bodyEnd = new AbortController()
      request.signal.addEventListener('abort', () => void cancel(), {
        once: true,
        signal: bodyEnd.signal,
      })

      const release = (): void => {
        bodyEnd.abort()
        unreadBodies.unregister(stream)
      }

      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          // The abort closes the native stream, so the read fails or ends: report the abort.
          let chunk: ArrayBuffer
          try {
            chunk = (await ipc.invoke('host.http_read', { stream: head.stream })) as ArrayBuffer
            request.signal.throwIfAborted()
          } catch (error) {
            release()
            request.signal.throwIfAborted()
            throw error
          }
          if (chunk.byteLength === 0) {
            controller.close()
            release()
          } else {
            controller.enqueue(new Uint8Array(chunk))
          }
        },
        cancel: () => {
          release()
          return cancel()
        },
      })
      unreadBodies.register(stream, cancel, stream)
      return new Response(stream, responseInit)
    },
  }
}
