import { AppError, type HttpService, type IpcBridge } from '@reflect/core'
import { noop } from '@ocavue/utils'
import { z } from 'zod'

const responseHeadSchema = z.object({
  stream: z.number(),
  status: z.number(),
  statusText: z.string(),
  headers: z.array(z.tuple([z.string(), z.string()])),
})

const NULL_BODY_STATUSES = new Set([204, 205, 304])

const unreadBodies = new FinalizationRegistry<() => Promise<void>>((cancel) => void cancel())

/**
 * HTTP through the Android shell's `host.http_*` commands. The shell sends the
 * request from native code, so webview CORS does not apply, and the page pulls
 * the response body chunk by chunk. Aborting the request's signal, or the
 * garbage collection of an unfinished body, cancels the native request.
 */
export function createAndroidHttpService(transport: IpcBridge): HttpService {
  return {
    fetch: async (input, init) => {
      if (transport.invokeBinary === undefined) {
        throw new AppError('unknown', 'the Android transport has no binary calls')
      }
      const request = new Request(input, init)
      const { signal } = request
      const body = new Uint8Array(await request.arrayBuffer())
      signal.throwIfAborted()
      const head = responseHeadSchema.safeParse(
        await transport.invokeBinary('host.http_start', body, {
          url: request.url,
          method: request.method,
          headers: JSON.stringify([...request.headers]),
        }),
      )
      if (!head.success) {
        throw new AppError('parse', `unexpected "host.http_start" reply: ${head.error.message}`)
      }
      const { stream: id, ...responseInit } = head.data
      const cancelNative = (): Promise<void> => {
        return transport.invoke('host.http_cancel', { stream: id }).then(noop)
      }
      // `host.http_start` answers after the headers arrive, so an abort while
      // it was pending cancels here.
      if (signal.aborted || NULL_BODY_STATUSES.has(responseInit.status)) {
        void cancelNative()
        signal.throwIfAborted()
        return new Response(null, responseInit)
      }
      const bodyEnd = new AbortController()
      signal.addEventListener('abort', () => void cancelNative(), {
        once: true,
        signal: bodyEnd.signal,
      })

      const release = (): void => {
        bodyEnd.abort()
        unreadBodies.unregister(stream)
      }

      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const chunk = await transport.invoke('host.http_read', { stream: id })
            // The abort closes the native stream, so the read fails or ends: report the abort.
            signal.throwIfAborted()
            if (!(chunk instanceof ArrayBuffer)) {
              throw new AppError('parse', '"host.http_read" answered no bytes')
            }
            if (chunk.byteLength > 0) {
              controller.enqueue(new Uint8Array(chunk))
              return
            }
            controller.close()
            release()
          } catch (error) {
            release()
            signal.throwIfAborted()
            throw error
          }
        },
        cancel: () => {
          release()
          return cancelNative()
        },
      })
      unreadBodies.register(stream, cancelNative, stream)
      return new Response(stream, responseInit)
    },
  }
}
