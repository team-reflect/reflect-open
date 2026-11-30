import { generateText } from '@reflect/modules/ai'
import { describe, expect, it } from 'vitest'
import type { AiProviderConfig } from '../settings/schema.ts'
import {
  ANTHROPIC_DIRECT_BROWSER_ACCESS_HEADER,
  ANTHROPIC_DIRECT_BROWSER_ACCESS_VALUE,
} from './anthropic-headers.ts'
import { APP_REVIEW_STUB_KEY, DEMO_REPLY_TEXT } from './app-review-demo.ts'
import { createTestIdService, createTestLocalCliService } from '../testing/index.ts'
import { createLanguageModelService, createLazyAiSdkLoader } from './language-model-service.ts'

/**
 * The model of the real service over `fetchFn`.
 */
async function languageModel(config: AiProviderConfig, apiKey: string, fetchFn: typeof fetch) {
  const service = createLanguageModelService({
    http: { fetch: fetchFn },
    sdk: createLazyAiSdkLoader(),
    localCli: createTestLocalCliService(),
    id: createTestIdService(),
  })
  return await service.create(config, apiKey)
}

interface RecordedCall {
  readonly url: string
  readonly headers: Headers
  readonly body: string | null
}

const ANTHROPIC_CONFIG: AiProviderConfig = {
  id: 'cfg-anthropic',
  provider: 'anthropic',
  model: 'claude-sonnet-5',
  keyHint: 'wxyz1',
}

const OPENAI_CONFIG: AiProviderConfig = {
  id: 'cfg-openai',
  provider: 'openai',
  model: 'gpt-5.6-terra',
  keyHint: 'wxyz1',
}

const GOOGLE_CONFIG: AiProviderConfig = {
  id: 'cfg-google',
  provider: 'google',
  model: 'gemini-3.5-flash',
  keyHint: 'wxyz1',
}

const OPENROUTER_CONFIG: AiProviderConfig = {
  id: 'cfg-openrouter',
  provider: 'openrouter',
  model: 'openrouter/auto',
  keyHint: 'wxyz1',
}

const OPENAI_COMPATIBLE_CONFIG: AiProviderConfig = {
  id: 'cfg-local',
  provider: 'openai-compatible',
  model: 'llama-local',
  baseUrl: 'http://localhost:1234/v1',
  keyHint: '',
}

function recordingAnthropicFetch(calls: RecordedCall[]): typeof fetch {
  return (input, init) => {
    calls.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
    })
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id: 'msg_123',
          type: 'message',
          role: 'assistant',
          model: ANTHROPIC_CONFIG.model,
          content: [{ type: 'text', text: 'ok' }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
  }
}

function recordingOpenAiFetch(calls: RecordedCall[]): typeof fetch {
  return (input, init) => {
    calls.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
    })
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id: 'resp_123',
          created_at: 0,
          model: OPENAI_CONFIG.model,
          output: [
            {
              type: 'message',
              role: 'assistant',
              id: 'msg_123',
              content: [{ type: 'output_text', text: 'ok', annotations: [] }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
  }
}

function recordingOpenRouterFetch(calls: RecordedCall[]): typeof fetch {
  return (input, init) => {
    calls.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
    })
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id: 'chatcmpl_123',
          object: 'chat.completion',
          created: 0,
          model: OPENROUTER_CONFIG.model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'ok' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
  }
}

function recordingOpenAICompatibleFetch(calls: RecordedCall[]): typeof fetch {
  return (input, init) => {
    calls.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
    })
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id: 'chatcmpl_local',
          object: 'chat.completion',
          created: 0,
          model: OPENAI_COMPATIBLE_CONFIG.model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'ok' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
  }
}

