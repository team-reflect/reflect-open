import {
  AuthorizationResponseError,
  None,
  OperationProcessingError,
  ResponseBodyError,
  authorizationCodeGrantRequest,
  calculatePKCECodeChallenge,
  customFetch,
  generateRandomCodeVerifier,
  generateRandomNonce,
  generateRandomState,
  getValidatedIdTokenClaims,
  processAuthorizationCodeResponse,
  processRefreshTokenResponse,
  processRevocationResponse,
  refreshTokenGrantRequest,
  revocationRequest,
  validateAuthResponse,
  type AuthorizationServer,
  type Client,
  type CustomFetchOptions,
  type TokenEndpointResponse,
} from 'oauth4webapi'
import type { HttpService } from '../../ports/http-service.ts'

/**
 * The OAuth details of Sign in with ChatGPT
 * (https://developers.openai.com/siwc), as stateless functions over
 * `oauth4webapi`. `ChatGptAuthService` keeps the state.
 */

export const CHATGPT_AUTHORIZATION_SERVER: AuthorizationServer = {
  issuer: 'https://auth.openai.com',
  authorization_endpoint: 'https://auth.openai.com/api/accounts/authorize',
  token_endpoint: 'https://auth.openai.com/api/accounts/oauth/token',
  revocation_endpoint: 'https://auth.openai.com/api/accounts/oauth/revoke',
}

/**
 * The resource every ChatGPT token is issued for.
 */
export const CHATGPT_RESOURCE = 'https://api.openai.com/v1'

/**
 * The client id of a first sign-in, which registers a new client.
 */
export const CHATGPT_REGISTRATION_CLIENT_ID = 'dynamic_agent_client'

/**
 * The scope that grants use of the ChatGPT plan.
 */
export const CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct'

const CHATGPT_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'resource.invoke',
  CHATGPT_PLAN_SCOPE,
].join(' ')

/**
 * The callback path the loopback listener serves.
 */
export const CHATGPT_CALLBACK_PATH = '/auth/callback'

/**
 * How long before expiry an access token is refreshed.
 */
export const CHATGPT_REFRESH_MARGIN_MS = 5 * 60_000

/**
 * The secrets one authorization attempt keeps until its callback arrives.
 */
export interface ChatGptAuthorizeAttempt {
  readonly codeVerifier: string
  readonly state: string
  readonly nonce: string
}

export interface ChatGptAuthorizeInput extends ChatGptAuthorizeAttempt {
  readonly redirectUri: string
  readonly hostId: string
  /**
   * The issued client id of a known account; null for a first sign-in.
   */
  readonly clientId: string | null
  readonly loginHint: string | null
  /**
   * Ask for consent again, after the user turned plan use off.
   */
  readonly forceConsent: boolean
}

/**
 * Fresh PKCE verifier, `state`, and `nonce` for one attempt.
 */
export function createAuthorizeAttempt(): ChatGptAuthorizeAttempt {
  return {
    codeVerifier: generateRandomCodeVerifier(),
    state: generateRandomState(),
    nonce: generateRandomNonce(),
  }
}

/**
 * The authorize URL for one attempt. A first sign-in registers a client
 * named "Reflect"; a sign-in of a known account reuses its client.
 */
export async function buildAuthorizeUrl(input: ChatGptAuthorizeInput): Promise<string> {
  const url = new URL(CHATGPT_AUTHORIZATION_SERVER.authorization_endpoint!)
  const params = url.searchParams
  params.set('client_id', input.clientId ?? CHATGPT_REGISTRATION_CLIENT_ID)
  if (input.clientId === null) {
    params.set('agent_name_hint', 'Reflect')
  }
  params.set('ext_agent_host_id', input.hostId)
  params.set('response_type', 'code')
  params.set('redirect_uri', input.redirectUri)
  params.set('scope', CHATGPT_SCOPES)
  params.set('resource', CHATGPT_RESOURCE)
  params.set('state', input.state)
  params.set('nonce', input.nonce)
  params.set('code_challenge_method', 'S256')
  params.set('code_challenge', await calculatePKCECodeChallenge(input.codeVerifier))
  if (input.loginHint !== null) {
    params.set('login_hint', input.loginHint)
  }
  if (input.forceConsent) {
    params.set('prompt', 'consent')
  }
  return url.href
}

/**
 * The redirect URI of a loopback listener on `port`.
 */
export function chatGptRedirectUri(port: number): string {
  return `http://127.0.0.1:${port}${CHATGPT_CALLBACK_PATH}`
}

/**
 * The client id a callback names: the issued id of a first sign-in, or the
 * requested one. A first sign-in without an issued id, or a known account
 * with a different id, is an error.
 */
export function callbackClientId(params: URLSearchParams, requested: string | null): string {
  const issued = params.get('client_id')
  if (requested === null) {
    if (issued === null || issued === '' || issued === CHATGPT_REGISTRATION_CLIENT_ID) {
      throw new ChatGptOAuthError('config', 'ChatGPT did not finish registering Reflect.')
    }
    return issued
  }
  if (issued !== null && issued !== requested) {
    throw new ChatGptOAuthError('config', 'ChatGPT answered for a different client.')
  }
  return requested
}

/**
 * The tokens and account of a token response.
 */
export interface ChatGptTokens {
  readonly accessToken: string
  readonly refreshToken: string | null
  readonly idToken: string | null
  readonly expiresAt: number
  readonly earliestRefreshAt: number | null
  readonly scopes: readonly string[] | null
}

export interface ChatGptAccount {
  readonly subject: string
  readonly email: string
  readonly name: string
}

/**
 * What `oauth4webapi` needs to send requests through the app's HTTP service.
 */
export interface ChatGptOAuthTransport {
  readonly http: HttpService
  readonly now: () => number
}

