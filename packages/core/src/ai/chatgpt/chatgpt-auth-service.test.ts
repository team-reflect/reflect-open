import { returnNull } from '@ocavue/utils'
import { describe, expect, it } from 'vitest'
import {
  createTestActivityPort,
  createTestClockService,
  createTestHttpService,
  createTestIdService,
  createTestIpcBridgeService,
  createTestLoggerService,
  createTestSecretStoreService,
  createTestSettingsService,
} from '../../testing/index.ts'
import {
  createChatGptAuthService,
  createLocalRequestLock,
  parseModels,
  type ChatGptBrowser,
} from './chatgpt-auth-service.ts'
import {
  chatGptCredentialName,
  readChatGptCredential,
  type ChatGptCredential,
} from './chatgpt-credential.ts'
import { CHATGPT_AUTHORIZATION_SERVER, ChatGptOAuthError } from './chatgpt-oauth.ts'

const TOKEN_URL = CHATGPT_AUTHORIZATION_SERVER.token_endpoint!
const REVOKE_URL = CHATGPT_AUTHORIZATION_SERVER.revocation_endpoint!
const MODELS_URL = 'https://api.openai.com/v1/models'
const CLIENT_ID = 'oaiapp_test'
const FULL_SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'
const NOW = 1_800_000_000_000

