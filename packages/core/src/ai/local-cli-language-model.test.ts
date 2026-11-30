import type { LanguageModelV3FunctionTool, LanguageModelV3StreamPart } from '@ai-sdk/provider'
import {
  APICallError,
  generateText,
  isStepCount,
  NoOutputGeneratedError,
  Output,
  streamText,
} from '@reflect/modules/ai'
import type { LocalCliStreamEvent } from '@reflect/types'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createTestIdService, createTestLocalCliService } from '../testing/index.ts'
import {
  bytesToBase64,
  createLocalCliLanguageModel,
  createToolCallStreamParser,
  serializeCliPrompt,
  stripJsonCodeFence,
  TOOL_CALL_CLOSE_TAG,
  TOOL_CALL_OPEN_TAG,
} from './local-cli-language-model.ts'

async function collectStream(
  stream: ReadableStream<LanguageModelV3StreamPart>,
): Promise<LanguageModelV3StreamPart[]> {
  const parts: LanguageModelV3StreamPart[] = []
  const reader = stream.getReader()
  while (true) {
    const next = await reader.read()
    if (next.done) {
      break
    }
    parts.push(next.value)
  }
  return parts
}

describe('serializeCliPrompt', () => {
  it('passes a single simple user turn verbatim without a User: wrapper', () => {
    const serialized = serializeCliPrompt([
      { role: 'system', content: 'Be concise.' },
      { role: 'user', content: [{ type: 'text', text: 'Summarize this paragraph.' }] },
    ])

    expect(serialized).toEqual({
      systemPrompt: 'Be concise.',
      prompt: 'Summarize this paragraph.',
      attachments: [],
    })
  })

  it('extracts Uint8Array and base64 file parts into LocalCliAttachment entries', () => {
    const bytes = new Uint8Array([72, 101, 108, 108, 111]) // "Hello"
    const serialized = serializeCliPrompt([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe these files.' },
          { type: 'file', data: bytes, mediaType: 'image/png', filename: 'shot.png' },
          {
            type: 'file',
            data: 'data:application/pdf;base64,JVBERi0x',
            mediaType: 'application/pdf',
            filename: 'doc.pdf',
          },
        ],
      },
    ])

    expect(serialized.prompt).toBe('Describe these files.')
    expect(serialized.attachments).toEqual([
      { mediaType: 'image/png', dataBase64: bytesToBase64(bytes), filename: 'shot.png' },
      { mediaType: 'application/pdf', dataBase64: 'JVBERi0x', filename: 'doc.pdf' },
    ])
    expect(serialized.attachments[0]!.dataBase64).toBe('SGVsbG8=')
  })

  it('emits a non-empty attachment placeholder for single-turn photo-only messages', () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const noText = serializeCliPrompt([
      {
        role: 'user',
        content: [{ type: 'file', data: bytes, mediaType: 'image/png', filename: 'photo.png' }],
      },
    ])
    expect(noText.prompt).toBe('[Attached 1 file(s)]')
    expect(noText.attachments).toHaveLength(1)

    const blankText = serializeCliPrompt([
      {
        role: 'user',
        content: [
          { type: 'text', text: '   ' },
          { type: 'file', data: bytes, mediaType: 'image/png', filename: 'photo.png' },
        ],
      },
    ])
    expect(blankText.prompt).toBe('[Attached 1 file(s)]')
    expect(blankText.attachments).toHaveLength(1)
  })

  it('formats multi-turn conversation and tool-call / tool-result history cleanly', () => {
    const serialized = serializeCliPrompt([
      { role: 'system', content: 'You are a note assistant.' },
      { role: 'user', content: [{ type: 'text', text: 'Find my note about tea.' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Searching your notes.' },
          {
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'search_notes',
            input: { query: 'tea' },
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
            output: { type: 'json', value: { hits: ['notes/tea.md'] } },
          },
        ],
      },
    ])

    expect(serialized.systemPrompt).toBe('You are a note assistant.')
    expect(serialized.prompt).toContain('User:\nFind my note about tea.')
    expect(serialized.prompt).toContain(
      `Assistant:\nSearching your notes.\n${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"tea"}}${TOOL_CALL_CLOSE_TAG}`,
    )
    expect(serialized.prompt).toContain(
      'Tool result (search_notes, call call-1):\n{"hits":["notes/tea.md"]}',
    )
  })
})

