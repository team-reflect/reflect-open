import { AppError, type HttpService, type IpcBridge } from '@reflect/core'
import { noop } from '@ocavue/utils'
import { z } from 'zod'

const responseHeadSchema = z.object({
  stream: z.number(),
  status: z.number(),
  statusText: z.string(),
  headers: z.array(z.tuple([z.string(), z.string()])),
})

type ResponseHead = z.infer<typeof responseHeadSchema>

const NULL_BODY_STATUSES = new Set([204, 205, 304])

const unreadBodies = new FinalizationRegistry<() => Promise<void>>((cancel) => void cancel())

function parseResponseHead(reply: unknown): ResponseHead {
  const head = responseHeadSchema.safeParse(reply)
  if (!head.success) {
    throw new AppError('parse', `unexpected "host.http_start" reply: ${head.error.message}`)
  }
  return head.data
}

/**
 * Settles as `promise`, or rejects with the abort reason when `signal` aborts first.
 */
function settleUnlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const result = Promise.withResolvers<T>()
  const settled = new AbortController()
  signal.addEventListener('abort', () => result.reject(signal.reason), {
    once: true,
    signal: settled.signal,
  })
  void promise.then(result.resolve, result.reject).finally(() => settled.abort())
  return result.promise
}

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
      const cancelNative = (stream: number): Promise<void> => {
        return transport.invoke('host.http_cancel', { stream }).then(noop)
      }
      const started = transport
        .invokeBinary('host.http_start', body, {
          url: request.url,
          method: request.method,
          headers: JSON.stringify([...request.headers]),
        })
        .then(parseResponseHead)
      let head: ResponseHead
      try {
        head = await settleUnlessAborted(started, signal)
      } catch (error) {
        // `host.http_start` answers after the headers arrive. The native request ends then.
        void started.then((late) => cancelNative(late.stream), noop)
        throw error
      }
      const { stream: id, ...responseInit } = head
      if (NULL_BODY_STATUSES.has(responseInit.status)) {
        void cancelNative(id)
        return new Response(null, responseInit)
      }
      const bodyEnd = new AbortController()
      const release = (): void => {
        bodyEnd.abort()
        unreadBodies.unregister(stream)
      }

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          signal.addEventListener(
            'abort',
            () => {
              controller.error(signal.reason)
              release()
              void cancelNative(id)
            },
            { once: true, signal: bodyEnd.signal },
          )
        },
        async pull(controller) {
          try {
            const chunk = await transport.invoke('host.http_read', { stream: id })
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
            throw error
          }
        },
        cancel: () => {
          release()
          return cancelNative(id)
        },
      })
      unreadBodies.register(stream, () => cancelNative(id), stream)
      return new Response(stream, responseInit)
    },
  }
}
