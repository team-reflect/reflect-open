import type { IdService } from '../ports/id-service.ts'
import type { PlatformFacts } from '../ports/platform-facts.ts'
import { AppError } from '../errors.ts'
import { combineStores, type Store } from '../store.ts'
import type { Unlisten } from '../unlisten.ts'
import { isHttpBaseUrl, normalizeOpenAICompatibleBaseUrl } from '../lib/http-url.ts'
import type {
  AiProviderConfig,
  ChatModelSelection,
  LocalCliProviderConfig,
  LocalCliProviderId,
  ManualAiProviderConfig,
  ManualAiProviderId,
  Settings,
} from '../settings/schema.ts'
import type { SettingsService } from '../settings/settings-service.ts'
import type { AiCredentialService, AiKeyReader } from './ai-credential-service.ts'
import type { AiKeyValidationService } from './ai-key-validation-service.ts'
import { pickAudioMemoEnrichmentConfig } from './transcript-enrichment-service.ts'
import { chatModelOptions, resolveChatModel, type ChatModelOption } from './chat/model-options.ts'
import type { LocalCliService, LocalCliState, LocalCliStatus } from './local-cli/service.ts'
import {
  aiProvider,
  aiProviderRequiresApiKey,
  isLocalCliProviderConfig,
  LOCAL_CLI_DEFAULT_MODEL,
  LOCAL_CLI_PROVIDER_IDS,
  localCliConfigId,
  localCliProviderFromConfigId,
  type AiAttachmentKind,
} from './provider-catalog.ts'
import {
  apiKeyHint,
  defaultAiProvider,
  pickAttachmentProvider,
  pickTranscriptionConfig,
  resolveTranscriptionTarget,
  withAiProviderAdded,
  withAiProviderRemoved,
  type AiProvidersState,
  type TranscriptionConfig,
  type TranscriptionMiss,
  type TranscriptionTarget,
} from './provider-config.ts'
import { isDeepEqual } from '@ocavue/utils'

/**
 * What the add-provider dialog collects; the key goes to the keychain only.
 */
export interface NewAiProvider {
  provider: ManualAiProviderId
  model: string
  baseUrl?: string | undefined
  apiKey: string
  isDefault: boolean
}

/**
 * The result of checking a draft before it is saved.
 */
export type AiProviderDraftCheck =
  /**
   * The draft can be saved; `draft` has the trimmed key and the normalized base URL.
   */
  | { status: 'ready'; draft: NewAiProvider }
  /**
   * The draft cannot be saved; `message` says why.
   */
  | { status: 'rejected'; message: string }
  /**
   * The provider could not be reached to verify the key.
   */
  | { status: 'unreachable' }

export interface AiProviderConfigServiceDeps {
  readonly settings: SettingsService
  readonly credentials: AiCredentialService
  readonly keyValidation: AiKeyValidationService
  readonly localCli: LocalCliService
  readonly platform: PlatformFacts
  readonly id: IdService
}

/**
 * The configured AI provider entries (Plan 10), and which entry each AI
 * feature uses. This service owns the pairing of the settings document
 * (entries and default id) with the OS keychain (the key itself), so the
 * "settings entry and keychain entry" invariant has one owner.
 *
 * As a {@link Store}, its value is the entries and the default id, as the pure
 * transforms take them. It notifies only when those change, not when
 * `chatModelSelection` does.
 */
export interface AiProviderConfigService extends Store<AiProvidersState> {
  /**
   * The entry AI features use by default (`null` only when the list is empty).
   */
  defaultProvider: () => AiProviderConfig | null
  /**
   * The entry attachment-backed AI features (image/PDF OCR) should use for
   * `kind` (defaults to `'image'`): the app-wide default when it supports that
   * kind, otherwise the first capable provider, or `null` when none can handle
   * it.
   */
  attachmentProvider: (kind?: AiAttachmentKind) => AiProviderConfig | null
  /**
   * Store the key in the keychain, then add the settings entry. Rejects (and
   * adds nothing) if the keychain write fails, so an entry can never point
   * at a key that was never stored. Also rejects if the settings store could
   * not be read this session, so a key can never be stored for an entry that
   * won't survive a restart.
   */
  add(draft: NewAiProvider): Promise<void>
  /**
   * Delete the key from the keychain, then drop the settings entry.
   */
  remove(id: string): Promise<void>
  /**
   * Make the entry with `id` the app-wide default.
   */
  makeDefault(id: string): void
  /**
   * Change the default model used by the configured provider entry.
   */
  setDefaultModel(id: string, model: string): void
  /**
   * Check a draft before {@link AiProviderConfigService.add}: a required key
   * must be present, an OpenAI-compatible entry needs an http(s) base URL,
   * and the key is verified with a live probe. `unverified` skips the probe
   * (the "save anyway" path after an `unreachable` result).
   */
  checkDraft(draft: NewAiProvider, options: { unverified: boolean }): Promise<AiProviderDraftCheck>
  /**
   * Every model the chat picker offers, as a reactive store (includes
   * dynamically discovered local CLI models such as Codex `models_cache.json`).
   */
  readonly chatModelOptionsStore: Store<ChatModelOption[]>
  /**
   * Every model the chat picker offers; see {@link chatModelOptions}.
   */
  chatModelOptions(): ChatModelOption[]
  /**
   * The entry a chat turn should call, by the saved `chatModelSelection`.
   */
  chatModel(): AiProviderConfig | null
  /**
   * Save the chat model choice (`chatModelSelection` in the settings).
   */
  selectChatModel(selection: ChatModelSelection | null): void
  /**
   * The entry audio transcription should run on; see {@link pickTranscriptionConfig}.
   */
  transcriptionConfig(): TranscriptionConfig | null
  /**
   * The transcription entry with a usable key; see
   * {@link resolveTranscriptionTarget}. `getKey` defaults to a fresh pass
   * reader of the credential service.
   */
  resolveTranscriptionTarget(getKey?: AiKeyReader): Promise<TranscriptionTarget | TranscriptionMiss>
  /**
   * The small-model entry for audio memo enrichment.
   */
  audioMemoEnrichmentConfig(): AiProviderConfig | null
}