describe('stripJsonCodeFence', () => {
  it('strips ```json and bare ``` fences while leaving raw JSON intact', () => {
    expect(stripJsonCodeFence('{"title":"Hello"}')).toBe('{"title":"Hello"}')
    expect(stripJsonCodeFence('```json\n{"title":"Hello"}\n```')).toBe('{"title":"Hello"}')
    expect(stripJsonCodeFence('  ```\n[1, 2, 3]\n```  ')).toBe('[1, 2, 3]')
    expect(stripJsonCodeFence('Here is the JSON:\n```json\n{"ok":true}\n```')).toBe('{"ok":true}')
  })

  it('preserves triple backticks inside JSON string fields and handles CRLF fences', () => {
    const fencedWithBackticks = '```json\n{"code":"```ts\\nconst count = 1\\n```","ok":true}\n```'
    expect(stripJsonCodeFence(fencedWithBackticks)).toBe(
      '{"code":"```ts\\nconst count = 1\\n```","ok":true}',
    )

    const crlfFenced = '```json\r\n{"code":"```md\\nhello\\n```"}\r\n```  '
    expect(stripJsonCodeFence(crlfFenced)).toBe('{"code":"```md\\nhello\\n```"}')

    const rawUnfenced = '{"code":"```ts\\nconst count = 1\\n```"}'
    expect(stripJsonCodeFence(rawUnfenced)).toBe(rawUnfenced)
  })

  it('ends the JSON body at its own closing fence when followed by another code block', () => {
    const withTrailingBlock = [
      '```json',
      '{"title":"Hello","ok":true}',
      '```',
      '',
      '```text',
      'Trailing commentary block',
      '```',
    ].join('\n')
    expect(stripJsonCodeFence(withTrailingBlock)).toBe('{"title":"Hello","ok":true}')

    const crlfWithTrailingBlock = [
      'Here is the output:',
      '```json',
      '{"code":"```ts\\nconst count = 1\\n```","ok":true}',
      '```',
      '',
      '```text',
      'Extra notes',
      '```',
    ].join('\r\n')
    expect(stripJsonCodeFence(crlfWithTrailingBlock)).toBe(
      '{"code":"```ts\\nconst count = 1\\n```","ok":true}',
    )
  })
})

