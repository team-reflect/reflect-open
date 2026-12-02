import { returnNull } from '@ocavue/utils'
import type { LocalCliStatus, LocalCliStreamEvent } from '@reflect/types'
import { describe, expect, it, vi } from 'vitest'
import { AppError } from '../../errors.ts'
import type { Settings } from '../../settings/schema.ts'
import {
  createTestIdService,
  createTestIpcBridgeService,
  createTestLoggerService,
  createTestPlatformService,
  createTestSettingsService,
} from '../../testing/index.ts'
import { createLocalCliService, LOCAL_CLI_EVENT, reconcileTrailingText } from './service.ts'

const CLAUDE_STATUS: LocalCliStatus = {
  provider: 'claude-code',
  installed: true,
  authenticated: true,
  binaryPath: '/opt/homebrew/bin/claude',
  authMethod: 'claude.ai',
  subscriptionLabel: 'Max',
  models: [],
}

const CODEX_STATUS: LocalCliStatus = {
  provider: 'codex',
  installed: true,
  authenticated: true,
  binaryPath: '/opt/homebrew/bin/codex',
  authMethod: 'ChatGPT',
  subscriptionLabel: null,
  models: ['gpt-5.4', 'o3'],
}

function createHarness(
  options: {
    isMacosDesktop?: boolean
    settings?: Partial<Settings>
    detect?: () => unknown
  } = {},
) {
  const logger = createTestLoggerService()
  const ipc = createTestIpcBridgeService({ logger })
  if (options.detect !== undefined) {
    ipc.onCommand('local_cli_detect', options.detect)
  } else {
    ipc.onCommand('local_cli_detect', () => [CLAUDE_STATUS])
  }
  ipc.onCommand('local_cli_cancel', returnNull)

  const settings = createTestSettingsService(options.settings)
  const platform = createTestPlatformService({
    isMacosDesktop: options.isMacosDesktop ?? true,
  })
  const id = createTestIdService()
  const service = createLocalCliService({ ipc, platform, settings, id, logger })
  return { service, ipc, settings, platform, id, logger }
}

describe('reconcileTrailingText', () => {
  it('returns only the unemitted suffix when finalText extends streamedText', () => {
    expect(reconcileTrailingText('Hel', 'Hello')).toBe('lo')
    expect(reconcileTrailingText('Hello', 'Hello')).toBe('')
    expect(reconcileTrailingText('Hello', '')).toBe('')
    expect(reconcileTrailingText('Hello', 'World')).toBe('')
  })
})

