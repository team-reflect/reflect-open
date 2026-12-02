import { APICallError, streamText } from '@reflect/modules/ai'
import { describe, expect, it } from 'vitest'
import type { AiProviderConfig } from '../../settings/schema.ts'
import { createTestChatGptAuth } from '../../testing/index.ts'
import { createLanguageModelService, createLazyAiSdkLoader } from '../language-model-service.ts'
import { ChatGptPlanError, chatGptPlanErrorKind, toChatGptPlanError } from './chatgpt-middleware.ts'

const CONFIG: AiProviderConfig = {
  id: 'cfg-chatgpt',
  provider: 'chatgpt',
  model: 'gpt-6.1-sol',
  keyHint: '',
  accountLabel: '',
  models: [],
}

describe('chatGptMiddleware', () => {
  it('does not retry a usage limit and reports it', async () => {
    let requests = 0
    const chatGptAuth = createTestChatGptAuth()
    const model = await createLanguageModelService({
      http: {
        fetch: () => {
          requests++
          return Promise.resolve(
            Response.json(
              {
                error: {
                  code: 'subscription_sharing_usage_limit_exceeded',
                  message: 'Usage limit reached.',
                },
              },
              { status: 429 },
            ),
          )
        },
      },
      sdk: createLazyAiSdkLoader(),
      chatGptAuth,
    }).create(CONFIG, '')
    let error: unknown

    await streamText({
      model,
      prompt: 'hello',
      onError: (event) => {
        error = event.error
      },
    }).consumeStream()

    expect(requests).toBe(1)
    expect(error).toBeInstanceOf(ChatGptPlanError)
    expect((error as ChatGptPlanError).kind).toBe('usage-limit')
    expect(chatGptAuth.reported).toEqual([['cfg-chatgpt', 'usage-limit']])
  })
})

describe('chatGptPlanErrorKind', () => {
  it('maps ChatGPT error codes', () => {
    expect(chatGptPlanErrorKind('subscription_sharing_usage_limit_exceeded')).toBe('usage-limit')
    expect(chatGptPlanErrorKind('subscription_sharing_v2_user_not_eligible')).toBe('not-eligible')
    expect(chatGptPlanErrorKind('subscription_sharing_invalid_user')).toBe('reauth')
    expect(chatGptPlanErrorKind('subscription_sharing_usage_unavailable')).toBe('unavailable')
    expect(chatGptPlanErrorKind('chatpass_v2_scope_not_authorized')).toBe('unsupported')
    expect(chatGptPlanErrorKind('rate_limit_exceeded')).toBeNull()
  })

  it('reads the code from a stream error part', () => {
    expect(
      toChatGptPlanError({
        type: 'response.failed',
        response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } },
      })?.kind,
    ).toBe('usage-limit')
    expect(
      toChatGptPlanError(
        new APICallError({
          message: 'failed',
          url: 'https://api.openai.com/v1/responses',
          requestBodyValues: {},
          statusCode: 403,
          responseBody: '{"error":{"code":"subscription_sharing_user_not_eligible"}}',
        }),
      )?.kind,
    ).toBe('not-eligible')
  })
})