function collectDiscoveredCliModels(
  clis: readonly LocalCliStatus[],
): Partial<Record<LocalCliProviderId, readonly string[]>> {
  const discovered: Partial<Record<LocalCliProviderId, readonly string[]>> = {}
  for (const cli of clis) {
    if (cli.models.length > 0) {
      discovered[cli.provider] = cli.models
    }
  }
  return discovered
}

function buildDetectedCliConfigs(
  settings: Settings,
  localCliState: LocalCliState,
): LocalCliProviderConfig[] {
  if (!settings.localCliEnabled) {
    return []
  }
  const authenticatedProviders = new Set(
    localCliState.clis
      .filter((cli) => cli.installed && cli.authenticated)
      .map((cli) => cli.provider),
  )
  return LOCAL_CLI_PROVIDER_IDS.filter((providerId) => authenticatedProviders.has(providerId)).map(
    (providerId) => ({
      id: localCliConfigId(providerId),
      provider: providerId,
      model: settings.localCliModels[providerId] ?? LOCAL_CLI_DEFAULT_MODEL,
      keyHint: '',
    }),
  )
}

class AiProviderConfigServiceImpl implements AiProviderConfigService {
  readonly #deps: AiProviderConfigServiceDeps
  readonly #store: Store<AiProvidersState>
  readonly chatModelOptionsStore: Store<ChatModelOption[]>

  constructor(deps: AiProviderConfigServiceDeps) {
    this.#deps = deps
    this.#store = combineStores(
      [deps.settings, deps.localCli],
      (settings, localCliState): AiProvidersState => this.#deriveState(settings, localCliState),
      isDeepEqual,
    )
    this.chatModelOptionsStore = combineStores(
      [this.#store, deps.localCli],
      (providersState, localCliState): ChatModelOption[] => {
        return chatModelOptions(
          providersState.providers,
          collectDiscoveredCliModels(localCliState.clis),
        )
      },
      isDeepEqual,
    )
  }

