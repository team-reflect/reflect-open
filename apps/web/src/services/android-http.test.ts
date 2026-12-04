import { describe, expect, it, vi } from 'vitest'
import type { IpcBridge } from '@reflect/core'
import { noop } from '@ocavue/utils'
import { createAndroidHttpService } from './android-http.ts'

interface Call {
  command: string
  args?: Record<string, unknown>
  body?: Uint8Array
  headers?: Record<string, string>
}

const HEAD = {
  stream: 7,
  status: 200,
  statusText: 'OK',
  url: 'https://example.com/stream',
  headers: [['content-type', 'text/event-stream']],
}

interface ShellOptions {
  head?: object
  chunks?: string[]
  /**
   * Holds the answer of `host.http_start` until it resolves.
   */
  startGate?: Promise<void>
  /**
   * Holds the answers of `host.http_read` until it resolves.
   */
  readGate?: Promise<void>
}

/**
 * A shell that answers `host.http_start` with `head` and each `host.http_read`
 * with the next of `chunks`, then with an empty chunk.
 */
function createShell(options: ShellOptions) {
  const calls: Call[] = []
  const chunks = [...(options.chunks ?? [])]
  const encoder = new TextEncoder()
  const ipc: IpcBridge = {
    invoke: async (command, args) => {
      calls.push({ command, args })
      if (command !== 'host.http_read') {
        return null
      }
      await options.readGate
      return encoder.encode(chunks.shift() ?? '').buffer
    },
    invokeBinary: async (command, body, headers) => {
      calls.push({ command, body, headers })
      await options.startGate
      return options.head ?? HEAD
    },
    listen: () => Promise.resolve(noop),
  }
  return { ipc, calls, commands: () => calls.map((call) => call.command) }
}

describe('createAndroidHttpService', () => {
  it('starts the request with its target, method, headers and body', async () => {
    const shell = createShell({})

    await createAndroidHttpService(shell.ipc).fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { authorization: 'Bearer sk-test' },
      body: 'hi',
    })

    expect(shell.calls[0]).toEqual({
      command: 'host.http_start',
      body: new TextEncoder().encode('hi'),
      headers: {
        url: 'https://api.openai.com/v1/responses',
        method: 'POST',
        headers: '[["authorization","Bearer sk-test"],["content-type","text/plain;charset=UTF-8"]]',
      },
    })
  })

  it('answers with the status and headers of the head', async () => {
    const shell = createShell({ head: { ...HEAD, status: 404, statusText: 'Not Found' } })

    const response = await createAndroidHttpService(shell.ipc).fetch('https://example.com/a')

    expect(response.status).toBe(404)
    expect(response.statusText).toBe('Not Found')
    expect(response.headers.get('content-type')).toBe('text/event-stream')
  })

  it('reads the body chunk by chunk until an empty chunk', async () => {
    const shell = createShell({ chunks: ['data: a\n\n', 'data: b\n\n'] })

    const response = await createAndroidHttpService(shell.ipc).fetch('https://example.com/a')

    expect(await response.text()).toBe('data: a\n\ndata: b\n\n')
    expect(shell.calls.slice(1)).toEqual([
      { command: 'host.http_read', args: { stream: 7 } },
      { command: 'host.http_read', args: { stream: 7 } },
      { command: 'host.http_read', args: { stream: 7 } },
    ])
  })

  it('answers a null-body status without a body and ends the native stream', async () => {
    const shell = createShell({ head: { ...HEAD, status: 204, statusText: 'No Content' } })

    const response = await createAndroidHttpService(shell.ipc).fetch('https://example.com/a')

    expect(response.status).toBe(204)
    expect(response.body).toBeNull()
    expect(shell.calls[1]).toEqual({ command: 'host.http_cancel', args: { stream: 7 } })
  })

  it('cancels the native request on an abort before the head arrives', async () => {
    const gate = Promise.withResolvers<void>()
    const shell = createShell({ startGate: gate.promise })
    const controller = new AbortController()

    const response = createAndroidHttpService(shell.ipc).fetch('https://example.com/a', {
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(shell.commands()).toEqual(['host.http_start']))
    controller.abort()
    gate.resolve()

    await expect(response).rejects.toMatchObject({ name: 'AbortError' })
    expect(shell.commands()).toEqual(['host.http_start', 'host.http_cancel'])
  })

  it('cancels the native request and fails the body on an abort while reading', async () => {
    const gate = Promise.withResolvers<void>()
    const shell = createShell({ chunks: ['data: a\n\n'], readGate: gate.promise })
    const controller = new AbortController()

    const response = await createAndroidHttpService(shell.ipc).fetch('https://example.com/a', {
      signal: controller.signal,
    })
    const read = response.text()
    controller.abort()
    gate.resolve()

    await expect(read).rejects.toMatchObject({ name: 'AbortError' })
    expect(shell.commands()).toEqual(['host.http_start', 'host.http_read', 'host.http_cancel'])
  })

  it('cancels the native request when the reader cancels the body', async () => {
    const shell = createShell({ chunks: ['data: a\n\n'] })

    const response = await createAndroidHttpService(shell.ipc).fetch('https://example.com/a')
    await response.body?.cancel()

    expect(shell.commands().at(-1)).toBe('host.http_cancel')
  })
})
