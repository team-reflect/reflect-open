import type { AnthropicProvider } from '@reflect/modules/ai-sdk/anthropic'
import type { GoogleProvider } from '@reflect/modules/ai-sdk/google'
import type { OpenAIProvider } from '@reflect/modules/ai-sdk/openai'
import type {
  AiProviderConfig,
  AiProviderId,
  ApiKeyAiProviderId,
  ChatGptModel,
} from '../settings/schema.ts'

import { DEFAULT_OPENAI_COMPATIBLE_MODEL } from './openai-compatible.ts'

type NonEmptyArray<ElementType> = [ElementType, ...ElementType[]]

/**
 * The static BYOK provider catalog (Plan 10): display names, key hints, and
 * the curated model list per provider. The user's chosen entries live in
 * settings as `AiProviderConfig` values.
 */

/**
 * One selectable model in a provider's curated list.
 */
export interface AiModelOption<Id extends string = string> {
  /**
   * The provider's model identifier, sent verbatim on API calls.
   */
  id: Id
  label: string
  /**
   * The model's context window in tokens. A deliberate floor: the chat budget
   * (`ai/chat/context-window`) must never exceed the real window, so
   * undershooting is safe.
   */
  contextWindow: number
}

export interface AiProviderInfo<Id extends AiProviderId = AiProviderId> {
  id: Id
  label: string
  apiKeyRequired: boolean
  /**
   * Placeholder illustrating the provider's API-key format.
   */
  keyPlaceholder: string
  /**
   * Curated models, most capable first. The first is the picker default.
   */
  models: NonEmptyArray<AiModelOption>
}

/**
 * Drop the `(string & {})` escape hatch, leaving only the known literals.
 */
type KnownId<T> = T extends string ? (string extends T ? never : T) : never

type AnthropicModelId = KnownId<Parameters<AnthropicProvider>[0]>
type GoogleModelId = KnownId<Parameters<GoogleProvider>[0]>
type OpenAIModelId = KnownId<Parameters<OpenAIProvider>[0]>

// https://developers.openai.com/api/docs/models/all
// https://github.com/vercel/ai/blob/@ai-sdk/openai@4.0.134/packages/openai/src/openai-model-catalog.ts#L194
const OPENAI_MODELS: NonEmptyArray<AiModelOption<OpenAIModelId>> = [
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', contextWindow: 1_000_000 },
  { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', contextWindow: 1_000_000 },
  { id: 'gpt-6-astra', label: 'GPT-6 Astra', contextWindow: 1_000_000 },
  { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', contextWindow: 1_000_000 },
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', contextWindow: 1_000_000 },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', contextWindow: 1_000_000 },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', contextWindow: 1_000_000 },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', contextWindow: 1_000_000 },
  { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra', contextWindow: 1_000_000 },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', contextWindow: 1_000_000 },
  { id: 'gpt-5.5', label: 'GPT-5.5', contextWindow: 1_000_000 },
  { id: 'gpt-5.4', label: 'GPT-5.4', contextWindow: 1_000_000 },
  { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', contextWindow: 400_000 },
]

// https://platform.claude.com/docs/en/models/overview
// https://github.com/vercel/ai/blob/@ai-sdk/anthropic@4.0.125/packages/anthropic/src/anthropic-model-catalog.ts#L185
// @ts-expect-error Remove when @ai-sdk/anthropic lists Claude Opus 5.6 and Sonnet 5.6.
const ANTHROPIC_MODELS: NonEmptyArray<AiModelOption<AnthropicModelId>> = [
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', contextWindow: 1_000_000 },
  { id: 'claude-fable-5-1', label: 'Claude Fable 5.1', contextWindow: 1_000_000 },
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', contextWindow: 1_000_000 },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', contextWindow: 1_000_000 },
  { id: 'claude-fable-5', label: 'Claude Fable 5', contextWindow: 1_000_000 },
  { id: 'claude-opus-5', label: 'Claude Opus 5', contextWindow: 1_000_000 },
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8', contextWindow: 1_000_000 },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', contextWindow: 1_000_000 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', contextWindow: 1_000_000 },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', contextWindow: 1_000_000 },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', contextWindow: 1_000_000 },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', contextWindow: 200_000 },
]

// https://github.com/vercel/ai/blob/@ai-sdk/google@4.0.146/packages/google/src/google-model-catalog.ts#L373
const GOOGLE_MODELS: NonEmptyArray<AiModelOption<GoogleModelId>> = [
  { id: 'gemini-pro-latest', label: 'Gemini Pro Latest', contextWindow: 1_000_000 },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', contextWindow: 1_000_000 },
  { id: 'gemini-helium', label: 'Gemini Helium', contextWindow: 1_000_000 },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', contextWindow: 1_000_000 },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', contextWindow: 1_000_000 },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', contextWindow: 1_000_000 },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview', contextWindow: 1_000_000 },
  { id: 'gemini-flash-latest', label: 'Gemini Flash Latest', contextWindow: 1_000_000 },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', contextWindow: 1_000_000 },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', contextWindow: 1_000_000 },
  { id: 'gemini-flash-lite-latest', label: 'Gemini Flash Lite Latest', contextWindow: 1_000_000 },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', contextWindow: 1_000_000 },
]