describe('LocalCliService', () => {
  it('stays unavailable and never calls local_cli_detect on non-macOS platforms', async () => {
    const { service, ipc, settings } = createHarness({ isMacosDesktop: false })
    await settings.whenLoaded()

    expect(service.get()).toEqual({ status: 'unavailable', clis: [] })
    await expect(service.refresh()).resolves.toEqual([])
    expect(ipc.calls()).toEqual([])
  })

  it('stays lazy on construction and auto-detects on first read on macOS desktop', async () => {
    const { service, ipc, settings } = createHarness({
      detect: () => [CLAUDE_STATUS, CODEX_STATUS],
    })
    await Promise.resolve()
    expect(ipc.calls()).toEqual([])

    expect(service.get()).toEqual({ status: 'idle', clis: [] })
    await settings.whenLoaded()

    await vi.waitFor(() => {
      expect(service.get()).toEqual({
        status: 'ready',
        clis: [CLAUDE_STATUS, CODEX_STATUS],
      })
    })
    expect(ipc.calls().filter((call) => call.command === 'local_cli_detect')).toHaveLength(1)
  })

  it('skips startup detection when localCliEnabled is false, then detects when toggled on', async () => {
    const { service, ipc, settings } = createHarness({
      settings: { localCliEnabled: false },
      detect: () => [CLAUDE_STATUS],
    })
    await settings.whenLoaded()
    await Promise.resolve()

    expect(service.get()).toEqual({ status: 'idle', clis: [] })
    expect(ipc.calls().filter((call) => call.command === 'local_cli_detect')).toHaveLength(0)

    settings.update({ localCliEnabled: true })
    await vi.waitFor(() => {
      expect(service.get()).toEqual({ status: 'ready', clis: [CLAUDE_STATUS] })
    })
    expect(ipc.calls().filter((call) => call.command === 'local_cli_detect')).toHaveLength(1)
  })

  it('coalesces concurrent refresh() calls onto one IPC request', async () => {
    let releaseDetect!: (value: LocalCliStatus[]) => void
    const { service, ipc } = createHarness({
      settings: { localCliEnabled: false },
      detect: () => {
        return new Promise<LocalCliStatus[]>((resolve) => {
          releaseDetect = resolve
        })
      },
    })

    const first = service.refresh()
    const second = service.refresh()
    expect(service.get().status).toBe('detecting')
    expect(ipc.calls().filter((call) => call.command === 'local_cli_detect')).toHaveLength(1)

    releaseDetect([CLAUDE_STATUS])
    await expect(Promise.all([first, second])).resolves.toEqual([[CLAUDE_STATUS], [CLAUDE_STATUS]])
    expect(service.get()).toEqual({ status: 'ready', clis: [CLAUDE_STATUS] })
  })

  it('coalesces a synchronous refresh() triggered by a store subscriber during detecting', async () => {
    let releaseDetect!: (value: LocalCliStatus[]) => void
    const { service, ipc } = createHarness({
      settings: { localCliEnabled: false },
      detect: () => {
        return new Promise<LocalCliStatus[]>((resolve) => {
          releaseDetect = resolve
        })
      },
    })

    let nestedRefresh: Promise<readonly LocalCliStatus[]> | null = null
    const unsubscribe = service.subscribe(() => {
      if (service.get().status === 'detecting' && nestedRefresh === null) {
        nestedRefresh = service.refresh()
      }
    })

    const outerRefresh = service.refresh()
    expect(nestedRefresh).toBe(outerRefresh)
    expect(ipc.calls().filter((call) => call.command === 'local_cli_detect')).toHaveLength(1)

    releaseDetect([CLAUDE_STATUS])
    await expect(outerRefresh).resolves.toEqual([CLAUDE_STATUS])
    unsubscribe()
  })

  it('degrades gracefully to ready + empty list and logs a warning when detection fails', async () => {
    const { service, logger } = createHarness({
      settings: { localCliEnabled: false },
      detect: () => {
        throw new AppError('io', 'spawn failed')
      },
    })

    await expect(service.refresh()).resolves.toEqual([])
    expect(service.get()).toEqual({ status: 'ready', clis: [] })
    expect(logger.getWarnings()).toHaveLength(1)
  })

  it('subscribes before calling local_cli_run, filters by requestId, and yields streamed events', async () => {
    const { service, ipc, id, logger } = createHarness({ settings: { localCliEnabled: false } })

    ipc.onCommand('local_cli_run', (args) => {
      const request = args['request'] as { requestId: string }
      // Emit an unrelated event and a malformed event alongside the real stream.
      ipc.emit(LOCAL_CLI_EVENT, { type: 'textDelta', requestId: 'other-req', delta: 'noise' })
      ipc.emit(LOCAL_CLI_EVENT, { type: 'bogus' })
      ipc.emit(LOCAL_CLI_EVENT, { type: 'textDelta', requestId: request.requestId, delta: 'Hel' })
      ipc.emit(LOCAL_CLI_EVENT, { type: 'textDelta', requestId: request.requestId, delta: 'lo' })
      ipc.emit(LOCAL_CLI_EVENT, {
        type: 'done',
        requestId: request.requestId,
        text: 'Hello',
        inputTokens: 12,
        outputTokens: 5,
      })
      return { text: 'Hello', inputTokens: 12, outputTokens: 5 }
    })

    const events: LocalCliStreamEvent[] = []
    for await (const event of service.runStream({
      provider: 'claude-code',
      prompt: 'hi',
    })) {
      events.push(event)
    }

    const expectedRequestId = id.issued()[0]!
    expect(events).toEqual([
      { type: 'textDelta', requestId: expectedRequestId, delta: 'Hel' },
      { type: 'textDelta', requestId: expectedRequestId, delta: 'lo' },
      {
        type: 'done',
        requestId: expectedRequestId,
        text: 'Hello',
        inputTokens: 12,
        outputTokens: 5,
      },
    ])
    expect(logger.getWarnings()).toHaveLength(1)
  })

  it('synthesizes a terminal done or error event when local_cli_run settles without emitting one', async () => {
    const { service, ipc, id } = createHarness({ settings: { localCliEnabled: false } })

    ipc.onCommand('local_cli_run', () => ({
      text: 'from return value',
      inputTokens: 3,
      outputTokens: 4,
    }))

    const doneEvents: LocalCliStreamEvent[] = []
    for await (const event of service.runStream({ provider: 'codex', prompt: 'hi' })) {
      doneEvents.push(event)
    }
    expect(doneEvents).toEqual([
      {
        type: 'textDelta',
        requestId: id.issued()[0]!,
        delta: 'from return value',
      },
      {
        type: 'done',
        requestId: id.issued()[0]!,
        text: 'from return value',
        inputTokens: 3,
        outputTokens: 4,
      },
    ])

    ipc.onCommand('local_cli_run', () => {
      throw new AppError('auth', 'not logged in')
    })

    const errorEvents: LocalCliStreamEvent[] = []
    for await (const event of service.runStream({ provider: 'codex', prompt: 'hi' })) {
      errorEvents.push(event)
    }
    expect(errorEvents).toEqual([
      {
        type: 'error',
        requestId: id.issued()[1]!,
        kind: 'auth',
        message: 'not logged in',
      },
    ])
  })

  it('reconciles missing text suffix when local_cli_run resolves before final textDelta events arrive', async () => {
    const { service, ipc, id } = createHarness({ settings: { localCliEnabled: false } })

    ipc.onCommand('local_cli_run', (args) => {
      const request = args['request'] as { requestId: string }
      ipc.emit(LOCAL_CLI_EVENT, { type: 'textDelta', requestId: request.requestId, delta: 'Hel' })
      // Invoke resolves with full text before the remaining "lo" delta or done event arrives.
      return { text: 'Hello', inputTokens: 12, outputTokens: 5 }
    })

    const events: LocalCliStreamEvent[] = []
    for await (const event of service.runStream({ provider: 'claude-code', prompt: 'hi' })) {
      events.push(event)
    }

    const expectedRequestId = id.issued()[0]!
    expect(events).toEqual([
      { type: 'textDelta', requestId: expectedRequestId, delta: 'Hel' },
      { type: 'textDelta', requestId: expectedRequestId, delta: 'lo' },
      {
        type: 'done',
        requestId: expectedRequestId,
        text: 'Hello',
        inputTokens: 12,
        outputTokens: 5,
      },
    ])
  })

  it('calls local_cli_cancel and exits cleanly when the abort signal fires mid-stream', async () => {
    const { service, ipc } = createHarness({ settings: { localCliEnabled: false } })
    let runRequestId = ''
    let resolveRun!: (value: { text: string; inputTokens: null; outputTokens: null }) => void

    ipc.onCommand('local_cli_run', (args) => {
      runRequestId = (args['request'] as { requestId: string }).requestId
      ipc.emit(LOCAL_CLI_EVENT, { type: 'textDelta', requestId: runRequestId, delta: 'first' })
      return new Promise((resolve) => {
        resolveRun = resolve
      })
    })

    const abortController = new AbortController()
    const received: LocalCliStreamEvent[] = []

    for await (const event of service.runStream(
      { provider: 'claude-code', prompt: 'long task' },
      abortController.signal,
    )) {
      received.push(event)
      abortController.abort()
    }

    expect(received).toEqual([{ type: 'textDelta', requestId: runRequestId, delta: 'first' }])
    expect(ipc.calls()).toContainEqual({
      command: 'local_cli_cancel',
      args: { requestId: runRequestId },
    })

    // Resolving the backend promise afterwards does not throw or leak.
    resolveRun({ text: 'first', inputTokens: null, outputTokens: null })
  })

  it('yields an unsupported error event on non-macOS runStream()', async () => {
    const { service, id } = createHarness({ isMacosDesktop: false })
    const events: LocalCliStreamEvent[] = []
    for await (const event of service.runStream({ provider: 'claude-code', prompt: 'hi' })) {
      events.push(event)
    }
    expect(events).toEqual([
      {
        type: 'error',
        requestId: id.issued()[0]!,
        kind: 'unsupported',
        message: 'Local AI CLIs are only supported on macOS desktop.',
      },
    ])
  })
})
