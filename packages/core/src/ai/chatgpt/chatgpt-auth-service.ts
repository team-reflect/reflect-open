import { isDeepEqual } from '@ocavue/utils'
import { isAppError } from '../../errors.ts'
import type { IpcBridgeService } from '../../ipc/ipc-service.ts'
import type { LoggerService } from '../../ports/logger-service.ts'
import type { ActivityPort } from '../../ports/activity-port.ts'
import type { IdService } from '../../ports/id-service.ts'
import type { ChatGptModel, ChatGptProviderConfig } from '../../settings/schema.ts'
import type { SettingsService } from '../../settings/settings-service.ts'
import { WritableStore, type Store } from '../../store.ts'
import { aiProvider } from '../provider-catalog.ts'
import { withAiProviderAdded } from '../provider-config.ts'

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
   * Ends the sign-in.
   */
  readonly signal: AbortSignal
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
  signIn(options: ChatGptSignInOptions): Promise<void>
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
  reportStatus(configId: string, status: Exclude<ChatGptEntryStatus, 'plan-disabled'>): void
  /**
   * Revokes the tokens and deletes the keychain record. The settings entry stays.
   */
  remove(configId: string): Promise<void>
}

export interface ChatGptAuthServiceDeps {
  readonly ipc: IpcBridgeService
  readonly settings: SettingsService
  readonly id: IdService
  readonly activity: ActivityPort
  readonly logger: LoggerService
}

class ChatGptAuthServiceImpl implements ChatGptAuthService {
  readonly #deps: ChatGptAuthServiceDeps
  readonly #status = new WritableStore<ChatGptStatus>({}, isDeepEqual)
  #checked = false
  constructor(deps: ChatGptAuthServiceDeps) {
    this.#deps = deps
    deps.activity.subscribeResume(() => void this.#refreshAll())
  }

  readonly get = (): ChatGptStatus => this.#status.get()
  /**
   * The first subscriber also reads the status of every entry.
   */
  readonly subscribe = (listener: () => void) => {
    if (!this.#checked) {
      this.#checked = true
      void this.#refreshAll()
    }
    return this.#status.subscribe(listener)
  }

  async signIn(options: ChatGptSignInOptions): Promise<void> {
    const { ipc, id } = this.#deps
    const configId = options.configId ?? id.uuid()
    const { attemptId, url } = await ipc.call('chatgpt_sign_in_start', {
      configId,
      forceConsent: options.forceConsent ?? false,
      redirect: options.browser.redirect,
    })
    const cancel = (): void => void ipc.call('chatgpt_sign_in_cancel', { attemptId })
    const done = new AbortController()
    options.signal.addEventListener('abort', cancel, { signal: done.signal })
    if (options.signal.aborted) cancel()
    void options.browser.open(url).then((finished) => {
      if (!finished) cancel()
    }, cancel)
    try {
      const account = await ipc.call('chatgpt_sign_in_finish', { attemptId })
      this.#upsertEntry(configId, account.email || account.name)
      this.#setStatus(configId, account.planEnabled ? 'connected' : 'plan-disabled')
      if (account.planEnabled) {
        await this.#tryRefreshModels(configId)
      }
    } finally {
      done.abort()
    }
  }

  async accessToken(configId: string, options?: { rejected?: string }): Promise<string> {
    const token = await this.#withAuth(configId, () => {
      return this.#deps.ipc.call('chatgpt_access_token', {
        configId,
        rejected: options?.rejected ?? null,
      })
    })
    this.#markUsable(configId, token.planEnabled)
    return token.accessToken
  }

  async refreshModels(configId: string): Promise<void> {
    const models = await this.#withAuth(configId, () => {
      return this.#deps.ipc.call('chatgpt_models', { configId })
    })
    this.#deps.settings.updateWith((current) => ({
      aiProviders: current.aiProviders.map((entry) => {
        return entry.id === configId && entry.provider === 'chatgpt'
          ? { ...entry, models, model: pickModel(entry, models) }
          : entry
      }),
    }))
  }

  reportStatus(configId: string, status: Exclude<ChatGptEntryStatus, 'plan-disabled'>): void {
    this.#setStatus(configId, status)
  }

  async remove(configId: string): Promise<void> {
    await this.#deps.ipc.call('chatgpt_remove', { configId })
    const { [configId]: _removed, ...rest } = this.#status.get()
    this.#status.set(rest)
  }

  /**
   * Runs `call`; an `auth` error marks the entry as `reauth-required`.
   */
  async #withAuth<T>(configId: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (error) {
      if (isAppError(error) && error.kind === 'auth') {
        this.#setStatus(configId, 'reauth-required')
      }
      throw error
    }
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

  #upsertEntry(configId: string, accountLabel: string): void {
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
        false,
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
   * Reads the status of every signed-in entry, refreshing tokens close to expiry.
   */
  async #refreshAll(): Promise<void> {
    const entries = this.#deps.settings.get().aiProviders.filter((entry) => {
      return entry.provider === 'chatgpt' && this.#status.get()[entry.id] !== 'reauth-required'
    })
    for (const entry of entries) {
      try {
        await this.accessToken(entry.id)
      } catch (error) {
        this.#deps.logger.info('chatgpt: token refresh failed', error)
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