function base64url(value: object): string {
  return btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/**
 * An ID token whose claims pass the checks; the signature is not verified.
 */
function idToken(nonce: string, sub = 'user-1'): string {
  const now = Math.floor(Date.now() / 1000)
  return [
    base64url({ alg: 'RS256', typ: 'JWT' }),
    base64url({
      iss: 'https://auth.openai.com',
      aud: CLIENT_ID,
      sub,
      email: 'alex@example.com',
      name: 'Alex',
      nonce,
      iat: now,
      exp: now + 3600,
    }),
    'signature',
  ].join('.')
}

function tokenResponse(fields: Record<string, unknown>): Response {
  return Response.json({ token_type: 'bearer', expires_in: 3600, ...fields })
}

interface Harness {
  readonly service: ReturnType<typeof createChatGptAuthService>
  readonly ipc: ReturnType<typeof createTestIpcBridgeService>
  readonly http: ReturnType<typeof createTestHttpService>
  readonly settings: ReturnType<typeof createTestSettingsService>
  readonly secretStore: ReturnType<typeof createTestSecretStoreService>
  readonly clock: ReturnType<typeof createTestClockService>
  /**
   * Delivers a query to the loopback listener.
   */
  readonly deliver: (query: string) => void
  /**
   * The callback query ChatGPT answers the authorize URL `url` with.
   */
  readonly answer: (url: string) => string
  readonly browser: ChatGptBrowser & { readonly opened: string[] }
}

function createHarness(options?: { scope?: string; sub?: string }): Harness {
  const ipc = createTestIpcBridgeService()
  const http = createTestHttpService()
  const settings = createTestSettingsService()
  const secretStore = createTestSecretStoreService()
  const clock = createTestClockService({ now: NOW })
  const waiting: Array<(query: string) => void> = []
  const queued: string[] = []
  ipc.onCommand('oauth_loopback_start', () => ({ attemptId: 'oauth-0', port: 4321 }))
  ipc.onCommand('oauth_loopback_wait', () => {
    const next = queued.shift()
    return next === undefined
      ? new Promise<string>((resolve) => {
          waiting.push(resolve)
        })
      : Promise.resolve(next)
  })
  ipc.onCommand('oauth_loopback_cancel', returnNull)
  const deliver = (query: string): void => {
    const waiter = waiting.shift()
    if (waiter === undefined) {
      queued.push(query)
    } else {
      waiter(query)
    }
  }
  let nonce = ''
  http.on('POST', TOKEN_URL, async (request) => {
    const form = new URLSearchParams(await request.text())
    if (form.get('grant_type') === 'authorization_code') {
      return tokenResponse({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        id_token: idToken(nonce, options?.sub),
        scope: options?.scope ?? FULL_SCOPE,
      })
    }
    return tokenResponse({ access_token: 'access-2', refresh_token: 'refresh-2' })
  })
  http.on('GET', MODELS_URL, {
    status: 200,
    json: {
      models: [
        { slug: 'gpt-6.1-sol', display_name: 'GPT-6.1 Sol', visibility: 'list' },
        { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide' },
      ],
    },
  })
  const answer = (url: string): string => {
    const params = new URL(url).searchParams
    nonce = params.get('nonce')!
    return `code=code-1&state=${params.get('state')}&client_id=${CLIENT_ID}`
  }
  const opened: string[] = []
  const browser = {
    opened,
    redirect: null,
    open: (url: string) => {
      opened.push(url)
      deliver(answer(url))
      return Promise.resolve(true)
    },
  }
  const service = createChatGptAuthService({
    ipc,
    secretStore,
    http,
    settings,
    clock,
    id: createTestIdService(),
    activity: createTestActivityPort(),
    requestLock: createLocalRequestLock(),
    logger: createTestLoggerService(),
  })
  return { service, ipc, http, settings, secretStore, clock, deliver, answer, browser }
}

async function signedIn(options?: { scope?: string }): Promise<Harness & { configId: string }> {
  const harness = createHarness(options)
  const { configId } = await harness.service.signIn({
    browser: harness.browser,
    makeDefault: true,
  })
  return { ...harness, configId }
}

async function storedCredential(harness: Harness, configId: string): Promise<ChatGptCredential> {
  return (await readChatGptCredential(harness.secretStore, configId))!
}

describe('ChatGptAuthService.signIn', () => {
  it('registers a client, stores the tokens, and adds a default entry with its models', async () => {
    const harness = await signedIn()
    const { settings, configId, browser } = harness

    const authorize = new URL(browser.opened[0]!)
    expect(authorize.searchParams.get('client_id')).toBe('dynamic_agent_client')
    expect(authorize.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:4321/auth/callback')
    expect(settings.get().chatgptHostId).toMatch(/^urn:uuid:/)
    expect(settings.get().chatgptClients).toEqual([
      { subject: 'user-1', clientId: CLIENT_ID, email: 'alex@example.com' },
    ])
    expect(settings.get().aiProviders).toEqual([
      {
        id: configId,
        provider: 'chatgpt',
        model: 'gpt-6.1-sol',
        keyHint: '',
        accountLabel: 'alex@example.com',
        models: [{ id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' }],
      },
    ])
    expect(settings.get().defaultAiProviderId).toBe(configId)
    expect(await storedCredential(harness, configId)).toMatchObject({
      clientId: CLIENT_ID,
      subject: 'user-1',
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: NOW + 3_600_000,
    })
    expect(harness.service.get()).toEqual({ [configId]: 'connected' })
    expect(harness.ipc.calls().at(-1)).toEqual({
      command: 'oauth_loopback_cancel',
      args: { attemptId: 'oauth-0' },
    })
  })

  it('keeps waiting after a callback with another state', async () => {
    const harness = createHarness()
    const browser: ChatGptBrowser = {
      redirect: null,
      open: (url) => {
        harness.deliver('code=stray&state=other')
        return harness.browser.open(url)
      },
    }

    const result = await harness.service.signIn({ browser, makeDefault: false })

    expect(result.status).toBe('connected')
    const waits = harness.ipc.calls().filter((call) => call.command === 'oauth_loopback_wait')
    expect(waits).toHaveLength(2)
  })

  it('accepts a pasted callback URL with the attempt’s state', async () => {
    const harness = createHarness()
    const opened = Promise.withResolvers<string>()
    const browser: ChatGptBrowser = {
      redirect: null,
      open: (url) => {
        opened.resolve(url)
        return Promise.resolve(true)
      },
    }

    const signIn = harness.service.signIn({ browser, makeDefault: false })
    const query = harness.answer(await opened.promise)
    expect(() => harness.service.submitCallbackUrl('http://127.0.0.1:4321/?state=x')).toThrow(
      'That URL is from a different sign-in.',
    )
    harness.service.submitCallbackUrl(`http://127.0.0.1:4321/auth/callback?${query}`)

    expect(await signIn).toMatchObject({ status: 'connected' })
  })

  it('reports plan-disabled when the plan scope was not granted', async () => {
    const { service, configId } = await signedIn({ scope: 'openid profile email offline_access' })

    expect(service.get()[configId]).toBe('plan-disabled')
  })

  it('rejects as denied when the browser is closed', async () => {
    const harness = createHarness()
    const browser: ChatGptBrowser = { redirect: null, open: () => Promise.resolve(false) }

    const error = await rejection(harness.service.signIn({ browser, makeDefault: false }))

    expect(error).toBeInstanceOf(ChatGptOAuthError)
    expect((error as ChatGptOAuthError).kind).toBe('denied')
    expect(harness.settings.get().aiProviders).toEqual([])
  })
})

describe('ChatGptAuthService.accessToken', () => {
  it('returns the stored token until it is near expiry', async () => {
    const harness = await signedIn()

    expect(await harness.service.accessToken(harness.configId)).toBe('access-1')
    expect(tokenRequests(harness)).toHaveLength(1)
  })

  it('refreshes once for concurrent callers and keeps fields the response omits', async () => {
    const harness = await signedIn()
    harness.clock.setNow(NOW + 3_600_000)

    const tokens = await Promise.all([
      harness.service.accessToken(harness.configId),
      harness.service.accessToken(harness.configId),
    ])

    expect(tokens).toEqual(['access-2', 'access-2'])
    expect(tokenRequests(harness)).toHaveLength(2)
    expect(await storedCredential(harness, harness.configId)).toMatchObject({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      scopes: FULL_SCOPE.split(' '),
    })
  })

  it('waits for earliest_refresh_at', async () => {
    const harness = await signedIn()
    const name = chatGptCredentialName(harness.configId)
    const stored = await storedCredential(harness, harness.configId)
    await harness.secretStore.set(
      name,
      JSON.stringify({
        ...stored,
        expiresAt: NOW,
        earliestRefreshAt: NOW + 60_000,
        savedAt: NOW + 1,
      }),
    )

    expect(await harness.service.accessToken(harness.configId)).toBe('access-1')
    expect(tokenRequests(harness)).toHaveLength(1)
  })

  it('forces a refresh of a rejected token', async () => {
    const harness = await signedIn()

    expect(await harness.service.accessToken(harness.configId, { force: true })).toBe('access-2')
  })

  it('clears the tokens but keeps the client on a terminal refresh error', async () => {
    const harness = await signedIn()
    harness.http.on('POST', TOKEN_URL, { status: 400, json: { error: 'refresh_token_reused' } })
    harness.clock.setNow(NOW + 3_600_000)

    const error = await rejection(harness.service.accessToken(harness.configId))

    expect((error as ChatGptOAuthError).kind).toBe('terminal')
    expect(harness.service.get()[harness.configId]).toBe('reauth-required')
    expect(await storedCredential(harness, harness.configId)).toMatchObject({
      clientId: CLIENT_ID,
      accessToken: null,
      refreshToken: null,
    })
    expect(harness.settings.get().chatgptClients).toHaveLength(1)
  })

  it('keeps the tokens on a server error', async () => {
    const harness = await signedIn()
    harness.http.on('POST', TOKEN_URL, { status: 503, json: { error: 'server_error' } })
    harness.clock.setNow(NOW + 3_600_000)

    const error = await rejection(harness.service.accessToken(harness.configId))

    expect((error as ChatGptOAuthError).kind).toBe('transient')
    expect(await storedCredential(harness, harness.configId)).toMatchObject({
      refreshToken: 'refresh-1',
    })
  })
})

describe('ChatGptAuthService.disconnect', () => {
  it('revokes the refresh token and keeps the entry', async () => {
    const harness = await signedIn()
    harness.http.on('POST', REVOKE_URL, new Response(null, { status: 200 }))

    expect(await harness.service.disconnect(harness.configId)).toEqual({ revoked: true })
    const revoke = harness.http.requests().find((request) => request.url === REVOKE_URL)!
    expect(new URLSearchParams(revoke.body!).get('token')).toBe('refresh-1')
    expect(harness.settings.get().aiProviders).toHaveLength(1)
    expect(harness.service.get()[harness.configId]).toBe('reauth-required')
  })

  it('clears the local tokens when the server does not confirm', async () => {
    const harness = await signedIn()
    harness.http.on('POST', REVOKE_URL, { status: 503 })

    const disconnecting = harness.service.disconnect(harness.configId)
    await harness.clock.advance(10_000)

    expect(await disconnecting).toEqual({ revoked: false })
    expect(await storedCredential(harness, harness.configId)).toMatchObject({
      refreshToken: null,
    })
  })

  it('removes the entry and its keychain record', async () => {
    const harness = await signedIn()
    harness.http.on('POST', REVOKE_URL, new Response(null, { status: 200 }))

    await harness.service.remove(harness.configId)

    expect(harness.settings.get().aiProviders).toEqual([])
    expect(await readChatGptCredential(harness.secretStore, harness.configId)).toBeNull()
    expect(harness.service.get()).toEqual({})
  })
})

describe('parseModels', () => {
  it('keeps listed models in server order', () => {
    expect(
      parseModels({
        models: [
          { slug: 'b', display_name: 'B', visibility: 'list' },
          { slug: 'hidden', visibility: 'hide' },
          { slug: 'a', visibility: 'list' },
        ],
      }),
    ).toEqual([
      { id: 'b', label: 'B' },
      { id: 'a', label: 'a' },
    ])
    expect(parseModels({ data: [] })).toEqual([])
  })
})

/**
 * The rejection reason of `promise`.
 */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected a rejection')
}

function tokenRequests(harness: Harness) {
  return harness.http.requests().filter((request) => request.url === TOKEN_URL)
}
