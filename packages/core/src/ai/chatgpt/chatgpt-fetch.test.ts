import { streamText, type LanguageModel, type ModelMessage } from '@reflect/modules/ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { AiProviderConfig } from '../../settings/schema.ts'
import { createTestChatGptAuth } from '../../testing/index.ts'
import { createLanguageModelService, createLazyAiSdkLoader } from '../language-model-service.ts'
import { NOTE_TOOLS_NAMESPACE } from '../chat/note-tools-service.ts'
import { CHATGPT_COMPRESS_THRESHOLD_BYTES } from './chatgpt-fetch.ts'

const CONFIG: AiProviderConfig = {
  id: 'cfg-chatgpt',
  provider: 'chatgpt',
  model: 'gpt-6.1-sol',
  keyHint: '',
  accountLabel: 'alex@example.com',
  models: [],
}

interface RecordedCall {
  readonly headers: Headers
  readonly body: string | Uint8Array
}

const EVENTS = [
  { type: 'response.created', response: { id: 'resp_1', created_at: 0, model: CONFIG.model } },
  { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg_1' } },
  {
    type: 'response.output_text.delta',
    item_id: 'msg_1',
    output_index: 0,
    content_index: 0,
    delta: 'ok',
  },
  { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'msg_1' } },
  { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } },
]

function streamResponse(contentType: string | null): Response {
  const body = [...EVENTS.map((event) => JSON.stringify(event)), '[DONE]']
    .map((data) => `data: ${data}\n\n`)
    .join('')
  const response = new Response(body, { status: 200 })
  if (contentType === null) {
    response.headers.delete('Content-Type')
  } else {
    response.headers.set('Content-Type', contentType)
  }
  return response
}

/**
 * A fetch that records each request; `replies` answers them in order, then a stream.
 */
function recordingFetch(calls: RecordedCall[], replies: Response[] = []): typeof fetch {
  return (_input, init) => {
    calls.push({
      headers: new Headers(init?.headers),
      body: init?.body as string | Uint8Array,
    })
    return Promise.resolve(replies.shift() ?? streamResponse('text/event-stream'))
  }
}

async function chatGptModel(fetchFn: typeof fetch): Promise<LanguageModel> {
  return await createLanguageModelService({
    http: { fetch: fetchFn },
    sdk: createLazyAiSdkLoader(),
    chatGptAuth: createTestChatGptAuth(),
  }).create(CONFIG, '')
}

function bodyOf(call: RecordedCall): Record<string, unknown> {
  return JSON.parse(call.body as string) as Record<string, unknown>
}

describe('chatGptFetch', () => {
  it('sends a plan-shaped Responses request', async () => {
    const calls: RecordedCall[] = []
    const messages: ModelMessage[] = [
      { role: 'user', content: 'where is the plan?' },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'search_notes',
            input: { query: 'plan' },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call-1',
            toolName: 'search_notes',
            output: { type: 'json', value: { hits: [] } },
          },
        ],
      },
    ]

    const text = await streamText({
      model: await chatGptModel(recordingFetch(calls)),
      instructions: 'Be brief.',
      messages,
      tools: {
        search_notes: {
          inputSchema: z.object({ query: z.string() }),
          providerOptions: { openai: { namespace: NOTE_TOOLS_NAMESPACE } },
        },
      },
      maxRetries: 0,
    }).text

    expect(text).toBe('ok')
    expect(calls[0]!.headers.get('Authorization')).toBe('Bearer chatgpt-token')
    const body = bodyOf(calls[0]!)
    expect(body).toMatchObject({ store: false, stream: true, model: 'gpt-6.1-sol' })
    expect(body['input']).toEqual([
      { role: 'developer', content: 'Be brief.' },
      { role: 'user', content: [{ type: 'input_text', text: 'where is the plan?' }] },
      expect.objectContaining({
        type: 'function_call',
        name: 'search_notes',
        namespace: 'reflect',
      }),
      expect.objectContaining({ type: 'function_call_output', call_id: 'call-1' }),
    ])
    expect(body['tools']).toEqual([
      {
        type: 'namespace',
        name: 'reflect',
        description: 'Tools for reading the user’s Reflect notes.',
        tools: [expect.objectContaining({ type: 'function', name: 'search_notes' })],
      },
    ])
  })

  it('gzips a body above the threshold', async () => {
    const calls: RecordedCall[] = []

    await streamText({
      model: await chatGptModel(recordingFetch(calls)),
      prompt: 'x'.repeat(CHATGPT_COMPRESS_THRESHOLD_BYTES),
      maxRetries: 0,
    }).text

    expect(calls[0]!.headers.get('Content-Encoding')).toBe('gzip')
    const compressed = calls[0]!.body as Uint8Array<ArrayBuffer>
    expect(compressed.length).toBeLessThan(CHATGPT_COMPRESS_THRESHOLD_BYTES)
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
    expect(JSON.parse(await new Response(stream).text())).toMatchObject({ store: false })
  })

  it('retries a 401 once with a refreshed token', async () => {
    const calls: RecordedCall[] = []
    const unauthorized = Response.json({ detail: 'expired' }, { status: 401 })

    const text = await streamText({
      model: await chatGptModel(recordingFetch(calls, [unauthorized])),
      prompt: 'hello',
      maxRetries: 0,
    }).text

    expect(text).toBe('ok')
    expect(calls.map((call) => call.headers.get('Authorization'))).toEqual([
      'Bearer chatgpt-token',
      'Bearer chatgpt-token-2',
    ])
  })

  it('reads a stream that arrives without a content type', async () => {
    const calls: RecordedCall[] = []

    const text = await streamText({
      model: await chatGptModel(recordingFetch(calls, [streamResponse(null)])),
      prompt: 'hello',
      maxRetries: 0,
    }).text

    expect(text).toBe('ok')
  })
})