function requestOptions(transport: ChatGptOAuthTransport) {
  return {
    [customFetch]: (url: string, options: CustomFetchOptions<string, unknown>) => {
      const body = options.body instanceof URLSearchParams ? options.body.toString() : undefined
      return transport.http.fetch(url, {
        method: options.method,
        headers: options.headers,
        ...(body === undefined ? {} : { body }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
    },
    // Refreshes must finish even when the caller gives up, or the rotated
    // refresh token is lost.
    signal: AbortSignal.timeout(60_000),
  }
}

function client(clientId: string): Client {
  return { client_id: clientId }
}

/**
 * Validates the callback query, then exchanges its code for tokens.
 */
export async function exchangeCode(
  transport: ChatGptOAuthTransport,
  input: {
    readonly query: URLSearchParams
    readonly attempt: ChatGptAuthorizeAttempt
    readonly clientId: string
    readonly redirectUri: string
  },
): Promise<{ tokens: ChatGptTokens; account: ChatGptAccount }> {
  const as = CHATGPT_AUTHORIZATION_SERVER
  const callback = validateAuthResponse(
    as,
    client(input.clientId),
    input.query,
    input.attempt.state,
  )
  const response = await authorizationCodeGrantRequest(
    as,
    client(input.clientId),
    None(),
    callback,
    input.redirectUri,
    input.attempt.codeVerifier,
    { ...requestOptions(transport), additionalParameters: { resource: CHATGPT_RESOURCE } },
  )
  const result = await processAuthorizationCodeResponse(as, client(input.clientId), response, {
    expectedNonce: input.attempt.nonce,
    requireIdToken: true,
  })
  const claims = getValidatedIdTokenClaims(result)!
  return {
    tokens: tokensOf(result, transport.now()),
    account: {
      subject: claims.sub,
      email: typeof claims['email'] === 'string' ? claims['email'] : '',
      name: typeof claims['name'] === 'string' ? claims['name'] : '',
    },
  }
}

/**
 * Exchanges a refresh token for new tokens.
 */
export async function refreshTokens(
  transport: ChatGptOAuthTransport,
  clientId: string,
  refreshToken: string,
): Promise<ChatGptTokens> {
  const as = CHATGPT_AUTHORIZATION_SERVER
  const response = await refreshTokenGrantRequest(as, client(clientId), None(), refreshToken, {
    ...requestOptions(transport),
    additionalParameters: { resource: CHATGPT_RESOURCE },
  })
  const result = await processRefreshTokenResponse(as, client(clientId), response)
  return tokensOf(result, transport.now())
}

/**
 * Revokes a refresh token.
 */
export async function revokeToken(
  transport: ChatGptOAuthTransport,
  clientId: string,
  refreshToken: string,
): Promise<void> {
  const response = await revocationRequest(
    CHATGPT_AUTHORIZATION_SERVER,
    client(clientId),
    None(),
    refreshToken,
    { ...requestOptions(transport), additionalParameters: { token_type_hint: 'refresh_token' } },
  )
  await processRevocationResponse(response)
}

function tokensOf(result: TokenEndpointResponse, now: number): ChatGptTokens {
  return {
    accessToken: result.access_token,
    refreshToken: result.refresh_token ?? null,
    idToken: result.id_token ?? null,
    expiresAt: now + (result.expires_in ?? 3600) * 1000,
    earliestRefreshAt: timestampOf(result['earliest_refresh_at']),
    scopes: result.scope === undefined ? null : result.scope.split(' ').filter(Boolean),
  }
}

/**
 * A timestamp in milliseconds from Unix seconds or an ISO date.
 */
function timestampOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value * 1000
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? null : parsed
  }
  return null
}

/**
 * Whether a token response grants plan use.
 */
export function grantsPlanUse(scopes: readonly string[]): boolean {
  return scopes.includes(CHATGPT_PLAN_SCOPE)
}

/**
 * Whether a token expiring at `expiresAt` should be refreshed at `now`.
 */
export function needsRefresh(
  record: { readonly expiresAt: number; readonly earliestRefreshAt: number | null },
  now: number,
): boolean {
  return (
    now >= record.expiresAt - CHATGPT_REFRESH_MARGIN_MS &&
    now >= (record.earliestRefreshAt ?? -Infinity)
  )
}

/**
 * What kind of failure an OAuth error is: `terminal` needs a new sign-in,
 * `config` is a client problem, `denied` is the user saying no, and
 * `transient` can be retried.
 */
export type ChatGptOAuthErrorKind = 'terminal' | 'config' | 'denied' | 'transient'

export class ChatGptOAuthError extends Error {
  readonly kind: ChatGptOAuthErrorKind

  constructor(kind: ChatGptOAuthErrorKind, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ChatGptOAuthError'
    this.kind = kind
  }
}

const TERMINAL_TOKEN_ERRORS = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
])

/**
 * The kind of an error thrown by the functions above.
 */
export function classifyTokenError(error: unknown): ChatGptOAuthErrorKind {
  if (error instanceof ChatGptOAuthError) {
    return error.kind
  }
  if (error instanceof AuthorizationResponseError) {
    return error.error === 'access_denied' ? 'denied' : 'config'
  }
  if (error instanceof ResponseBodyError) {
    if (TERMINAL_TOKEN_ERRORS.has(error.error)) {
      return 'terminal'
    }
    if (error.error === 'invalid_client') {
      return 'config'
    }
    return error.status >= 500 ? 'transient' : 'config'
  }
  if (error instanceof OperationProcessingError) {
    const status = error.cause instanceof Response ? error.cause.status : 0
    return status >= 500 || status === 429 ? 'transient' : 'config'
  }
  return 'transient'
}