describe('LanguageModelService', () => {
  it('routes a GPT-5.6 model through OpenAI Responses', async () => {
    const calls: RecordedCall[] = []

    await generateText({
      model: await languageModel(OPENAI_CONFIG, 'sk-test', recordingOpenAiFetch(calls)),
      prompt: 'hello',
      maxRetries: 0,
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/responses')
    expect(calls[0]!.headers.get('Authorization')).toBe('Bearer sk-test')
    expect(calls[0]!.body).toContain('"model":"gpt-5.6-terra"')
  })

  it('routes Claude Sonnet 5 through Anthropic Messages with direct-browser access', async () => {
    const calls: RecordedCall[] = []

    await generateText({
      model: await languageModel(ANTHROPIC_CONFIG, 'sk-ant-test', recordingAnthropicFetch(calls)),
      prompt: 'hello',
      maxRetries: 0,
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages')
    expect(calls[0]!.body).toContain('"model":"claude-sonnet-5"')
    expect(calls[0]!.body).toContain('"max_tokens":128000')
    expect(calls[0]!.headers.get(ANTHROPIC_DIRECT_BROWSER_ACCESS_HEADER)).toBe(
      ANTHROPIC_DIRECT_BROWSER_ACCESS_VALUE,
    )
  })

  it('routes OpenRouter through its OpenAI-compatible chat endpoint', async () => {
    const calls: RecordedCall[] = []

    await generateText({
      model: await languageModel(
        OPENROUTER_CONFIG,
        'sk-or-v1-test',
        recordingOpenRouterFetch(calls),
      ),
      prompt: 'hello',
      maxRetries: 0,
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(calls[0]!.headers.get('Authorization')).toBe('Bearer sk-or-v1-test')
    expect(calls[0]!.headers.get('HTTP-Referer')).toBe('https://reflect.app')
    expect(calls[0]!.headers.get('X-OpenRouter-Title')).toBe('Reflect')
  })

  it('routes custom OpenAI-compatible providers through their configured endpoint', async () => {
    const calls: RecordedCall[] = []

    await generateText({
      model: await languageModel(
        OPENAI_COMPATIBLE_CONFIG,
        '',
        recordingOpenAICompatibleFetch(calls),
      ),
      prompt: 'hello',
      maxRetries: 0,
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('http://localhost:1234/v1/chat/completions')
    expect(calls[0]!.headers.get('Authorization')).toBeNull()
  })

  it('returns the local demo model for the App Review demo key', async () => {
    const throwingFetch = (() => {
      throw new Error('demo mode must not fetch')
    }) as unknown as typeof fetch

    for (const config of [
      OPENAI_CONFIG,
      ANTHROPIC_CONFIG,
      GOOGLE_CONFIG,
      OPENROUTER_CONFIG,
      OPENAI_COMPATIBLE_CONFIG,
    ]) {
      expect(await languageModel(config, APP_REVIEW_STUB_KEY, throwingFetch)).toMatchObject({
        specificationVersion: 'v3',
        provider: 'reflect-demo',
      })
    }

    const result = await generateText({
      model: await languageModel(OPENAI_CONFIG, APP_REVIEW_STUB_KEY, throwingFetch),
      prompt: 'hello',
      maxRetries: 0,
    })
    expect(result.text).toBe(DEMO_REPLY_TEXT)
  })
})

describe('create with the App Review demo key', () => {
  it('answers the demo key with the demo model and never loads a provider SDK', async () => {
    const unexpected = () => Promise.reject(new Error('unexpected SDK load'))
    const service = createLanguageModelService({
      http: { fetch: () => Promise.reject(new Error('unexpected fetch')) },
      sdk: {
        openai: unexpected,
        anthropic: unexpected,
        google: unexpected,
        openaiCompatible: unexpected,
      },
      localCli: createTestLocalCliService(),
      id: createTestIdService(),
    })

    const model = await service.create(ANTHROPIC_CONFIG, APP_REVIEW_STUB_KEY)

    expect(model).toMatchObject({ specificationVersion: 'v3', provider: 'reflect-demo' })
  })

  it('creates a local CLI LanguageModelV3 without loading any provider SDK', async () => {
    const unexpected = () => Promise.reject(new Error('unexpected SDK load'))
    const localCli = createTestLocalCliService({
      async *runStream(request) {
        await Promise.resolve()
        yield { type: 'textDelta', requestId: 'req-1', delta: `echo:${request.prompt}` }
        yield {
          type: 'done',
          requestId: 'req-1',
          text: `echo:${request.prompt}`,
          inputTokens: 4,
          outputTokens: 2,
        }
      },
    })
    const service = createLanguageModelService({
      http: { fetch: () => Promise.reject(new Error('unexpected fetch')) },
      sdk: {
        openai: unexpected,
        anthropic: unexpected,
        google: unexpected,
        openaiCompatible: unexpected,
      },
      localCli,
      id: createTestIdService(),
    })

    const model = await service.create(
      { id: 'local-cli:claude-code', provider: 'claude-code', model: 'sonnet', keyHint: '' },
      '',
    )
    expect(model).toMatchObject({
      specificationVersion: 'v3',
      provider: 'claude-code',
      modelId: 'sonnet',
    })

    const result = await generateText({ model, prompt: 'hello cli', maxRetries: 0 })
    expect(result.text).toBe('echo:hello cli')
    expect(localCli.runCalls()).toHaveLength(1)
  })
})
