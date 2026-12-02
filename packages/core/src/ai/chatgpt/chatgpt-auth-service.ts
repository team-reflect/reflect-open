import { isDeepEqual } from '@ocavue/utils'
import { AppError } from '../../errors.ts'
import type { IpcBridgeService } from '../../ipc/ipc-service.ts'
import type { LoggerService } from '../../ports/logger-service.ts'
import type { ActivityPort } from '../../ports/activity-port.ts'
import type { ClockService } from '../../ports/clock-service.ts'
import type { HttpService } from '../../ports/http-service.ts'
import type { IdService } from '../../ports/id-service.ts'
import type { SecretStoreService } from '../../secrets/secret-store-service.ts'
import type {
  ChatGptClient,
  ChatGptModel,
  ChatGptProviderConfig,
  Settings,
} from '../../settings/schema.ts'
import type { SettingsService } from '../../settings/settings-service.ts'
import { WritableStore, type Store } from '../../store.ts'
import { aiProvider } from '../provider-catalog.ts'
import { withAiProviderAdded, withAiProviderRemoved } from '../provider-config.ts'
import {
  deleteChatGptCredential,
  readChatGptCredential,
  withoutTokens,
  writeChatGptCredential,
  type ChatGptCredential,
} from './chatgpt-credential.ts'
import {
  buildAuthorizeUrl,
  callbackClientId,
  CHATGPT_CALLBACK_PATH,
  CHATGPT_RESOURCE,
  ChatGptOAuthError,
  chatGptRedirectUri,
  classifyTokenError,
  createAuthorizeAttempt,
  exchangeCode,
  grantsPlanUse,
  needsRefresh,
  refreshTokens,
  revokeToken,
  type ChatGptOAuthTransport,
} from './chatgpt-oauth.ts'

/**
 * The state of one ChatGPT entry:
 * - `connected`: requests can run.
 * - `reauth-required`: the tokens are gone; the user must reconnect.
 * - `plan-disabled`: signed in, but plan use was not granted.
 * - `not-eligible`: the account cannot use its plan in Reflect.
 * - `usage-limit`: the account hit its usage limit for Reflect.
 */
export type ChatGptEntryStatus =
  | 'connected'
  | 'reauth-required'
  | 'plan-disabled'
  | 'not-eligible'
  | 'usage-limit'

/**
 * The state of each ChatGPT entry, by entry id. An entry not read yet is absent.
 */
export type ChatGptStatus = Readonly<Record<string, ChatGptEntryStatus>>

/**
 * How a sign-in shows the authorize page: the system browser on desktop, the
 * system web sign-in session on iOS.
 */
export interface ChatGptBrowser {
  /**
   * Where the loopback listener sends the browser after a valid callback;
   * null shows a static page instead.
   */
  readonly redirect: string | null
  /**
   * Shows `url`. Resolves false when the user closed it without finishing.
   */
  open(url: string): Promise<boolean>
}

export interface ChatGptSignInOptions {
  readonly browser: ChatGptBrowser
  /**
   * The entry to reconnect; omitted for a new connection.
   */
  readonly configId?: string | undefined
  /**
   * Ask for consent again, to turn plan use back on.
   */
  readonly forceConsent?: boolean | undefined
  /**
   * Make a new entry the default provider.
   */
  readonly makeDefault: boolean
}

export interface ChatGptSignInResult {
  readonly configId: string
  readonly status: ChatGptEntryStatus
}

/**
 * Serializes work under a name across every window of the app.
 */
export type RequestLock = <T>(name: string, task: () => Promise<T>) => Promise<T>

/**
 * A {@link RequestLock} over the Web Locks API.
 */
export function createWebLocksRequest(locks: LockManager): RequestLock {
  return async (name, task) => {
    return await locks.request(name, task)
  }
}

/**
 * A {@link RequestLock} that serializes work inside this page only.
 */
export function createLocalRequestLock(): RequestLock {
  const tails = new Map<string, Promise<unknown>>()
  return async (name, task) => {
    const previous = tails.get(name) ?? Promise.resolve()
    const run = (async () => {
      await settle(previous)
      return await task()
    })()
    tails.set(name, run)
    try {
      return await run
    } finally {
      if (tails.get(name) === run) {
        tails.delete(name)
      }
    }
  }
}

/**
 * Signs in with ChatGPT and keeps each ChatGPT entry's tokens valid.
 */