/**
 * The providers a user adds with an API key form, in picker order.
 */
export const API_KEY_AI_PROVIDERS: NonEmptyArray<AiProviderInfo<ApiKeyAiProviderId>> = [
  {
    id: 'openai',
    label: 'OpenAI',
    apiKeyRequired: true,
    keyPlaceholder: 'sk-…',
    models: OPENAI_MODELS,
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    apiKeyRequired: true,
    keyPlaceholder: 'sk-ant-…',
    models: ANTHROPIC_MODELS,
  },
  {
    id: 'google',
    label: 'Google Gemini',
    apiKeyRequired: true,
    keyPlaceholder: 'AIza…',
    models: GOOGLE_MODELS,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    apiKeyRequired: true,
    keyPlaceholder: 'sk-or-v1-…',
    models: [
      { id: 'openrouter/auto', label: 'Auto Router', contextWindow: 2_000_000 },
      { id: '~openai/gpt-sol-latest', label: 'OpenAI GPT Sol Latest', contextWindow: 1_000_000 },
      {
        id: '~anthropic/claude-sonnet-latest',
        label: 'Claude Sonnet Latest',
        contextWindow: 1_000_000,
      },
      { id: 'openai/gpt-6.3-astra', label: 'GPT-6.3 Astra', contextWindow: 1_000_000 },
      { id: 'openai/gpt-6.2-astra', label: 'GPT-6.2 Astra', contextWindow: 1_000_000 },
      { id: 'openai/gpt-6-astra', label: 'GPT-6 Astra', contextWindow: 1_000_000 },
      { id: 'openai/gpt-6.2-sol', label: 'GPT-6.2 Sol', contextWindow: 1_000_000 },
      { id: 'openai/gpt-6.1-sol', label: 'GPT-6.1 Sol', contextWindow: 1_000_000 },
      { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna', contextWindow: 1_000_000 },
      { id: 'openai/gpt-5.6-sol', label: 'GPT-5.6 Sol', contextWindow: 1_000_000 },
      {
        id: 'anthropic/claude-opus-5.6',
        label: 'Claude Opus 5.6',
        contextWindow: 1_000_000,
      },
      {
        id: 'anthropic/claude-sonnet-5.6',
        label: 'Claude Sonnet 5.6',
        contextWindow: 1_000_000,
      },
      { id: 'google/gemini-4-neon', label: 'Gemini 4 Neon', contextWindow: 1_000_000 },
      { id: 'google/gemini-helium', label: 'Gemini Helium', contextWindow: 1_000_000 },
    ],
  },
  {
    id: 'openai-compatible',
    label: 'OpenAI-compatible',
    apiKeyRequired: false,
    keyPlaceholder: 'Optional API key',
    models: [{ id: DEFAULT_OPENAI_COMPATIBLE_MODEL, label: 'Local model', contextWindow: 128_000 }],
  },
]

export const AI_PROVIDERS: NonEmptyArray<AiProviderInfo> = [
  ...API_KEY_AI_PROVIDERS,
  {
    // The account's own model list replaces these once it is fetched; they
    // give labels and context windows to the ids it shares with OpenAI.
    id: 'chatgpt',
    label: 'ChatGPT',
    apiKeyRequired: false,
    keyPlaceholder: '',
    models: OPENAI_MODELS,
  },
]

/**
 * The catalog entry for `id`. Every `AiProviderId` is in the catalog.
 */
export function aiProvider(id: AiProviderId): AiProviderInfo {
  const provider = AI_PROVIDERS.find((candidate) => candidate.id === id)
  if (!provider) {
    throw new Error(`unknown AI provider: ${id}`)
  }
  return provider
}

export function aiProviderRequiresApiKey(id: AiProviderId): boolean {
  return aiProvider(id).apiKeyRequired
}

/**
 * The models an entry offers: a ChatGPT entry's fetched list, else the
 * provider's curated catalog.
 */
export function providerModels(entry: AiProviderConfig): readonly ChatGptModel[] {
  return entry.provider === 'chatgpt' && entry.models.length > 0
    ? entry.models
    : aiProvider(entry.provider).models
}

/**
 * Display name for a model of `entry`, falling back to the raw id for models
 * outside its list (a settings document may carry ids added by a newer version).
 */
export function aiModelLabel(entry: AiProviderConfig, modelId: string): string {
  const match = providerModels(entry).find((model) => model.id === modelId)
  return match?.label ?? modelId
}

/**
 * Floor for models outside the curated list (a settings document may carry
 * ids added by a newer version): small enough to be safe on any model worth
 * configuring, large enough not to cripple the history.
 */
export const DEFAULT_CONTEXT_WINDOW = 128_000

/**
 * Context window (in tokens) for a model, falling back to
 * {@link DEFAULT_CONTEXT_WINDOW} for ids outside the curated list.
 */
export function modelContextWindow(provider: AiProviderId, modelId: string): number {
  const match = aiProvider(provider).models.find((model) => model.id === modelId)
  return match?.contextWindow ?? DEFAULT_CONTEXT_WINDOW
}