describe('createToolCallStreamParser', () => {
  const allowed = new Set(['search_notes', 'read_note'])

  it('streams prose immediately and parses tool calls split across arbitrary chunk boundaries', () => {
    const parser = createToolCallStreamParser(allowed)
    const full =
      'Let me check. ' +
      `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"coffee"}}${TOOL_CALL_CLOSE_TAG}` +
      `${TOOL_CALL_OPEN_TAG}{"name":"read_note","arguments":{"path":"notes/coffee.md"}}${TOOL_CALL_CLOSE_TAG}` +
      ' Done.'

    const items = []
    // Feed 1 character at a time to stress-test every possible boundary split.
    for (let index = 0; index < full.length; index += 1) {
      items.push(...parser.push(full.slice(index, index + 1)))
    }
    items.push(...parser.flush())

    const coalesced = items.reduce<typeof items>((accumulator, item) => {
      const previous = accumulator.at(-1)
      if (item.type === 'text' && previous?.type === 'text') {
        accumulator[accumulator.length - 1] = { type: 'text', text: previous.text + item.text }
      } else {
        accumulator.push(item)
      }
      return accumulator
    }, [])

    expect(coalesced).toEqual([
      { type: 'text', text: 'Let me check. ' },
      { type: 'tool-call', toolName: 'search_notes', input: '{"query":"coffee"}' },
      { type: 'tool-call', toolName: 'read_note', input: '{"path":"notes/coffee.md"}' },
      { type: 'text', text: ' Done.' },
    ])
  })

  it('does not swallow false tag prefixes, invalid JSON, unknown tools, or unclosed tags', () => {
    const parser = createToolCallStreamParser(allowed)
    const input = [
      '2 < 3 and <reflect_other>ok</reflect_other> ',
      `${TOOL_CALL_OPEN_TAG}{not json}${TOOL_CALL_CLOSE_TAG} `,
      `${TOOL_CALL_OPEN_TAG}{"name":"unknown_tool","arguments":{}}${TOOL_CALL_CLOSE_TAG} `,
      `${TOOL_CALL_OPEN_TAG}{"name":"search_notes"`,
    ].join('')

    const items = [...parser.push(input), ...parser.flush()]
    expect(items.every((item) => item.type === 'text')).toBe(true)
    const combined = items.map((item) => (item.type === 'text' ? item.text : '')).join('')
    expect(combined).toBe(input)
  })

  it('ignores </reflect_tool_call> inside JSON string literals across chunk boundaries', () => {
    const parser = createToolCallStreamParser(new Set(['write_note']))
    const payload = {
      name: 'write_note',
      arguments: {
        body: `Literal closing tag: ${TOOL_CALL_CLOSE_TAG}, quote: "${TOOL_CALL_CLOSE_TAG}", slash: \\`,
      },
    }
    const full = `Before ${TOOL_CALL_OPEN_TAG}${JSON.stringify(payload)}${TOOL_CALL_CLOSE_TAG} After`

    const items = []
    for (let index = 0; index < full.length; index += 1) {
      items.push(...parser.push(full.slice(index, index + 1)))
    }
    items.push(...parser.flush())

    const coalesced = items.reduce<typeof items>((accumulator, item) => {
      const previous = accumulator.at(-1)
      if (item.type === 'text' && previous?.type === 'text') {
        accumulator[accumulator.length - 1] = { type: 'text', text: previous.text + item.text }
      } else {
        accumulator.push(item)
      }
      return accumulator
    }, [])

    expect(coalesced).toEqual([
      { type: 'text', text: 'Before ' },
      {
        type: 'tool-call',
        toolName: 'write_note',
        input: JSON.stringify(payload.arguments),
      },
      { type: 'text', text: ' After' },
    ])
  })

  it('recovers a later valid tool call after a malformed envelope with an unterminated quote', () => {
    const malformed = `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"unterminated}${TOOL_CALL_CLOSE_TAG}`
    const valid = `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"tea"}}${TOOL_CALL_CLOSE_TAG}`

    // Case 1: unclosed quote carries through to flush(), then recovers the valid call.
    const full = `${malformed}\n${valid} Done.`
    for (const chunkSize of [full.length, 1]) {
      const parser = createToolCallStreamParser(allowed)
      const items = []
      for (let index = 0; index < full.length; index += chunkSize) {
        items.push(...parser.push(full.slice(index, index + chunkSize)))
      }
      items.push(...parser.flush())

      const coalesced = items.reduce<typeof items>((accumulator, item) => {
        const previous = accumulator.at(-1)
        if (item.type === 'text' && previous?.type === 'text') {
          accumulator[accumulator.length - 1] = { type: 'text', text: previous.text + item.text }
        } else {
          accumulator.push(item)
        }
        return accumulator
      }, [])

      expect(coalesced).toEqual([
        { type: 'text', text: `${malformed}\n` },
        { type: 'tool-call', toolName: 'search_notes', input: '{"query":"tea"}' },
        { type: 'text', text: ' Done.' },
      ])
    }

    // Case 2: an odd quote in intervening prose flips string parity before the valid call's closing tag.
    const oddParity = `${malformed} note: "oops ${valid}`
    const oddParser = createToolCallStreamParser(allowed)
    const oddItems = [...oddParser.push(oddParity), ...oddParser.flush()]
    const oddCoalesced = oddItems.reduce<typeof oddItems>((accumulator, item) => {
      const previous = accumulator.at(-1)
      if (item.type === 'text' && previous?.type === 'text') {
        accumulator[accumulator.length - 1] = { type: 'text', text: previous.text + item.text }
      } else {
        accumulator.push(item)
      }
      return accumulator
    }, [])

    expect(oddCoalesced).toEqual([
      { type: 'text', text: `${malformed} note: "oops ` },
      { type: 'tool-call', toolName: 'search_notes', input: '{"query":"tea"}' },
    ])
  })
})

