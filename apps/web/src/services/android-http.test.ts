import { describe, expect, it, vi } from 'vitest'
import { AppError, type IpcBridge } from '@reflect/core'
import { noop } from '@ocavue/utils'
import { createAndroidHttpService } from './android-http.ts'

interface Call {
  command: string
  args?: Record<string, unknown> | undefined
  body?: Uint8Array | undefined
  headers?: Record<string, string> | undefined
}

const HEAD = {
  stream: 7,
  status: 200,
  statusText: 'OK',
  headers: [['content-type', 'text/event-stream']],
}

interface ShellOptions {
  head?: typeof HEAD | undefined
  chunks?: string[] | undefined
  startGate?: Promise<void> | undefined
  holdReads?: boolean | undefined
}

/**
 * A shell that answers `host.http_start` with `head` and each `host.http_read`
 * with the next of `chunks`, then with an empty chunk. With `holdReads`, a
 * read waits until `host.http_cancel` and then fails, as the closed native
 * connection does.
 */
function createShell(options: ShellOptions) {
  const calls: Call[] = []
  const chunks = [...(options.chunks ?? [])]
  const encoder = new TextEncoder()
  const cancelled = Promise.withResolvers<void>()
  const ipc: IpcBridge = {
    invoke: async (command, args) => {
      calls.push({ command, args })
      if (command === 'host.http_cancel') {
        cancelled.resolve()
      }
      if (command !== 'host.http_read') {
        return null
      }
      if (options.holdReads) {
        await cancelled.promise
        throw new AppError('network', 'java.net.SocketException: Socket closed')
      }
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
  it('sends the request and streams the response chunk by chunk', async () => {
    const shell = createShell({ chunks: ['data: a\n\n', 'data: b\n\n'] })

    const response = await createAndroidHttpService(shell.ipc).fetch(
      'https://api.openai.com/v1/responses',
      { method: 'POST', headers: { authorization: 'Bearer sk-test' }, body: 'hi' },
    )

    expect(shell.calls[0]).toEqual({
      command: 'host.http_start',
      body: new TextEncoder().encode('hi'),
      headers: {
        url: 'https://api.openai.com/v1/responses',
        method: 'POST',
        headers: '[["authorization","Bearer sk-test"],["content-type","text/plain;charset=UTF-8"]]',
      },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    expect(await response.text()).toBe('data: a\n\ndata: b\n\n')
    expect(shell.commands().slice(1)).toEqual([
      'host.http_read',
      'host.http_read',
      'host.http_read',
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

    await expect(response).rejects.toMatchObject({ name: 'AbortError' })
    gate.resolve()
    await vi.waitFor(() => {
      expect(shell.commands()).toEqual(['host.http_start', 'host.http_cancel'])
    })
  })

  it('fails a buffered body on an abort', async () => {
    const shell = createShell({ chunks: ['a'] })
    const controller = new AbortController()

    const response = await createAndroidHttpService(shell.ipc).fetch('https://example.com/a', {
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(shell.commands()).toContain('host.http_read'))
    controller.abort()

    await expect(response.text()).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('cancels the native request and fails the body with an abort while reading', async () => {
    const shell = createShell({ holdReads: true })
    const controller = new AbortController()

    const response = await createAndroidHttpService(shell.ipc).fetch('https://example.com/a', {
      signal: controller.signal,
    })
    const read = response.text()
    await vi.waitFor(() => expect(shell.commands()).toContain('host.http_read'))
    controller.abort()

    await expect(read).rejects.toMatchObject({ name: 'AbortError' })
    expect(shell.commands()).toEqual(['host.http_start', 'host.http_read', 'host.http_cancel'])
  })

  it('cancels the native request when the reader cancels the body', async () => {
    const shell = createShell({ chunks: ['a', 'b'] })

    const response = await createAndroidHttpService(shell.ipc).fetch('https://example.com/a')
    await response.body!.cancel()

    expect(shell.commands()).toEqual(['host.http_start', 'host.http_read', 'host.http_cancel'])
  })

  it('keeps the native stream after the body ends and the signal aborts later', async () => {
    const shell = createShell({ chunks: ['done'] })
    const controller = new AbortController()

    const response = await createAndroidHttpService(shell.ipc).fetch('https://example.com/a', {
      signal: controller.signal,
    })
    expect(await response.text()).toBe('done')
    controller.abort()

    expect(shell.commands()).not.toContain('host.http_cancel')
  })
})