export interface ChatGptAuthService extends Store<ChatGptStatus> {
  /**
   * Runs one sign-in: opens the authorize page, waits for the callback,
   * stores the tokens, and adds or updates the entry. Rejects with a
   * {@link ChatGptOAuthError} of kind `denied` when the user says no or cancels.
   */
  signIn(options: ChatGptSignInOptions): Promise<ChatGptSignInResult>
  /**
   * Ends the running sign-in.
   */
  cancelSignIn(): void
  /**
   * Hands the running sign-in a callback URL the user pasted from the browser.
   */
  submitCallbackUrl(url: string): void
  /**
   * A valid access token of the entry, refreshed when needed. `force`
   * refreshes a token the server rejected, unless another window already did.
   */
  accessToken(configId: string, options?: { force?: boolean }): Promise<string>
  /**
   * Fetches the account's model list into the entry.
   */
  refreshModels(configId: string): Promise<void>
  /**
   * Records a state a provider request revealed.
   */
  reportStatus(configId: string, status: 'connected' | 'not-eligible' | 'usage-limit'): void
  /**
   * Revokes the tokens and keeps the entry. `revoked` is false when the
   * server did not confirm; the local tokens are cleared either way.
   */
  disconnect(configId: string): Promise<{ revoked: boolean }>
  /**
   * Disconnects, then removes the entry and its keychain record.
   */
  remove(configId: string): Promise<void>
}

export interface ChatGptAuthServiceDeps {
  readonly ipc: IpcBridgeService
  readonly secretStore: SecretStoreService
  readonly http: HttpService
  readonly settings: SettingsService
  readonly clock: ClockService
  readonly id: IdService
  readonly activity: ActivityPort
  readonly requestLock: RequestLock
  readonly logger: LoggerService
}

const MODELS_URL = `${CHATGPT_RESOURCE}/models`
const KEEP_ALIVE_MS = 5 * 60_000
const REVOKE_ATTEMPTS = 3

interface PendingSignIn {
  readonly attemptId: string
  readonly state: string
  readonly submit: (query: string) => void
  readonly cancel: () => void
}

class ChatGptAuthServiceImpl implements ChatGptAuthService {
  readonly #deps: ChatGptAuthServiceDeps
  readonly #status = new WritableStore<ChatGptStatus>({}, isDeepEqual)
  /**
   * The newest credential of each entry this window knows, including one the
   * keychain failed to save.
   */
  readonly #credentials = new Map<string, ChatGptCredential>()
  readonly #transport: ChatGptOAuthTransport
  #pending: PendingSignIn | null = null
  #keepAliveStarted = false

  constructor(deps: ChatGptAuthServiceDeps) {
    this.#deps = deps
    this.#transport = { http: deps.http, now: () => deps.clock.now() }
    deps.activity.subscribeResume(() => void this.#keepAlive())
  }

  readonly get = (): ChatGptStatus => this.#status.get()
  readonly subscribe = (listener: () => void) => this.#status.subscribe(listener)

  async signIn(options: ChatGptSignInOptions): Promise<ChatGptSignInResult> {
    const { ipc, settings, secretStore } = this.#deps
    this.cancelSignIn()
    if ((await settings.whenLoaded()) === 'failed') {
      throw new AppError('io', 'Settings could not be loaded, so ChatGPT cannot be connected.')
    }
    const hostId = this.#hostId()
    const known =
      options.configId === undefined
        ? null
        : await readChatGptCredential(secretStore, options.configId)
    const requestedClientId = known?.clientId ?? null
    const attempt = createAuthorizeAttempt()
    const { attemptId, port } = await ipc.call('oauth_loopback_start', {
      path: CHATGPT_CALLBACK_PATH,
      redirect: options.browser.redirect,
    })
    const redirectUri = chatGptRedirectUri(port)
    const manual = deferred<string>()
    this.#pending = {
      attemptId,
      state: attempt.state,
      submit: manual.resolve,
      cancel: () => manual.reject(new ChatGptOAuthError('denied', 'Sign-in was cancelled.')),
    }
    try {
      const url = await buildAuthorizeUrl({
        ...attempt,
        redirectUri,
        hostId,
        clientId: requestedClientId,
        loginHint: known?.email === '' ? null : (known?.email ?? null),
        forceConsent: options.forceConsent ?? false,
      })
      void this.#watchBrowser(options.browser, url, attemptId)
      const query = await this.#nextMatchingCallback(attemptId, attempt.state, manual.promise)
      const clientId = callbackClientId(query, requestedClientId)
      this.#rememberClient({ subject: known?.subject ?? '', clientId, email: known?.email ?? '' })
      const { tokens, account } = await exchangeCode(this.#transport, {
        query,
        attempt,
        clientId,
        redirectUri,
      })
      if (known !== null && known.subject !== account.subject) {
        throw new ChatGptOAuthError('config', 'You signed in with a different ChatGPT account.')
      }
      this.#rememberClient({ subject: account.subject, clientId, email: account.email })
      const configId =
        options.configId ?? (await this.#entryOfSubject(account.subject)) ?? this.#deps.id.uuid()
      const credential: ChatGptCredential = {
        version: 1,
        clientId,
        subject: account.subject,
        email: account.email,
        name: account.name,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        idToken: tokens.idToken,
        expiresAt: tokens.expiresAt,
        earliestRefreshAt: tokens.earliestRefreshAt,
        scopes: [...(tokens.scopes ?? [])],
        savedAt: this.#deps.clock.now(),
      }
      await writeChatGptCredential(secretStore, configId, credential)
      this.#credentials.set(configId, credential)
      const status: ChatGptEntryStatus = grantsPlanUse(credential.scopes)
        ? 'connected'
        : 'plan-disabled'
      this.#upsertEntry(configId, account.email || account.name, options.makeDefault)
      this.#setStatus(configId, status)
      this.#startKeepAlive()
      if (status === 'connected') {
        await this.#tryRefreshModels(configId)
      }
      return { configId, status }
    } finally {
      if (this.#pending?.attemptId === attemptId) {
        this.#pending = null
      }
      await ipc.call('oauth_loopback_cancel', { attemptId })
    }
  }

