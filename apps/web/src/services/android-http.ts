import { AppError, type HttpService, type IpcBridge } from '@reflect/core'
import { z } from 'zod'

const responseHeadSchema = z.object({
  stream: z.number(),
  status: z.number(),
  statusText: z.string(),
  headers: z.array(z.tuple([z.string(), z.string()])),
})

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])

/**
 * HTTP through the Android shell's `host.http_*` commands. The shell sends the
 * request from native code, so webview CORS does not apply, and the page pulls
 * the response body chunk by chunk. Aborting the request's signal cancels the
 * native request.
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
      const head = responseHeadSchema.parse(
        await ipc.invokeBinary('host.http_start', body, {
          url: request.url,
          method: request.method,
          headers: JSON.stringify([...request.headers]),
        }),
      )

      let open = true
      const cancel = async (): Promise<void> => {
        if (!open) {
          return
        }
        open = false
        try {
          await ipc.invoke('host.http_cancel', { stream: head.stream })
        } catch {
          // The shell drops a stream once it ends, so a late cancel finds none.
        }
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
      request.signal.addEventListener('abort', () => void cancel(), { once: true })

      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          request.signal.throwIfAborted()
          const chunk = await ipc.invoke('host.http_read', { stream: head.stream })
          request.signal.throwIfAborted()
          if (!(chunk instanceof ArrayBuffer)) {
            throw new AppError('parse', 'the Android shell answered no bytes for `host.http_read`')
          }
          if (chunk.byteLength === 0) {
            open = false
            controller.close()
          } else {
            controller.enqueue(new Uint8Array(chunk))
          }
        },
        cancel,
      })
      return new Response(stream, responseInit)
    },
  }
}
