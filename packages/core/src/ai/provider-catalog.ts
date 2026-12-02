import type { AnthropicProvider } from '@reflect/modules/ai-sdk/anthropic'
import type { GoogleProvider } from '@reflect/modules/ai-sdk/google'
import type { OpenAIProvider } from '@reflect/modules/ai-sdk/openai'
import {
  localCliProviderIdSchema,
  type AiProviderConfig,
  type AiProviderId,
  type LocalCliProviderConfig,
  type LocalCliProviderId,
  type ManualAiProviderId,
} from '../settings/schema.ts'

import { DEFAULT_OPENAI_COMPATIBLE_MODEL } from './openai-compatible.ts'

/** A compile-time guarantee that an array has at least one element. */
type NonEmptyArray<ElementType> = [ElementType, ...ElementType[]]

/**
 * Local AI CLI providers supported on macOS desktop, in default priority order.
 */
export const LOCAL_CLI_PROVIDER_IDS = ['claude-code', 'codex', 'gemini-cli'] as const

/**
 * Sentinel model id meaning "let the local CLI pick its own configured default model".
 */
export const LOCAL_CLI_DEFAULT_MODEL = 'default'

const LOCAL_CLI_CONFIG_ID_PREFIX = 'local-cli:'

/**
 * Stable synthetic config id for a detected local AI CLI provider.
 */
export function localCliConfigId(provider: LocalCliProviderId): string {
  return `${LOCAL_CLI_CONFIG_ID_PREFIX}${provider}`
}

/**
 * Extract the {@link LocalCliProviderId} from a synthetic config id, or `null`
 * for manually added provider ids.
 */
export function localCliProviderFromConfigId(id: string): LocalCliProviderId | null {
  if (!id.startsWith(LOCAL_CLI_CONFIG_ID_PREFIX)) {
    return null
  }
  const parsed = localCliProviderIdSchema.safeParse(id.slice(LOCAL_CLI_CONFIG_ID_PREFIX.length))
  return parsed.success ? parsed.data : null
}

/**
 * Type guard narrowing an {@link AiProviderId} to a {@link LocalCliProviderId}.
 */
export function isLocalCliProvider(id: AiProviderId): id is LocalCliProviderId {
  return (LOCAL_CLI_PROVIDER_IDS as readonly string[]).includes(id)
}

/**
 * Type guard narrowing an {@link AiProviderConfig} to a {@link LocalCliProviderConfig}.
 */
export function isLocalCliProviderConfig(
  config: AiProviderConfig,
): config is LocalCliProviderConfig {
  return isLocalCliProvider(config.provider)
}

/**
 * The static BYOK provider catalog (Plan 10): display names, key hints, and
 * the curated model list the settings UI offers per provider. This is policy
 * data, not configuration — the user's chosen entries live in settings as
 * `AiProviderConfig` values.
 */

/** One selectable model in a provider's curated list. */
export interface AiModelOption<Id extends string = string> {
  /** The provider's model identifier, sent verbatim on API calls. */
  id: Id
  /** Human-readable name shown in pickers. */
  label: string
  /**
   * The model's context window in tokens — a deliberate floor, not a spec
   * sheet: the chat engine only needs a budget that never exceeds the real
   * window (`ai/chat/context-window`), so undershooting is safe and exact
   * vendor numbers don't matter.
   */
  contextWindow: number
}

/** One supported AI provider. */
export interface AiProviderInfo<Id extends AiProviderId = AiProviderId> {
  id: Id
  /** Human-readable provider name shown in pickers. */
  label: string
  /** Whether a non-empty key must be stored before this provider can be used. */
  apiKeyRequired: boolean
  /** Placeholder illustrating the provider's API-key format. */
  keyPlaceholder: string
  /** Curated models, most capable first (the first is the picker default). */
  models: NonEmptyArray<AiModelOption>
}

/** Drop the `(string & {})` escape hatch, leaving only the known literals. */
type KnownId<T> = T extends string ? (string extends T ? never : T) : never

type AnthropicModelId = KnownId<Parameters<AnthropicProvider>[0]>
type GoogleModelId = KnownId<Parameters<GoogleProvider>[0]>
type OpenAIModelId = KnownId<Parameters<OpenAIProvider>[0]>

