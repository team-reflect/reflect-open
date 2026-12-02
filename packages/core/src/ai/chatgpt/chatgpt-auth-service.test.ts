import { noop, returnNull } from '@ocavue/utils'
import { describe, expect, it } from 'vitest'
import { AppError } from '../../errors.ts'
import {
  createTestActivityPort,
  createTestIdService,
  createTestIpcBridgeService,
  createTestLoggerService,
  createTestSettingsService,
} from '../../testing/index.ts'
import { createChatGptAuthService, type ChatGptBrowser } from './chatgpt-auth-service.ts'

const MODELS = [{ id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' }]
const signal = new AbortController().signal

function createHarness(options?: { planEnabled?: boolean }) {
  const ipc = createTestIpcBridgeService()
  const settings = createTestSettingsService()
  const { promise: signedIn, resolve: finish, reject } = Promise.withResolvers<unknown>()
  ipc.onCommand('chatgpt_sign_in_start', () => ({ attemptId: 'a1', url: 'https://auth/x' }))
  ipc.onCommand('chatgpt_sign_in_finish', () => signedIn)
  ipc.onCommand('chatgpt_sign_in_cancel', () => {
    reject(new AppError('unknown', 'Sign-in was cancelled.'))
    return null
  })
  ipc.onCommand('chatgpt_models', () => MODELS)
  ipc.onCommand('chatgpt_remove', returnNull)
  const browser: ChatGptBrowser = {
    redirect: null,
    open: () => {
      finish({ email: 'alex@example.com', name: 'Alex', planEnabled: options?.planEnabled ?? true })
      return Promise.resolve(true)
    },
  }
  const service = createChatGptAuthService({
    ipc,
    settings,
    id: createTestIdService(),
    activity: createTestActivityPort(),
    logger: createTestLoggerService(),
  })
  return { ipc, settings, service, browser }
}

describe('ChatGptAuthService', () => {
  it('adds the first entry as the default, with its models, after a sign-in', async () => {
    const { settings, service, browser } = createHarness()

    await service.signIn({ browser, signal })

    const configId = settings.get().aiProviders[0]!.id
    expect(settings.get().aiProviders).toEqual([
      {
        id: configId,
        provider: 'chatgpt',
        model: 'gpt-6.1-sol',
        keyHint: '',
        accountLabel: 'alex@example.com',
        models: MODELS,
      },
    ])
    expect(settings.get().defaultAiProviderId).toBe(configId)
    expect(service.get()).toEqual({ [configId]: 'connected' })
  })

  it('marks an entry without plan use as plan-disabled', async () => {
    const { settings, service, browser } = createHarness({ planEnabled: false })

    await service.signIn({ browser, signal })

    expect(service.get()).toEqual({ [settings.get().aiProviders[0]!.id]: 'plan-disabled' })
  })

  it('cancels the sign-in when the browser closes unfinished', async () => {
    const { ipc, service } = createHarness()
    const browser: ChatGptBrowser = { redirect: null, open: () => Promise.resolve(false) }

    await expect(service.signIn({ browser, signal })).rejects.toThrow('Sign-in was cancelled.')
    expect(ipc.calls().map((call) => call.command)).toContain('chatgpt_sign_in_cancel')
  })

  it('cancels a sign-in aborted before it started', async () => {
    const { ipc, service } = createHarness()
    const browser: ChatGptBrowser = { redirect: null, open: () => new Promise(noop) }
    const controller = new AbortController()

    const signIn = service.signIn({ browser, signal: controller.signal })
    controller.abort()

    await expect(signIn).rejects.toThrow('Sign-in was cancelled.')
    expect(ipc.calls().map((call) => call.command)).toContain('chatgpt_sign_in_cancel')
  })

  it('passes a rejected token to the core and reads an auth error as reauth-required', async () => {
    const { ipc, service } = createHarness()
    ipc.onCommand('chatgpt_access_token', ({ rejected }) => {
      if (rejected === 'old') {
        throw new AppError('auth', 'Reconnect ChatGPT to keep using your plan.')
      }
      return { accessToken: 'fresh', planEnabled: true }
    })

    expect(await service.accessToken('cfg')).toBe('fresh')
    expect(service.get()).toEqual({ cfg: 'connected' })
    await expect(service.accessToken('cfg', { rejected: 'old' })).rejects.toThrow('Reconnect')
    expect(service.get()).toEqual({ cfg: 'reauth-required' })
  })

  it('removes the keychain record and the status', async () => {
    const { ipc, settings, service, browser } = createHarness()
    await service.signIn({ browser, signal })

    await service.remove(settings.get().aiProviders[0]!.id)

    expect(ipc.calls().filter((call) => call.command === 'chatgpt_remove')).toHaveLength(1)
    expect(service.get()).toEqual({})
  })
})
