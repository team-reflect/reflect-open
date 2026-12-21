import { describe, expect, it } from 'vitest'
import {
  AI_PROVIDERS,
  API_KEY_AI_PROVIDERS,
  DEFAULT_CONTEXT_WINDOW,
  modelContextWindow,
} from './provider-catalog.ts'

describe('AI_PROVIDERS', () => {
  it('orders each provider’s models from most to least capable', () => {
    expect(
      API_KEY_AI_PROVIDERS.map((provider) => ({
        id: provider.id,
        models: provider.models.map((model) => model.id),
      })),
    ).toEqual([
      {
        id: 'openai',
        models: [
          'gpt-6.3-astra',
          'gpt-6.2-astra',
          'gpt-6-astra',
          'gpt-6.2-sol',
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
          'claude-opus-5-6',
          'claude-opus-5-5',
          'claude-fable-5',
          'claude-opus-5',
          'claude-opus-4-8',
          'claude-sonnet-5-6',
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
          'gemini-4-neon',
          'gemini-helium',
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
          'openai/gpt-6.3-astra',
          'openai/gpt-6.2-astra',
          'openai/gpt-6-astra',
          'openai/gpt-6.2-sol',
          'openai/gpt-6.1-sol',
          'openai/gpt-6-luna',
          'openai/gpt-5.6-sol',
          'anthropic/claude-opus-5.6',
          'anthropic/claude-sonnet-5.6',
          'google/gemini-4-neon',
          'google/gemini-helium',
        ],
      },
      {
        id: 'openai-compatible',
        models: ['local-model'],
      },
    ])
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
