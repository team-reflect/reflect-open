import type { AiProviderConfig, AiProviderId, ChatModelSelection } from '../../settings/schema.ts'
import { providerModels } from '../provider-catalog.ts'
import { defaultAiProvider, type AiProvidersState } from '../provider-config.ts'

/**
 * The chat model picker: every configured provider offers its full curated
 * model list, not just the entry's default model. The choice itself is the
 * persisted `chatModelSelection` settings key.
 */

/**
 * One pick in the chat model picker: a configured provider entry and a model.
 */
export interface ChatModelOption {
  /**
   * The `AiProviderConfig.id` of the entry that supplies the API key.
   */
  configId: string
  provider: AiProviderId
  /**
   * Sent verbatim on API calls.
   */
  modelId: string
  /**
   * The catalog label, or the raw id for custom models.
   */
  label: string
}

/**
 * Every model the chat picker offers, grouped consecutively per configured
 * entry: the provider's curated catalog (a ChatGPT entry's own fetched list),
 * plus the entry's default model when it is a custom id outside the catalog.
 */
export function chatModelOptions(providers: AiProviderConfig[]): ChatModelOption[] {
  return providers.flatMap((entry) => {
    const catalog = providerModels(entry)
    const models = catalog.some((model) => model.id === entry.model)
      ? catalog
      : [...catalog, { id: entry.model, label: entry.model }]
    return models.map((model) => ({
      configId: entry.id,
      provider: entry.provider,
      modelId: model.id,
      label: model.label,
    }))
  })
}

/**
 * The provider entry a chat turn should call, with `selection`'s model
 * applied. A null or dangling selection (the entry was removed) falls back to
 * the app default entry and its configured default model.
 */
export function resolveChatModel(
  state: AiProvidersState,
  selection: ChatModelSelection | null,
): AiProviderConfig | null {
  if (selection !== null) {
    const entry = state.providers.find((provider) => provider.id === selection.configId)
    if (entry !== undefined) {
      return { ...entry, model: selection.modelId }
    }
  }
  return defaultAiProvider(state)
}