  cancelSignIn(): void {
    this.#pending?.cancel()
  }

  submitCallbackUrl(url: string): void {
    let query: string
    try {
      query = new URL(url.trim()).search.slice(1)
    } catch {
      throw new AppError('parse', 'That is not a URL.')
    }
    if (this.#pending === null) {
      throw new AppError('notFound', 'No ChatGPT sign-in is running.')
    }
    if (new URLSearchParams(query).get('state') !== this.#pending.state) {
      throw new AppError('parse', 'That URL is from a different sign-in.')
    }
    this.#pending.submit(query)
  }

  async accessToken(configId: string, options?: { force?: boolean }): Promise<string> {
    this.#startKeepAlive()
    const force = options?.force ?? false
    const cached = this.#credentials.get(configId)
    const now = this.#deps.clock.now()
    if (!force && cached?.accessToken != null && !needsRefresh(cached, now)) {
      return cached.accessToken
    }
    const rejected = force ? (cached?.accessToken ?? null) : null
    return await this.#deps.requestLock(`chatgpt-refresh:${configId}`, async () => {
      return await this.#refreshLocked(configId, rejected)
    })
  }

  async refreshModels(configId: string): Promise<void> {
    const accessToken = await this.accessToken(configId)
    const response = await this.#deps.http.fetch(MODELS_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!response.ok) {
      throw new AppError('network', `ChatGPT models request failed (${response.status}).`)
    }
    const models = parseModels(await response.json())
    this.#deps.settings.updateWith((current) => ({
      aiProviders: current.aiProviders.map((entry) => {
        return entry.id === configId && entry.provider === 'chatgpt'
          ? { ...entry, models, model: pickModel(entry, models) }
          : entry
      }),
    }))
  }

  reportStatus(configId: string, status: 'connected' | 'not-eligible' | 'usage-limit'): void {
    this.#setStatus(configId, status)
  }

  async disconnect(configId: string): Promise<{ revoked: boolean }> {
    const { secretStore } = this.#deps
    const credential = this.#newest(configId, await readChatGptCredential(secretStore, configId))
    if (credential === null) {
      this.#setStatus(configId, 'reauth-required')
      return { revoked: true }
    }
    const revoked =
      credential.refreshToken === null
        ? true
        : await this.#revoke(credential, credential.refreshToken)
    const cleared = { ...withoutTokens(credential), savedAt: this.#deps.clock.now() }
    this.#credentials.set(configId, cleared)
    await writeChatGptCredential(secretStore, configId, cleared)
    this.#setStatus(configId, 'reauth-required')
    return { revoked }
  }

  async remove(configId: string): Promise<void> {
    await this.disconnect(configId)
    await deleteChatGptCredential(this.#deps.secretStore, configId)
    this.#credentials.delete(configId)
    this.#deps.settings.updateWith((current) => {
      const next = withAiProviderRemoved(
        { providers: current.aiProviders, defaultProviderId: current.defaultAiProviderId },
        configId,
      )
      return { aiProviders: next.providers, defaultAiProviderId: next.defaultProviderId }
    })
    const { [configId]: _removed, ...rest } = this.#status.get()
    this.#status.set(rest)
  }

  async #refreshLocked(configId: string, rejected: string | null): Promise<string> {
    const { secretStore, logger } = this.#deps
    // Another window may have refreshed while this one waited for the lock.
    const credential = this.#newest(configId, await readChatGptCredential(secretStore, configId))
    if (credential?.accessToken == null || credential.refreshToken === null) {
      this.#setStatus(configId, 'reauth-required')
      throw new ChatGptOAuthError('terminal', 'Reconnect ChatGPT to keep using your plan.')
    }
    const replacedSinceRejection = rejected !== null && credential.accessToken !== rejected
    if (
      (rejected === null || replacedSinceRejection) &&
      !needsRefresh(credential, this.#deps.clock.now())
    ) {
      this.#credentials.set(configId, credential)
      this.#markUsable(configId, credential)
      return credential.accessToken
    }
    let tokens
    try {
      tokens = await refreshTokens(this.#transport, credential.clientId, credential.refreshToken)
    } catch (error) {
      const kind = classifyTokenError(error)
      if (kind === 'terminal') {
        const cleared = { ...withoutTokens(credential), savedAt: this.#deps.clock.now() }
        this.#credentials.set(configId, cleared)
        await writeChatGptCredential(secretStore, configId, cleared)
        this.#setStatus(configId, 'reauth-required')
        throw new ChatGptOAuthError('terminal', 'Reconnect ChatGPT to keep using your plan.', {
          cause: error,
        })
      }
      throw new ChatGptOAuthError(kind, 'ChatGPT is not reachable right now.', { cause: error })
    }
    const next: ChatGptCredential = {
      ...credential,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? credential.refreshToken,
      idToken: tokens.idToken ?? credential.idToken,
      expiresAt: tokens.expiresAt,
      earliestRefreshAt: tokens.earliestRefreshAt,
      scopes: tokens.scopes === null ? credential.scopes : [...tokens.scopes],
      savedAt: this.#deps.clock.now(),
    }
    // Memory first: if the keychain write fails, the rotated refresh token
    // survives here and the next refresh saves it.
    this.#credentials.set(configId, next)
    try {
      await writeChatGptCredential(secretStore, configId, next)
    } catch (error) {
      logger.warn('chatgpt: saving refreshed tokens failed', error)
    }
    this.#markUsable(configId, next)
    return tokens.accessToken
  }

  /**
   * The newer of the stored credential and the one in memory.
   */
  #newest(configId: string, stored: ChatGptCredential | null): ChatGptCredential | null {
    const cached = this.#credentials.get(configId) ?? null
    if (stored === null || cached === null) {
      return stored ?? cached
    }
    return cached.savedAt > stored.savedAt ? cached : stored
  }

  #markUsable(configId: string, credential: ChatGptCredential): void {
    const current = this.#status.get()[configId]
    if (!grantsPlanUse(credential.scopes)) {
      this.#setStatus(configId, 'plan-disabled')
    } else if (
      current === undefined ||
      current === 'reauth-required' ||
      current === 'plan-disabled'
    ) {
      this.#setStatus(configId, 'connected')
    }
  }

  async #revoke(credential: ChatGptCredential, refreshToken: string): Promise<boolean> {
    for (let attempt = 0; attempt < REVOKE_ATTEMPTS; attempt++) {
      try {
        await revokeToken(this.#transport, credential.clientId, refreshToken)
        return true
      } catch (error) {
        if (classifyTokenError(error) !== 'transient') {
          return false
        }
        await this.#deps.clock.sleep(1000 * 2 ** attempt)
      }
    }
    return false
  }

  async #nextMatchingCallback(
    attemptId: string,
    state: string,
    manual: Promise<string>,
  ): Promise<URLSearchParams> {
    while (true) {
      const loopback = this.#deps.ipc.call('oauth_loopback_wait', { attemptId })
      void settle(loopback)
      const query = new URLSearchParams(await Promise.race([loopback, manual]))
      // A request with another state is not this attempt's answer: keep waiting.
      if (query.get('state') === state) {
        return query
      }
    }
  }

  async #watchBrowser(browser: ChatGptBrowser, url: string, attemptId: string): Promise<void> {
    let finished: boolean
    try {
      finished = await browser.open(url)
    } catch (error) {
      this.#deps.logger.warn('chatgpt: opening the sign-in page failed', error)
      finished = false
    }
    if (!finished && this.#pending?.attemptId === attemptId) {
      this.cancelSignIn()
    }
  }

  #hostId(): string {
    const existing = this.#deps.settings.get().chatgptHostId
    if (existing !== null) {
      return existing
    }
    const hostId = `urn:uuid:${this.#deps.id.uuid()}`
    this.#deps.settings.update({ chatgptHostId: hostId })
    return hostId
  }

  #rememberClient(client: ChatGptClient): void {
    this.#deps.settings.updateWith((current) => {
      const others = current.chatgptClients.filter((entry) => {
        return (
          entry.clientId !== client.clientId &&
          (client.subject === '' || entry.subject !== client.subject)
        )
      })
      return { chatgptClients: [...others, client] }
    })
  }

  async #entryOfSubject(subject: string): Promise<string | null> {
    for (const entry of this.#deps.settings.get().aiProviders) {
      if (entry.provider !== 'chatgpt') {
        continue
      }
      const credential = await readChatGptCredential(this.#deps.secretStore, entry.id)
      if (credential?.subject === subject) {
        return entry.id
      }
    }
    return null
  }

  #entry(
    configId: string,
    settings: Settings = this.#deps.settings.get(),
  ): ChatGptProviderConfig | null {
    const entry = settings.aiProviders.find((candidate) => candidate.id === configId)
    return entry?.provider === 'chatgpt' ? entry : null
  }

  #upsertEntry(configId: string, accountLabel: string, makeDefault: boolean): void {
    this.#deps.settings.updateWith((current) => {
      const existing = this.#entry(configId, current)
      if (existing !== null) {
        return {
          aiProviders: current.aiProviders.map((entry) => {
            return entry.id === configId ? { ...existing, accountLabel } : entry
          }),
        }
      }
      const entry: ChatGptProviderConfig = {
        id: configId,
        provider: 'chatgpt',
        model: aiProvider('chatgpt').models[0].id,
        keyHint: '',
        accountLabel,
        models: [],
      }
      const next = withAiProviderAdded(
        { providers: current.aiProviders, defaultProviderId: current.defaultAiProviderId },
        entry,
        makeDefault,
      )
      return { aiProviders: next.providers, defaultAiProviderId: next.defaultProviderId }
    })
  }

  async #tryRefreshModels(configId: string): Promise<void> {
    try {
      await this.refreshModels(configId)
    } catch (error) {
      this.#deps.logger.warn('chatgpt: fetching models failed', error)
    }
  }

  /**
   * Keeps the tokens fresh once this window signs in or asks for a token.
   */
  #startKeepAlive(): void {
    if (this.#keepAliveStarted) {
      return
    }
    this.#keepAliveStarted = true
    this.#deps.clock.setInterval(() => void this.#keepAlive(), KEEP_ALIVE_MS)
  }

  async #keepAlive(): Promise<void> {
    const entries = this.#deps.settings.get().aiProviders.filter((entry) => {
      return entry.provider === 'chatgpt' && this.#status.get()[entry.id] !== 'reauth-required'
    })
    for (const entry of entries) {
      try {
        await this.accessToken(entry.id)
      } catch (error) {
        this.#deps.logger.info('chatgpt: keep-alive refresh failed', error)
      }
    }
  }

  #setStatus(configId: string, status: ChatGptEntryStatus): void {
    this.#status.set({ ...this.#status.get(), [configId]: status })
  }
}