describe('createLocalCliLanguageModel', () => {
  it('streams text deltas and omits model when set to default', async () => {
    const localCli = createTestLocalCliService({
      async *runStream() {
        await Promise.resolve()
        yield { type: 'textDelta', requestId: 'r1', delta: 'Hello ' }
        yield { type: 'textDelta', requestId: 'r1', delta: 'world' }
        yield {
          type: 'done',
          requestId: 'r1',
          text: 'Hello world',
          inputTokens: 10,
          outputTokens: 2,
        }
      },
    })
    const id = createTestIdService()
    const model = createLocalCliLanguageModel({
      localCli,
      provider: 'claude-code',
      model: 'default',
      id,
    })

    const result = await model.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Say hi' }] }],
    })
    const parts = await collectStream(result.stream)
    const textPartId = id.issued()[0]!

    expect(localCli.runCalls()[0]).toEqual({
      provider: 'claude-code',
      model: null,
      systemPrompt: null,
      prompt: 'Say hi',
    })
    expect(parts).toEqual([
      { type: 'stream-start', warnings: [] },
      { type: 'text-start', id: textPartId },
      { type: 'text-delta', id: textPartId, delta: 'Hello ' },
      { type: 'text-delta', id: textPartId, delta: 'world' },
      { type: 'text-end', id: textPartId },
      {
        type: 'finish',
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 2, text: 2, reasoning: undefined },
        },
      },
    ])
  })

  it('supports multi-step tool calling end-to-end through AI SDK streamText', async () => {
    let step = 0
    const localCli = createTestLocalCliService({
      async *runStream(request): AsyncGenerator<LocalCliStreamEvent> {
        await Promise.resolve()
        step += 1
        if (step === 1) {
          expect(request.systemPrompt).toContain('Available tools:')
          expect(request.systemPrompt).toContain('lookup_note')
          yield {
            type: 'textDelta',
            requestId: 'r1',
            delta: `${TOOL_CALL_OPEN_TAG}{"name":"lookup_note","arguments":{"slug":"tea"}}${TOOL_CALL_CLOSE_TAG}`,
          }
          yield { type: 'done', requestId: 'r1', text: '', inputTokens: 20, outputTokens: 10 }
          return
        }
        expect(request.prompt).toContain('Oolong notes')
        yield { type: 'textDelta', requestId: 'r2', delta: 'Your note mentions Oolong.' }
        yield {
          type: 'done',
          requestId: 'r2',
          text: 'Your note mentions Oolong.',
          inputTokens: 30,
          outputTokens: 6,
        }
      },
    })
    const model = createLocalCliLanguageModel({
      localCli,
      provider: 'codex',
      model: 'gpt-5.4',
      id: createTestIdService(),
    })

    const result = streamText({
      model,
      prompt: 'What is in my tea note?',
      stopWhen: isStepCount(3),
      tools: {
        lookup_note: {
          description: 'Read a note by slug',
          inputSchema: z.object({ slug: z.string() }),
          execute: (input: { slug: string }) => {
            return Promise.resolve({ slug: input.slug, body: 'Oolong notes' })
          },
        },
      },
    })

    let output = ''
    for await (const delta of result.textStream) {
      output += delta
    }
    expect(output).toBe('Your note mentions Oolong.')
    expect(step).toBe(2)
  })

  it('strips markdown code fences in JSON mode for structured Output.object generation', async () => {
    const localCli = createTestLocalCliService({
      async *runStream(request) {
        await Promise.resolve()
        expect(request.systemPrompt).toContain('Respond ONLY with raw valid JSON')
        yield {
          type: 'textDelta',
          requestId: 'r1',
          delta: '```json\n{"title":"Morning Walk","score":5}\n```',
        }
        yield { type: 'done', requestId: 'r1', text: '', inputTokens: 15, outputTokens: 8 }
      },
    })
    const model = createLocalCliLanguageModel({
      localCli,
      provider: 'gemini-cli',
      model: 'flash',
      id: createTestIdService(),
    })

    const result = await generateText({
      model,
      output: Output.object({
        schema: z.object({ title: z.string(), score: z.number() }),
      }),
      prompt: 'Rate this memo',
      maxRetries: 0,
    })

    expect(result.output).toEqual({ title: 'Morning Walk', score: 5 })
  })

  it('maps auth, unsupported, and timeout CLI errors to SDK/DOM error types', async () => {
    const makeModel = (kind: string, message: string) => {
      const localCli = createTestLocalCliService({
        async *runStream() {
          await Promise.resolve()
          yield { type: 'error', requestId: 'r1', kind, message }
        },
      })
      return createLocalCliLanguageModel({
        localCli,
        provider: 'claude-code',
        model: 'default',
        id: createTestIdService(),
      })
    }

    await expect(
      makeModel('auth', 'token expired').doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        APICallError.isInstance(error) &&
        error.statusCode === 401 &&
        error.message.includes('Claude Code is not signed in')
      )
    })

    await expect(
      makeModel('unsupported', 'PDF attachments not supported').doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return APICallError.isInstance(error) && error.statusCode === 400
    })

    await expect(
      makeModel('timeout', 'timed out').doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return error instanceof DOMException && error.name === 'TimeoutError'
    })
  })

  it('propagates abort cleanly before and during generation', async () => {
    const localCli = createTestLocalCliService()
    const model = createLocalCliLanguageModel({
      localCli,
      provider: 'claude-code',
      model: 'default',
      id: createTestIdService(),
    })

    const controller = new AbortController()
    controller.abort()

    await expect(
      model.doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        abortSignal: controller.signal,
      }),
    ).rejects.toThrow()
    expect(localCli.runCalls()).toEqual([])
  })

  it('reconciles missing text suffix from done.text in both doGenerate and doStream', async () => {
    const localCli = createTestLocalCliService({
      async *runStream() {
        await Promise.resolve()
        yield { type: 'textDelta', requestId: 'r1', delta: 'Hel' }
        yield {
          type: 'done',
          requestId: 'r1',
          text: 'Hello',
          inputTokens: 10,
          outputTokens: 2,
        }
      },
    })
    const model = createLocalCliLanguageModel({
      localCli,
      provider: 'claude-code',
      model: 'default',
      id: createTestIdService(),
    })

    const generated = await model.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Say hello' }] }],
    })
    expect(generated.content).toEqual([{ type: 'text', text: 'Hello' }])
    expect(generated.finishReason.unified).toBe('stop')

    const streamed = await model.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Say hello' }] }],
    })
    const parts = await collectStream(streamed.stream)
    const deltas = parts.filter((part) => part.type === 'text-delta').map((part) => part.delta)
    expect(deltas).toEqual(['Hel', 'lo'])
  })

  it('enforces forced toolChoice ({ type: "tool" } and { type: "required" }) in doGenerate and doStream', async () => {
    const sampleTools: LanguageModelV3FunctionTool[] = [
      {
        type: 'function',
        name: 'search_notes',
        description: 'Search notes',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' } },
          required: ['query'],
        },
      },
      {
        type: 'function',
        name: 'read_note',
        description: 'Read a note',
        inputSchema: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
        },
      },
    ]

    const makeModel = (responseText: string) => {
      const localCli = createTestLocalCliService({
        async *runStream() {
          await Promise.resolve()
          yield { type: 'textDelta', requestId: 'r1', delta: responseText }
          yield {
            type: 'done',
            requestId: 'r1',
            text: responseText,
            inputTokens: 10,
            outputTokens: 5,
          }
        },
      })
      const id = createTestIdService()
      return {
        localCli,
        id,
        model: createLocalCliLanguageModel({
          localCli,
          provider: 'claude-code',
          model: 'default',
          id,
        }),
      }
    }

    // 1. toolChoice: { type: 'tool', toolName: 'search_notes' } rejects a call to a different tool.
    const wrongToolResponse = `${TOOL_CALL_OPEN_TAG}{"name":"read_note","arguments":{"path":"notes/a.md"}}${TOOL_CALL_CLOSE_TAG}`
    const wrongToolHarness = makeModel(wrongToolResponse)
    await expect(
      wrongToolHarness.model.doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Find notes' }] }],
        tools: sampleTools,
        toolChoice: { type: 'tool', toolName: 'search_notes' },
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        NoOutputGeneratedError.isInstance(error) &&
        error.message.includes('required tool "search_notes"')
      )
    })
    expect(wrongToolHarness.localCli.runCalls()[0]!.systemPrompt).toContain(
      'You MUST call the tool "search_notes"',
    )
    expect(wrongToolHarness.localCli.runCalls()[0]!.systemPrompt).not.toContain('- read_note')

    const wrongToolStreamResult = await wrongToolHarness.model.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Find notes' }] }],
      tools: sampleTools,
      toolChoice: { type: 'tool', toolName: 'search_notes' },
    })
    const wrongToolParts = await collectStream(wrongToolStreamResult.stream)
    expect(wrongToolParts.some((part) => part.type === 'tool-call')).toBe(false)
    expect(wrongToolParts.some((part) => part.type === 'finish')).toBe(false)
    const wrongToolErrorPart = wrongToolParts.find((part) => part.type === 'error')
    expect(wrongToolErrorPart).toBeDefined()
    expect(NoOutputGeneratedError.isInstance(wrongToolErrorPart?.error)).toBe(true)

    // 2. toolChoice: { type: 'tool', toolName: 'search_notes' } succeeds when the named tool is called.
    const rightToolResponse = `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"tea"}}${TOOL_CALL_CLOSE_TAG}`
    const rightToolHarness = makeModel(rightToolResponse)
    const rightGenerated = await rightToolHarness.model.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Find tea' }] }],
      tools: sampleTools,
      toolChoice: { type: 'tool', toolName: 'search_notes' },
    })
    expect(rightGenerated.finishReason.unified).toBe('tool-calls')
    expect(rightGenerated.content).toEqual([
      {
        type: 'tool-call',
        toolCallId: rightToolHarness.id.issued()[0]!,
        toolName: 'search_notes',
        input: '{"query":"tea"}',
      },
    ])

    const rightStreamed = await rightToolHarness.model.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Find tea' }] }],
      tools: sampleTools,
      toolChoice: { type: 'tool', toolName: 'search_notes' },
    })
    const rightStreamParts = await collectStream(rightStreamed.stream)
    expect(rightStreamParts).toContainEqual({
      type: 'tool-call',
      toolCallId: rightToolHarness.id.issued()[2]!,
      toolName: 'search_notes',
      input: '{"query":"tea"}',
    })
    expect(rightStreamParts.at(-1)).toMatchObject({
      type: 'finish',
      finishReason: { unified: 'tool-calls' },
    })

    // 3. toolChoice: { type: 'required' } fails on prose-only responses in both doGenerate and doStream.
    const proseHarness = makeModel('Here is plain prose without calling a tool.')
    await expect(
      proseHarness.model.doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Search' }] }],
        tools: sampleTools,
        toolChoice: { type: 'required' },
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        NoOutputGeneratedError.isInstance(error) &&
        error.message.includes('did not invoke any required tool')
      )
    })

    const proseStreamResult = await proseHarness.model.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Search' }] }],
      tools: sampleTools,
      toolChoice: { type: 'required' },
    })
    const proseStreamParts = await collectStream(proseStreamResult.stream)
    expect(proseStreamParts.some((part) => part.type === 'finish')).toBe(false)
    const proseErrorPart = proseStreamParts.find((part) => part.type === 'error')
    expect(proseErrorPart).toBeDefined()
    expect(NoOutputGeneratedError.isInstance(proseErrorPart?.error)).toBe(true)

    // 4. toolChoice: { type: 'auto' } still accepts prose, and { type: 'none' } disables tool parsing.
    const autoGenerated = await proseHarness.model.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Chat' }] }],
      tools: sampleTools,
      toolChoice: { type: 'auto' },
    })
    expect(autoGenerated.finishReason.unified).toBe('stop')

    const noneHarness = makeModel(rightToolResponse)
    const noneGenerated = await noneHarness.model.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Echo tag' }] }],
      tools: sampleTools,
      toolChoice: { type: 'none' },
    })
    expect(noneGenerated.finishReason.unified).toBe('stop')
    expect(noneGenerated.content).toEqual([{ type: 'text', text: rightToolResponse }])

    // 5. toolChoice: { type: 'required' } still recovers a valid tool call after a malformed unterminated-quote envelope.
    const malformedPrefix = `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"unterminated}${TOOL_CALL_CLOSE_TAG}\n`
    const recoveredHarness = makeModel(`${malformedPrefix}${rightToolResponse}`)
    const recoveredGenerated = await recoveredHarness.model.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Find tea' }] }],
      tools: sampleTools,
      toolChoice: { type: 'required' },
    })
    expect(recoveredGenerated.finishReason.unified).toBe('tool-calls')
    expect(recoveredGenerated.content).toEqual([
      { type: 'text', text: malformedPrefix },
      {
        type: 'tool-call',
        toolCallId: recoveredHarness.id.issued()[0]!,
        toolName: 'search_notes',
        input: '{"query":"tea"}',
      },
    ])

    const recoveredStreamed = await recoveredHarness.model.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Find tea' }] }],
      tools: sampleTools,
      toolChoice: { type: 'required' },
    })
    const recoveredStreamParts = await collectStream(recoveredStreamed.stream)
    expect(recoveredStreamParts).toContainEqual({
      type: 'tool-call',
      toolCallId: recoveredHarness.id.issued().at(-1)!,
      toolName: 'search_notes',
      input: '{"query":"tea"}',
    })
    expect(recoveredStreamParts.at(-1)).toMatchObject({
      type: 'finish',
      finishReason: { unified: 'tool-calls' },
    })
  })
})
