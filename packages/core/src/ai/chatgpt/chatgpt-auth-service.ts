import { isDeepEqual } from '@ocavue/utils'
import { AppError, isAppError } from '../../errors.ts'
import type { IpcBridgeService } from '../../ipc/ipc-service.ts'
import type { LoggerService } from '../../ports/logger-service.ts'
import type { ActivityPort } from '../../ports/activity-port.ts'
import type { ClockService } from '../../ports/clock-service.ts'
import type { IdService } from '../../ports/id-service.ts'
import type { ChatGptModel, ChatGptProviderConfig } from '../../settings/schema.ts'
import type { SettingsService } from '../../settings/settings-service.ts'
import { WritableStore, type Store } from '../../store.ts'
import { aiProvider } from '../provider-catalog.ts'
import { withAiProviderAdded, withAiProviderRemoved } from '../provider-config.ts'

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
 * The ChatGPT state of this window. The Rust core owns the sign-in, the
 * tokens, and their refresh, for every window at once.
 */
export interface ChatGptAuthService extends Store<ChatGptStatus> {
  /**
   * Runs one sign-in: opens the authorize page, waits for the callback, and
   * adds or updates the entry.
   */
  signIn(options: ChatGptSignInOptions): Promise<ChatGptSignInResult>
  /**
   * Ends the running sign-in.
   */
  cancelSignIn(): void
  /**
   * Hands the running sign-in a callback URL the user pasted from the browser.
   */
  submitCallbackUrl(url: string): Promise<void>
  /**
   * A valid access token of the entry. `rejected` is a token the server
   * refused; the core replaces it unless another request already did.
   */
  accessToken(configId: string, options?: { rejected?: string }): Promise<string>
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
  readonly settings: SettingsService
  readonly clock: ClockService
  readonly id: IdService
  readonly activity: ActivityPort
  readonly logger: LoggerService
}

const KEEP_ALIVE_MS = 5 * 60_000

class ChatGptAuthServiceImpl implements ChatGptAuthService {
  readonly #deps: ChatGptAuthServiceDeps
  readonly #status = new WritableStore<ChatGptStatus>({}, isDeepEqual)
  #attemptId: string | null = null
  #keepAliveStarted = false

  constructor(deps: ChatGptAuthServiceDeps) {
    this.#deps = deps
    deps.activity.subscribeResume(() => void this.#keepAlive())
  }

  readonly get = (): ChatGptStatus => this.#status.get()
  readonly subscribe = (listener: () => void) => this.#status.subscribe(listener)

  async signIn(options: ChatGptSignInOptions): Promise<ChatGptSignInResult> {
    const { ipc, settings, id } = this.#deps
    this.cancelSignIn()
    if ((await settings.whenLoaded()) === 'failed') {
      throw new AppError('io', 'Settings could not be loaded, so ChatGPT cannot be connected.')
    }
    const configId = options.configId ?? id.uuid()
    const { attemptId, url } = await ipc.call('chatgpt_sign_in_start', {
      configId,
      forceConsent: options.forceConsent ?? false,
      redirect: options.browser.redirect,
    })
    this.#attemptId = attemptId
    try {
      void this.#watchBrowser(options.browser, url, attemptId)
      const account = await ipc.call('chatgpt_sign_in_finish', { attemptId })
      const status: ChatGptEntryStatus = account.planEnabled ? 'connected' : 'plan-disabled'
      this.#upsertEntry(configId, account.email || account.name, options.makeDefault)
      this.#setStatus(configId, status)
      this.#startKeepAlive()
      if (status === 'connected') {
        await this.#tryRefreshModels(configId)
      }
      return { configId, status }
    } finally {
      if (this.#attemptId === attemptId) {
        this.#attemptId = null
      }
    }
  }

  cancelSignIn(): void {
    if (this.#attemptId !== null) {
      void this.#deps.ipc.call('chatgpt_sign_in_cancel', { attemptId: this.#attemptId })
    }
  }

  async submitCallbackUrl(url: string): Promise<void> {
    if (this.#attemptId === null) {
      throw new AppError('notFound', 'No ChatGPT sign-in is running.')
    }
    await this.#deps.ipc.call('chatgpt_sign_in_submit', { attemptId: this.#attemptId, url })
  }

  async accessToken(configId: string, options?: { rejected?: string }): Promise<string> {
    try {
      const token = await this.#deps.ipc.call('chatgpt_access_token', {
        configId,
        rejected: options?.rejected ?? null,
      })
      this.#markUsable(configId, token.planEnabled)
      this.#startKeepAlive()
      return token.accessToken
    } catch (error) {
      if (isAppError(error) && error.kind === 'auth') {
        this.#setStatus(configId, 'reauth-required')
      }
      throw error
    }
  }

  async refreshModels(configId: string): Promise<void> {
    const models = await this.#deps.ipc.call('chatgpt_models', { configId })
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
    const revoked = await this.#deps.ipc.call('chatgpt_disconnect', { configId })
    this.#setStatus(configId, 'reauth-required')
    return { revoked }
  }

  async remove(configId: string): Promise<void> {
    await this.#deps.ipc.call('chatgpt_remove', { configId })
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

  #markUsable(configId: string, planEnabled: boolean): void {
    const current = this.#status.get()[configId]
    if (!planEnabled) {
      this.#setStatus(configId, 'plan-disabled')
    } else if (
      current === undefined ||
      current === 'reauth-required' ||
      current === 'plan-disabled'
    ) {
      this.#setStatus(configId, 'connected')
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
    if (!finished && this.#attemptId === attemptId) {
      this.cancelSignIn()
    }
  }

  #upsertEntry(configId: string, accountLabel: string, makeDefault: boolean): void {
    this.#deps.settings.updateWith((current) => {
      const existing = current.aiProviders.find((entry) => entry.id === configId)
      if (existing?.provider === 'chatgpt') {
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
   * Keeps the tokens fresh once this window signs in or hands out a token.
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

export function createChatGptAuthService(deps: ChatGptAuthServiceDeps): ChatGptAuthService {
  return new ChatGptAuthServiceImpl(deps)
}