  #deriveState(settings: Settings, localCliState: LocalCliState): AiProvidersState {
    const detectedCliConfigs = this.#deps.platform.isMacosDesktop
      ? buildDetectedCliConfigs(settings, localCliState)
      : []
    return {
      providers: [...settings.aiProviders, ...detectedCliConfigs],
      defaultProviderId: settings.defaultAiProviderId,
    }
  }

  readonly get = (): AiProvidersState => this.#store.get()
  readonly subscribe = (listener: () => void): Unlisten => this.#store.subscribe(listener)

  readonly defaultProvider = (): AiProviderConfig | null => defaultAiProvider(this.get())

  readonly attachmentProvider = (kind?: AiAttachmentKind): AiProviderConfig | null => {
    return pickAttachmentProvider(this.get(), kind)
  }

  // Every write goes through `updateWith` so the state is rebuilt from the
  // settings as they are when the update applies, not from a snapshot. The
  // keychain awaits make these genuinely concurrent: a second add/remove can
  // land mid-flight, and a snapshot-based write would clobber it (or
  // resurrect an entry whose key was already deleted).

  async add(draft: NewAiProvider): Promise<void> {
    const { settings, credentials, id: idService } = this.#deps
    // Refuse before the key touches the keychain: with an unreadable
    // settings store the entry would be session-only, and after a restart
    // the stored key would be orphaned with no UI left to delete it.
    // Awaiting the outcome (rather than reading a flag) also covers an add
    // racing the in-flight load that then fails.
    if ((await settings.whenLoaded()) === 'failed') {
      throw new AppError(
        'io',
        'Settings could not be loaded, so new AI providers cannot be saved. The API key was not stored.',
      )
    }
    const id = idService.uuid()
    const apiKey = draft.apiKey.trim()
    if (apiKey !== '' || aiProviderRequiresApiKey(draft.provider)) {
      await credentials.store(id, apiKey)
    }
    settings.updateWith((current) => {
      const activeDefault = defaultAiProvider(this.#deriveState(current, this.#deps.localCli.get()))
      const entry: ManualAiProviderConfig =
        draft.provider === 'openai-compatible'
          ? {
              id,
              provider: draft.provider,
              model: draft.model,
              baseUrl: normalizeOpenAICompatibleBaseUrl(draft.baseUrl ?? ''),
              keyHint: apiKeyHint(apiKey),
            }
          : {
              id,
              provider: draft.provider,
              model: draft.model,
              keyHint: apiKeyHint(apiKey),
            }
      const next = withAiProviderAdded(
        { providers: current.aiProviders, defaultProviderId: current.defaultAiProviderId },
        entry,
        draft.isDefault,
      )
      const preserveLocalCliDefault =
        !draft.isDefault &&
        current.aiProviders.length === 0 &&
        activeDefault !== null &&
        isLocalCliProviderConfig(activeDefault)
      return {
        aiProviders: next.providers,
        defaultAiProviderId: preserveLocalCliDefault ? activeDefault.id : next.defaultProviderId,
      }
    })
  }

  async remove(id: string): Promise<void> {
    if (localCliProviderFromConfigId(id) !== null) {
      return
    }
    const { settings, credentials } = this.#deps
    // Keychain first, deliberately. The two stores can't be updated
    // transactionally; interrupted in this order, the leftover is a
    // visibly dead settings row the user can remove again. The reverse
    // order would strand the credential invisibly in the keychain: the
    // keyring API can't enumerate entries, so it could never be swept.
    // The settings write itself is retried by the settings service on failure.
    await credentials.remove(id)
    settings.updateWith((current) => {
      const next = withAiProviderRemoved(
        { providers: current.aiProviders, defaultProviderId: current.defaultAiProviderId },
        id,
      )
      return { aiProviders: next.providers, defaultAiProviderId: next.defaultProviderId }
    })
  }

  makeDefault(id: string): void {
    this.#deps.settings.updateWith(() => ({ defaultAiProviderId: id }))
  }

  setDefaultModel(id: string, model: string): void {
    const normalizedModel = model.trim()
    if (normalizedModel === '') {
      return
    }
    const cliProvider = localCliProviderFromConfigId(id)
    if (cliProvider !== null) {
      this.#deps.settings.updateWith((current) => ({
        localCliModels: { ...current.localCliModels, [cliProvider]: normalizedModel },
      }))
      return
    }
    this.#deps.settings.updateWith((current) => ({
      aiProviders: current.aiProviders.map((provider) => {
        return provider.id === id ? { ...provider, model: normalizedModel } : provider
      }),
    }))
  }

  async checkDraft(
    draft: NewAiProvider,
    options: { unverified: boolean },
  ): Promise<AiProviderDraftCheck> {
    const apiKey = draft.apiKey.trim()
    const requiresApiKey = aiProviderRequiresApiKey(draft.provider)
    const provider = aiProvider(draft.provider)
    const baseUrl =
      draft.provider === 'openai-compatible'
        ? normalizeOpenAICompatibleBaseUrl(draft.baseUrl ?? '')
        : undefined
    if (requiresApiKey && apiKey === '') {
      return { status: 'rejected', message: 'Enter an API key.' }
    }
    if (
      draft.provider === 'openai-compatible' &&
      (baseUrl === undefined || !isHttpBaseUrl(baseUrl))
    ) {
      return { status: 'rejected', message: 'Enter an http(s) endpoint URL.' }
    }
    if (!options.unverified) {
      const validation = await this.#deps.keyValidation.validate({
        provider: draft.provider,
        apiKey,
        baseUrl,
      })
      if (validation === 'invalid') {
        return {
          status: 'rejected',
          message:
            draft.provider === 'openai-compatible' && apiKey === ''
              ? `${provider.label} endpoint requires an API key.`
              : `${provider.label} rejected this API key.`,
        }
      }
      if (validation === 'unreachable') {
        return { status: 'unreachable' }
      }
    }
    return { status: 'ready', draft: { ...draft, apiKey, baseUrl } }
  }

  chatModelOptions(): ChatModelOption[] {
    return this.chatModelOptionsStore.get()
  }

  chatModel(): AiProviderConfig | null {
    return resolveChatModel(this.get(), this.#deps.settings.get().chatModelSelection)
  }

  selectChatModel(selection: ChatModelSelection | null): void {
    this.#deps.settings.update({ chatModelSelection: selection })
  }

  transcriptionConfig(): TranscriptionConfig | null {
    return pickTranscriptionConfig(this.get())
  }

  async resolveTranscriptionTarget(
    getKey?: AiKeyReader,
  ): Promise<TranscriptionTarget | TranscriptionMiss> {
    return await resolveTranscriptionTarget(
      this.get(),
      getKey ?? this.#deps.credentials.createPassReader(),
    )
  }

  audioMemoEnrichmentConfig(): AiProviderConfig | null {
    return pickAudioMemoEnrichmentConfig(this.get())
  }
}

export function createAiProviderConfigService(
  deps: AiProviderConfigServiceDeps,
): AiProviderConfigService {
  return new AiProviderConfigServiceImpl(deps)
}
