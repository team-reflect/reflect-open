import { describe, expect, it } from 'vitest'
import {
  AI_PROVIDERS,
  DEFAULT_CONTEXT_WINDOW,
  LOCAL_CLI_DEFAULT_MODEL,
  LOCAL_CLI_PROVIDER_IDS,
  MANUAL_AI_PROVIDERS,
  aiProviderSupportsAttachments,
  isLocalCliProvider,
  isLocalCliProviderConfig,
  localCliConfigId,
  localCliProviderFromConfigId,
  modelContextWindow,
} from './provider-catalog.ts'

describe('AI_PROVIDERS', () => {
  it('orders each provider’s models from most to least capable', () => {
    expect(
      AI_PROVIDERS.map((provider) => ({
        id: provider.id,
        models: provider.models.map((model) => model.id),
      })),
    ).toEqual([
      {
        id: 'openai',
        models: [
          'gpt-6-astra',
          'gpt-6.1-sol',
          'gpt-6.1-terra',
          'gpt-6-luna',
          'gpt-5.6-sol',
          'gpt-5.6-terra',
          'gpt-5.6-luna',
          'gpt-5.5',
          'gpt-5.4',
          'gpt-5.4-mini',
        ],
      },
      {
        id: 'anthropic',
        models: [
          'claude-fable-5-2',
          'claude-fable-5-1',
          'claude-opus-5-5',
          'claude-fable-5',
          'claude-opus-5',
          'claude-opus-4-8',
          'claude-sonnet-5-5',
          'claude-sonnet-4-6',
          'claude-haiku-5-5',
          'claude-haiku-4-5',
        ],
      },
      {
        id: 'google',
        models: [
          'gemini-pro-latest',
          'gemini-4-hydrogen',
          'gemini-4-argon',
          'gemini-4-carbon',
          'gemini-3.1-pro-preview',
          'gemini-flash-latest',
          'gemini-3.8-flash',
          'gemini-3.6-flash',
          'gemini-flash-lite-latest',
          'gemini-3.5-flash-lite',
        ],
      },
      {
        id: 'openrouter',
        models: [
          'openrouter/auto',
          '~openai/gpt-sol-latest',
          '~anthropic/claude-sonnet-latest',
          'openai/gpt-6-astra',
          'openai/gpt-6.1-sol',
          'openai/gpt-6-luna',
          'openai/gpt-5.6-sol',
        ],
      },
      {
        id: 'openai-compatible',
        models: ['local-model'],
      },
      {
        id: 'claude-code',
        models: ['default', 'sonnet', 'opus', 'haiku'],
      },
      {
        id: 'codex',
        models: ['default'],
      },
      {
        id: 'gemini-cli',
        models: ['default', 'pro', 'flash'],
      },
    ])
  })

  it('keeps MANUAL_AI_PROVIDERS restricted to the 5 manually added BYOK providers', () => {
    expect(MANUAL_AI_PROVIDERS.map((provider) => provider.id)).toEqual([
      'openai',
      'anthropic',
      'google',
      'openrouter',
      'openai-compatible',
    ])
  })
})

describe('local CLI catalog helpers', () => {
  it('maps synthetic config ids and narrows local CLI types', () => {
    expect(LOCAL_CLI_DEFAULT_MODEL).toBe('default')
    for (const providerId of LOCAL_CLI_PROVIDER_IDS) {
      const configId = localCliConfigId(providerId)
      expect(configId).toBe(`local-cli:${providerId}`)
      expect(localCliProviderFromConfigId(configId)).toBe(providerId)
      expect(isLocalCliProvider(providerId)).toBe(true)
      expect(
        isLocalCliProviderConfig({
          id: configId,
          provider: providerId,
          model: 'default',
          keyHint: '',
        }),
      ).toBe(true)
    }
    expect(localCliProviderFromConfigId('local-cli:unknown')).toBeNull()
    expect(localCliProviderFromConfigId('manual-uuid')).toBeNull()
    expect(isLocalCliProvider('openai')).toBe(false)
    expect(
      isLocalCliProviderConfig({
        id: 'manual',
        provider: 'anthropic',
        model: 'claude-opus-5',
        keyHint: '12345',
      }),
    ).toBe(false)
  })
})

describe('modelContextWindow', () => {
  it('resolves catalog ids and falls back for unknown ones', () => {
    for (const provider of AI_PROVIDERS) {
      for (const model of provider.models) {
        expect(model.contextWindow).toBeGreaterThanOrEqual(100_000)
        expect(modelContextWindow(provider.id, model.id)).toBe(model.contextWindow)
      }
    }
    expect(modelContextWindow('openai', 'not-in-catalog')).toBe(DEFAULT_CONTEXT_WINDOW)
  })
})

describe('aiProviderSupportsAttachments', () => {
  it('accounts for image vs pdf support across local CLIs and manual providers', () => {
    expect(aiProviderSupportsAttachments('gemini-cli')).toBe(false)
    expect(aiProviderSupportsAttachments('gemini-cli', 'image')).toBe(false)
    expect(aiProviderSupportsAttachments('gemini-cli', 'pdf')).toBe(false)

    expect(aiProviderSupportsAttachments('codex')).toBe(true)
    expect(aiProviderSupportsAttachments('codex', 'image')).toBe(true)
    expect(aiProviderSupportsAttachments('codex', 'pdf')).toBe(false)

    expect(aiProviderSupportsAttachments('claude-code')).toBe(true)
    expect(aiProviderSupportsAttachments('claude-code', 'image')).toBe(true)
    expect(aiProviderSupportsAttachments('claude-code', 'pdf')).toBe(true)

    for (const provider of MANUAL_AI_PROVIDERS) {
      expect(aiProviderSupportsAttachments(provider.id)).toBe(true)
      expect(aiProviderSupportsAttachments(provider.id, 'image')).toBe(true)
      expect(aiProviderSupportsAttachments(provider.id, 'pdf')).toBe(true)
    }
  })
})
