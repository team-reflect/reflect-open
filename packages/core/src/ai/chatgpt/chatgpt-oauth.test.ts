import { ResponseBodyError, calculatePKCECodeChallenge } from 'oauth4webapi'
import { describe, expect, it } from 'vitest'
import {
  buildAuthorizeUrl,
  callbackClientId,
  ChatGptOAuthError,
  classifyTokenError,
  needsRefresh,
} from './chatgpt-oauth.ts'

const ATTEMPT = { codeVerifier: 'v'.repeat(43), state: 'state-1', nonce: 'nonce-1' }

describe('buildAuthorizeUrl', () => {
  it('registers a client named Reflect on a first sign-in', async () => {
    const url = new URL(
      await buildAuthorizeUrl({
        ...ATTEMPT,
        redirectUri: 'http://127.0.0.1:4321/auth/callback',
        hostId: 'urn:uuid:host',
        clientId: null,
        loginHint: null,
        forceConsent: false,
      }),
    )

    expect(url.origin + url.pathname).toBe('https://auth.openai.com/api/accounts/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'dynamic_agent_client',
      agent_name_hint: 'Reflect',
      ext_agent_host_id: 'urn:uuid:host',
      response_type: 'code',
      redirect_uri: 'http://127.0.0.1:4321/auth/callback',
      scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      resource: 'https://api.openai.com/v1',
      state: 'state-1',
      nonce: 'nonce-1',
      code_challenge_method: 'S256',
      code_challenge: await calculatePKCECodeChallenge(ATTEMPT.codeVerifier),
    })
  })

  it('reuses the issued client of a known account', async () => {
    const url = new URL(
      await buildAuthorizeUrl({
        ...ATTEMPT,
        redirectUri: 'http://127.0.0.1:4321/auth/callback',
        hostId: 'urn:uuid:host',
        clientId: 'oaiapp_1',
        loginHint: 'alex@example.com',
        forceConsent: true,
      }),
    )

    expect(url.searchParams.get('client_id')).toBe('oaiapp_1')
    expect(url.searchParams.has('agent_name_hint')).toBe(false)
    expect(url.searchParams.get('login_hint')).toBe('alex@example.com')
    expect(url.searchParams.get('prompt')).toBe('consent')
    expect(url.searchParams.has('id_token_hint')).toBe(false)
  })
})

describe('callbackClientId', () => {
  it('takes the issued id of a first sign-in', () => {
    expect(callbackClientId(new URLSearchParams('client_id=oaiapp_1'), null)).toBe('oaiapp_1')
  })

  it('refuses a first sign-in without an issued id', () => {
    expect(() => callbackClientId(new URLSearchParams('code=x'), null)).toThrow(ChatGptOAuthError)
  })

  it('keeps the requested id when the callback names none or the same', () => {
    expect(callbackClientId(new URLSearchParams('code=x'), 'oaiapp_1')).toBe('oaiapp_1')
    expect(callbackClientId(new URLSearchParams('client_id=oaiapp_1'), 'oaiapp_1')).toBe('oaiapp_1')
  })

  it('refuses a different id for a known account', () => {
    expect(() => callbackClientId(new URLSearchParams('client_id=oaiapp_2'), 'oaiapp_1')).toThrow(
      ChatGptOAuthError,
    )
  })
})

function bodyError(error: string, status: number): ResponseBodyError {
  const response = Response.json({ error }, { status })
  return new ResponseBodyError('failed', { cause: { error }, response })
}

describe('classifyTokenError', () => {
  it('sorts token endpoint errors', () => {
    expect(classifyTokenError(bodyError('refresh_token_reused', 400))).toBe('terminal')
    expect(classifyTokenError(bodyError('invalid_grant', 400))).toBe('terminal')
    expect(classifyTokenError(bodyError('invalid_client', 401))).toBe('config')
    expect(classifyTokenError(bodyError('server_error', 503))).toBe('transient')
    expect(classifyTokenError(new TypeError('Failed to fetch'))).toBe('transient')
  })
})

describe('needsRefresh', () => {
  it('refreshes inside the margin once earliest_refresh_at has passed', () => {
    const expiresAt = 10 * 60_000
    expect(needsRefresh({ expiresAt, earliestRefreshAt: null }, 0)).toBe(false)
    expect(needsRefresh({ expiresAt, earliestRefreshAt: null }, 5 * 60_000)).toBe(true)
    expect(needsRefresh({ expiresAt, earliestRefreshAt: 6 * 60_000 }, 5 * 60_000)).toBe(false)
  })
})