// https://developers.openai.com/api/docs/models/all
// https://github.com/vercel/ai/blob/ai@7.0.173/packages/openai/src/openai-model-catalog.ts#L128
const OPENAI_MODELS: NonEmptyArray<AiModelOption<OpenAIModelId>> = [
  { id: 'gpt-6-astra', label: 'GPT-6 Astra', contextWindow: 1_000_000 },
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
// https://github.com/vercel/ai/blob/ai@7.0.173/packages/anthropic/src/anthropic-model-catalog.ts#L251
const ANTHROPIC_MODELS: NonEmptyArray<AiModelOption<AnthropicModelId>> = [
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', contextWindow: 1_000_000 },
  { id: 'claude-fable-5-1', label: 'Claude Fable 5.1', contextWindow: 1_000_000 },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', contextWindow: 1_000_000 },
  { id: 'claude-fable-5', label: 'Claude Fable 5', contextWindow: 1_000_000 },
  { id: 'claude-opus-5', label: 'Claude Opus 5', contextWindow: 1_000_000 },
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8', contextWindow: 1_000_000 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', contextWindow: 1_000_000 },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', contextWindow: 1_000_000 },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', contextWindow: 1_000_000 },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', contextWindow: 200_000 },
]

// https://github.com/vercel/ai/blob/ai@7.0.173/packages/google/src/google-model-catalog.ts#L112
const GOOGLE_MODELS: NonEmptyArray<AiModelOption<GoogleModelId>> = [
  { id: 'gemini-pro-latest', label: 'Gemini Pro Latest', contextWindow: 1_000_000 },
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
 * The 5 manually configurable BYOK providers offered by the "Add provider" form.
 */
export const MANUAL_AI_PROVIDERS: NonEmptyArray<AiProviderInfo<ManualAiProviderId>> = [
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
      { id: 'openai/gpt-6-astra', label: 'GPT-6 Astra', contextWindow: 1_000_000 },
      { id: 'openai/gpt-6.1-sol', label: 'GPT-6.1 Sol', contextWindow: 1_000_000 },
      { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna', contextWindow: 1_000_000 },
      { id: 'openai/gpt-5.6-sol', label: 'GPT-5.6 Sol', contextWindow: 1_000_000 },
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

/**
 * The auto-detected local AI CLI providers available on macOS desktop.
 */
export const LOCAL_CLI_PROVIDERS: NonEmptyArray<AiProviderInfo<LocalCliProviderId>> = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    apiKeyRequired: false,
    keyPlaceholder: '',
    models: [
      { id: LOCAL_CLI_DEFAULT_MODEL, label: 'Default', contextWindow: 1_000_000 },
      { id: 'sonnet', label: 'Claude Sonnet', contextWindow: 1_000_000 },
      { id: 'opus', label: 'Claude Opus', contextWindow: 1_000_000 },
      { id: 'haiku', label: 'Claude Haiku', contextWindow: 1_000_000 },
    ],
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    apiKeyRequired: false,
    keyPlaceholder: '',
    models: [{ id: LOCAL_CLI_DEFAULT_MODEL, label: 'Default', contextWindow: 1_000_000 }],
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    apiKeyRequired: false,
    keyPlaceholder: '',
    models: [
      { id: LOCAL_CLI_DEFAULT_MODEL, label: 'Default', contextWindow: 1_000_000 },
      { id: 'pro', label: 'Gemini Pro', contextWindow: 1_000_000 },
      { id: 'flash', label: 'Gemini Flash', contextWindow: 1_000_000 },
    ],
  },
]

export const AI_PROVIDERS: NonEmptyArray<AiProviderInfo> = [
  ...MANUAL_AI_PROVIDERS,
  ...LOCAL_CLI_PROVIDERS,
]

/** The catalog entry for `id` (every `AiProviderId` is in the catalog). */
export function aiProvider(id: AiProviderId): AiProviderInfo {
  const provider = AI_PROVIDERS.find((candidate) => candidate.id === id)
  if (!provider) {
    throw new Error(`unknown AI provider: ${id}`)
  }
  return provider
}

/** Whether a configured provider must have a non-empty keychain secret. */
export function aiProviderRequiresApiKey(id: AiProviderId): boolean {
  return aiProvider(id).apiKeyRequired
}

/**
 * Binary attachment kinds supported by AI workflows (for example asset OCR and
 * link-capture screenshots).
 */
export type AiAttachmentKind = 'image' | 'pdf'

/**
 * Whether a provider supports binary attachments of `kind` (defaults to
 * `'image'`). Gemini CLI headless mode runs with tools disabled and text-only
 * stdin, so it accepts no binary attachments. Codex CLI attaches image files
 * via `--image`, so it accepts `'image'` attachments but not `'pdf'`.
 */
export function aiProviderSupportsAttachments(
  id: AiProviderId,
  kind: AiAttachmentKind = 'image',
): boolean {
  if (id === 'gemini-cli') {
    return false
  }
  if (id === 'codex') {
    return kind === 'image'
  }
  return true
}

/**
 * Display name for a model, falling back to the raw id for models outside the
 * curated list (a settings document may carry ids added by a newer version).
 */
export function aiModelLabel(provider: AiProviderId, modelId: string): string {
  const match = aiProvider(provider).models.find((model) => model.id === modelId)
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