/**
 * The listed models of a `/v1/models` response, in server order.
 */
export function parseModels(body: unknown): ChatGptModel[] {
  const models = (body as { models?: unknown } | null)?.models
  if (!Array.isArray(models)) {
    return []
  }
  return models.flatMap((model: unknown): ChatGptModel[] => {
    const item = model as { slug?: unknown; display_name?: unknown; visibility?: unknown }
    if (item.visibility !== 'list' || typeof item.slug !== 'string' || item.slug === '') {
      return []
    }
    const label =
      typeof item.display_name === 'string' && item.display_name !== ''
        ? item.display_name
        : item.slug
    return [{ id: item.slug, label }]
  })
}

/**
 * The entry's model after a model list fetch: the first listed model on the
 * first fetch when the placeholder is not listed, else the model unchanged
 * (a model the account no longer lists stays until the user picks another).
 */
function pickModel(entry: ChatGptProviderConfig, models: readonly ChatGptModel[]): string {
  const first = models[0]
  if (first === undefined || entry.models.length > 0) {
    return entry.model
  }
  return models.some((model) => model.id === entry.model) ? entry.model : first.id
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  void settle(promise)
  return { promise, resolve, reject }
}

/**
 * Settles `promise` silently, so a promise nobody awaits cannot reject unhandled.
 */
async function settle(promise: Promise<unknown>): Promise<void> {
  try {
    await promise
  } catch {
    // The caller that races this promise handles its failure.
  }
}

export function createChatGptAuthService(deps: ChatGptAuthServiceDeps): ChatGptAuthService {
  return new ChatGptAuthServiceImpl(deps)
}
