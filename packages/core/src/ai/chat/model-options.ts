import type {
  AiProviderConfig,
  AiProviderId,
  ChatModelSelection,
  LocalCliProviderId,
} from '../../settings/schema.ts'
import { aiProvider, isLocalCliProvider } from '../provider-catalog.ts'
import { defaultAiProvider, type AiProvidersState } from '../provider-config.ts'

/**
 * The chat screen's model picker (Plan 10): every configured provider offers
 * its full curated model list, not just the entry's default model. These are
 * pure derivations over the configured-provider state — the choice itself is
 * the `chatModelSelection` settings key, persisted so the next session starts
 * on the model the user picked last.
 */

/** One pick in the chat model picker: a configured provider entry + model. */
export interface ChatModelOption {
  /** The configured entry (`AiProviderConfig.id`) supplying the API key. */
  configId: string
  provider: AiProviderId
  /** The model identifier, sent verbatim on API calls. */
  modelId: string
  /** Display name (catalog label, or the raw id for custom models). */
  label: string
}

/**
 * Every model the chat picker offers, grouped consecutively per configured
 * entry: the provider's curated catalog, plus any dynamically discovered local
 * CLI models (e.g. Codex `models_cache.json`), plus the entry's configured
 * default model when it's a custom id outside the list.
 */
export function chatModelOptions(
  providers: AiProviderConfig[],
  discoveredCliModels?: Partial<Record<LocalCliProviderId, readonly string[]>>,
): ChatModelOption[] {
  return providers.flatMap((entry) => {
    const models: Array<{ id: string; label: string }> = aiProvider(entry.provider).models.map(
      (model) => ({ id: model.id, label: model.label }),
    )
    const seen = new Set(models.map((model) => model.id))
    if (isLocalCliProvider(entry.provider)) {
      for (const rawSlug of discoveredCliModels?.[entry.provider] ?? []) {
        const slug = rawSlug.trim()
        if (slug !== '' && !seen.has(slug)) {
          seen.add(slug)
          models.push({ id: slug, label: slug })
        }
      }
    }
    if (!seen.has(entry.model)) {
      models.push({ id: entry.model, label: entry.model })
    }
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
