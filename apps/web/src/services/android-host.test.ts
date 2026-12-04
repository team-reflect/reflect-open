import { describe, expect, it } from 'vitest'
import { createTestLoggerService } from '@reflect/core/testing'
import { createAndroidHost, type AndroidMessagePort } from './android-host.ts'

const encoder = new TextEncoder()

interface FakePort extends AndroidMessagePort {
  readonly sent: (string | ArrayBuffer)[]
  receive(data: string | ArrayBuffer): void
}

function createFakePort(): FakePort {
  const port: FakePort = {
    sent: [],
    onmessage: null,
    postMessage: (message) => {
      port.sent.push(message)
    },
    receive: (data) => {
      port.onmessage?.(new MessageEvent('message', { data }))
    },
  }
  return port
}

function connect() {
  const port = createFakePort()
  const host = createAndroidHost(port, createTestLoggerService())
  return { port, ipc: host.ipc }
}

/**
 * The bytes of `parts`: numbers as they are, strings as UTF-8.
 */
function bytes(...parts: (number[] | string)[]): Uint8Array {
  return new Uint8Array(
    parts.flatMap((part) => (typeof part === 'string' ? [...encoder.encode(part)] : part)),
  )
}

/**
 * A reply frame: `[u32 id][u8 status][payload]`.
 */
function reply(id: number, status: number, payload: Uint8Array): ArrayBuffer {
  const frame = new Uint8Array(5 + payload.length)
  new DataView(frame.buffer).setUint32(0, id, true)
  frame[4] = status
  frame.set(payload, 5)
  return frame.buffer
}

describe('createAndroidHost', () => {
  it('tells the shell that the page takes events', () => {
    const { port } = connect()

    expect(port.onmessage).not.toBeNull()
    expect(port.sent).toEqual(['ready'])
  })

  it('sends a JSON command as a frame without headers', () => {
    const { port, ipc } = connect()

    void ipc.invoke('ping', { a: 1 })

    expect(new Uint8Array(port.sent[1] as ArrayBuffer)).toEqual(
      // id, command length, command, headers length, args
      bytes([1, 0, 0, 0], [4, 0], 'ping', [0, 0, 0, 0], '{"a":1}'),
    )
  })

  it('sends a binary command with its headers as JSON and its body as raw bytes', () => {
    const { port, ipc } = connect()

    void ipc.invokeBinary!('up', new Uint8Array([7, 8, 9]), { 'x-id': 'u1' })

    expect(new Uint8Array(port.sent[1] as ArrayBuffer)).toEqual(
      // id, command length, command, headers length, headers, body
      bytes([1, 0, 0, 0], [2, 0], 'up', [13, 0, 0, 0], '{"x-id":"u1"}', [7, 8, 9]),
    )
  })

  it('numbers the calls and settles each with the reply of its id', async () => {
    const { port, ipc } = connect()
    const first = ipc.invoke('app_version', {})
    const second = ipc.invoke('app_version', {})

    port.receive(reply(2, 0, encoder.encode('"second"')))
    port.receive(reply(1, 0, encoder.encode('{"text":"# Today"}')))

    await expect(first).resolves.toEqual({ text: '# Today' })
    await expect(second).resolves.toBe('second')
  })

  it('resolves a bytes reply with an `ArrayBuffer`', async () => {
    const { port, ipc } = connect()
    const call = ipc.invoke('asset_read_binary', {})

    port.receive(reply(1, 1, new Uint8Array([7, 8])))

    const answer = await call
    expect(answer).toBeInstanceOf(ArrayBuffer)
    expect(new Uint8Array(answer as ArrayBuffer)).toEqual(new Uint8Array([7, 8]))
  })

  it('rejects with the `{ kind, message }` of an error reply', async () => {
    const { port, ipc } = connect()
    const call = ipc.invoke('note_read', { path: 'gone.md' })

    port.receive(reply(1, 2, encoder.encode('{"kind":"notFound","message":"no such note"}')))

    await expect(call).rejects.toMatchObject({ kind: 'notFound', message: 'no such note' })
  })

  it('rejects with a `parse` error for a JSON reply that is not JSON', async () => {
    const { port, ipc } = connect()
    const call = ipc.invoke('app_version', {})

    port.receive(reply(1, 0, encoder.encode('<html>')))

    await expect(call).rejects.toMatchObject({ kind: 'parse' })
  })

  it('rejects a call larger than the message limit without sending it', async () => {
    const { port, ipc } = connect()

    const call = ipc.invokeBinary!('up', new Uint8Array(16 * 1024 * 1024), {})

    await expect(call).rejects.toMatchObject({ kind: 'io' })
    expect(port.sent).toEqual(['ready'])
  })

  it('delivers events and plugin events to their listeners', async () => {
    const { port, ipc } = connect()
    const seen: unknown[] = []
    await ipc.listen('host:open-url', (payload) => {
      seen.push(payload)
    })
    await ipc.listenPlugin!('recording', 'level', (payload) => {
      seen.push(payload)
    })

    port.receive('host:open-url\n["reflect://open?path=a.md"]')
    port.receive('plugin:recording:level\n{"level":0.5}')

    expect(seen).toEqual([['reflect://open?path=a.md'], { level: 0.5 }])
  })
})
