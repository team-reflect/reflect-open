import { AppError, toAppError, type IpcBridge, type LoggerService } from '@reflect/core'
import { createHostEvents } from '@/services/host-events.ts'

/**
 * The message port that the Android shell injects as `window.reflectHost`
 * with `addWebMessageListener`. Its presence tells that the Android shell
 * hosts the page.
 */
export interface AndroidMessagePort {
  postMessage(message: string | ArrayBuffer): void
  onmessage: ((event: MessageEvent<string | ArrayBuffer>) => void) | null
}

declare global {
  interface Window {
    reflectHost?: AndroidMessagePort | undefined
  }
}

const STATUS_JSON = 0
const STATUS_BYTES = 1

/**
 * The largest frame in either direction, the same as `MAX_FRAME_BYTES` in `HostBridge.kt`.
 */
const MAX_FRAME_BYTES = 16 * 1024 * 1024

/**
 * Encode a call as
 * `[u32 id][u16 commandLength][command][u32 headersLength][headers JSON][body]`,
 * little-endian.
 */
function encodeCall(
  id: number,
  command: Uint8Array,
  headers: Uint8Array,
  body: Uint8Array,
): ArrayBuffer {
  const headersAt = 4 + 2 + command.length + 4
  const frame = new Uint8Array(headersAt + headers.length + body.length)
  const view = new DataView(frame.buffer)
  view.setUint32(0, id, true)
  view.setUint16(4, command.length, true)
  frame.set(command, 6)
  view.setUint32(headersAt - 4, headers.length, true)
  frame.set(headers, headersAt)
  frame.set(body, headersAt + headers.length)
  return frame.buffer
}

/**
 * Connect to the Android shell through `port`, then tell the shell that the
 * page takes events.
 *
 * A JSON command is a call with no headers and the JSON args as its body. The
 * shell answers `[u32 id][u8 status][payload]`: JSON (status 0), raw bytes
 * (status 1), or a `{ kind, message }` error (status 2). An event is the
 * string `<name>\n<payload JSON>`.
 */
export function createAndroidIpcTransport(
  port: AndroidMessagePort,
  logger: LoggerService,
): IpcBridge {
  const events = createHostEvents(logger)
  const pending = new Map<number, PromiseWithResolvers<unknown>>()
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let nextId = 1

  port.onmessage = ({ data }) => {
    if (typeof data === 'string') {
      const split = data.indexOf('\n')
      events.dispatch(data.slice(0, split), JSON.parse(data.slice(split + 1)))
      return
    }
    const view = new DataView(data)
    const id = view.getUint32(0, true)
    const call = pending.get(id)
    if (call === undefined) {
      return
    }
    pending.delete(id)
    const status = view.getUint8(4)
    const payload = data.slice(5)
    if (status === STATUS_BYTES) {
      call.resolve(payload)
      return
    }
    const value: unknown = JSON.parse(decoder.decode(payload))
    if (status === STATUS_JSON) {
      call.resolve(value)
    } else {
      call.reject(toAppError(value))
    }
  }
  port.postMessage('ready')

  async function send(command: string, headers: Uint8Array, body: Uint8Array): Promise<unknown> {
    const id = nextId
    nextId += 1
    const frame = encodeCall(id, encoder.encode(command), headers, body)
    if (frame.byteLength > MAX_FRAME_BYTES) {
      throw new AppError(
        'io',
        `the call "${command}" is larger than ${MAX_FRAME_BYTES / 2 ** 20} MiB`,
      )
    }
    const call = Promise.withResolvers<unknown>()
    pending.set(id, call)
    port.postMessage(frame)
    return await call.promise
  }

  return {
    invoke: (command, args) => {
      return send(command, new Uint8Array(), encoder.encode(JSON.stringify(args)))
    },
    invokeBinary: (command, body, headers) => {
      return send(command, encoder.encode(JSON.stringify(headers)), body)
    },
    listen: (event, handler) => {
      return Promise.resolve(events.on(event, handler))
    },
    listenPlugin: (plugin, event, handler) => {
      events.on(`plugin:${plugin}:${event}`, handler)
      return Promise.resolve()
    },
  }
}
