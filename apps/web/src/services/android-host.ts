import { AppError, toAppError, type IpcBridge, type LoggerService } from '@reflect/core'
import { createHostEvents, type HostEvents } from '@/services/host-events.ts'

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

/**
 * The calls and the events of the Android shell, over its one message port.
 */
export interface AndroidHost {
  readonly ipc: IpcBridge
  readonly events: HostEvents
}

const STATUS_BYTES = 1
const STATUS_ERROR = 2

/**
 * The largest message that the WebView message port carries.
 */
const MAX_FRAME_BYTES = 16 * 1024 * 1024

const NO_HEADERS = new Uint8Array(0)

/**
 * Connect to the Android shell through `port`, then tell the shell that the
 * page takes events.
 *
 * A call is an `ArrayBuffer` frame
 * `[u32 id][u16 commandLength][command][u32 headersLength][headers JSON][body]`,
 * little-endian. A JSON command has no headers and the JSON args as its body.
 * The shell answers `[u32 id][u8 status][payload]`: JSON, raw bytes, or a
 * `{ kind, message }` error. An event is the string `<name>\n<payload JSON>`.
 */
export function createAndroidHost(port: AndroidMessagePort, logger: LoggerService): AndroidHost {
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
    let value: unknown
    try {
      value = JSON.parse(decoder.decode(payload))
    } catch (error) {
      call.reject(new AppError('parse', 'the Android shell answered no JSON', { cause: error }))
      return
    }
    if (status === STATUS_ERROR) {
      call.reject(toAppError(value))
    } else {
      call.resolve(value)
    }
  }

  function send(command: string, headers: Uint8Array, body: Uint8Array): Promise<unknown> {
    const name = encoder.encode(command)
    const frame = new Uint8Array(10 + name.length + headers.length + body.length)
    if (frame.length > MAX_FRAME_BYTES) {
      return Promise.reject(
        new AppError('io', `the call "${command}" is larger than ${MAX_FRAME_BYTES} bytes`),
      )
    }
    const id = nextId
    nextId += 1
    const view = new DataView(frame.buffer)
    view.setUint32(0, id, true)
    view.setUint16(4, name.length, true)
    frame.set(name, 6)
    view.setUint32(6 + name.length, headers.length, true)
    frame.set(headers, 10 + name.length)
    frame.set(body, 10 + name.length + headers.length)
    const call = Promise.withResolvers<unknown>()
    pending.set(id, call)
    port.postMessage(frame.buffer)
    return call.promise
  }

  const ipc: IpcBridge = {
    invoke: (command, args) => {
      return send(command, NO_HEADERS, encoder.encode(JSON.stringify(args)))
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

  port.postMessage('ready')
  return { ipc, events }
}
