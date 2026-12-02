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
import { createTestIdService, createTestLocalCliService } from '../../testing/index.ts'
import { createLocalCliLanguageModel } from './language-model.ts'
import { TOOL_CALL_CLOSE_TAG, TOOL_CALL_OPEN_TAG } from './tool-parser.ts'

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

  it('strips markdown code fences in doGenerate JSON mode even when optional tools are provided, while preserving actual tool calls', async () => {
    const optionalTools: LanguageModelV3FunctionTool[] = [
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
    ]

    const fencedJsonCli = createTestLocalCliService({
      async *runStream() {
        await Promise.resolve()
        yield {
          type: 'textDelta',
          requestId: 'r1',
          delta: '```json\n{"title":"Evening Tea","score":4}\n```',
        }
        yield { type: 'done', requestId: 'r1', text: '', inputTokens: 12, outputTokens: 9 }
      },
    })
    const fencedJsonModel = createLocalCliLanguageModel({
      localCli: fencedJsonCli,
      provider: 'claude-code',
      model: 'default',
      id: createTestIdService(),
    })

    const jsonResult = await fencedJsonModel.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Rate this note' }] }],
      tools: optionalTools,
      responseFormat: { type: 'json' },
    })

    expect(jsonResult.finishReason.unified).toBe('stop')
    expect(jsonResult.content).toEqual([
      { type: 'text', text: '{"title":"Evening Tea","score":4}' },
    ])

    const toolCallResponse =
      'Let me check first.\n' +
      `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"tea"}}${TOOL_CALL_CLOSE_TAG}`
    const toolCallCli = createTestLocalCliService({
      async *runStream() {
        await Promise.resolve()
        yield { type: 'textDelta', requestId: 'r2', delta: toolCallResponse }
        yield {
          type: 'done',
          requestId: 'r2',
          text: toolCallResponse,
          inputTokens: 12,
          outputTokens: 14,
        }
      },
    })
    const toolCallId = createTestIdService()
    const toolCallModel = createLocalCliLanguageModel({
      localCli: toolCallCli,
      provider: 'claude-code',
      model: 'default',
      id: toolCallId,
    })

    const toolCallResult = await toolCallModel.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Rate my tea note' }] }],
      tools: optionalTools,
      responseFormat: { type: 'json' },
    })

    expect(toolCallResult.finishReason.unified).toBe('tool-calls')
    expect(toolCallResult.content).toEqual([
      { type: 'text', text: 'Let me check first.\n' },
      {
        type: 'tool-call',
        toolCallId: toolCallId.issued()[0]!,
        toolName: 'search_notes',
        input: '{"query":"tea"}',
      },
    ])
  })

  it('strips JSON code fences in doStream JSON mode while keeping plain-text streaming live', async () => {
    const fencedCli = createTestLocalCliService({
      async *runStream() {
        await Promise.resolve()
        yield { type: 'textDelta', requestId: 'r1', delta: '```json\n' }
        yield { type: 'textDelta', requestId: 'r1', delta: '{"title":"Walk","score":5}' }
        yield { type: 'textDelta', requestId: 'r1', delta: '\n```' }
        yield { type: 'done', requestId: 'r1', text: '', inputTokens: 14, outputTokens: 9 }
      },
    })
    const fencedModel = createLocalCliLanguageModel({
      localCli: fencedCli,
      provider: 'gemini-cli',
      model: 'flash',
      id: createTestIdService(),
    })

    const jsonStreamed = await fencedModel.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Return JSON' }] }],
      responseFormat: { type: 'json' },
    })
    const jsonParts = await collectStream(jsonStreamed.stream)
    const jsonText = jsonParts
      .filter((part) => part.type === 'text-delta')
      .map((part) => part.delta)
      .join('')
    expect(jsonText).toBe('{"title":"Walk","score":5}')
    expect(jsonParts.at(-1)).toMatchObject({
      type: 'finish',
      finishReason: { unified: 'stop' },
    })

    const optionalTools: LanguageModelV3FunctionTool[] = [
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
    ]
    const jsonWithToolsStreamed = await fencedModel.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Return JSON' }] }],
      tools: optionalTools,
      responseFormat: { type: 'json' },
    })
    const jsonWithToolsParts = await collectStream(jsonWithToolsStreamed.stream)
    const jsonWithToolsText = jsonWithToolsParts
      .filter((part) => part.type === 'text-delta')
      .map((part) => part.delta)
      .join('')
    expect(jsonWithToolsText).toBe('{"title":"Walk","score":5}')

    // Verify plain-text mode still emits deltas live before the stream completes.
    let releaseSecondDelta!: () => void
    const secondDeltaGate = new Promise<void>((resolve) => {
      releaseSecondDelta = resolve
    })
    const liveCli = createTestLocalCliService({
      async *runStream() {
        await Promise.resolve()
        yield { type: 'textDelta', requestId: 'r2', delta: 'First ' }
        await secondDeltaGate
        yield { type: 'textDelta', requestId: 'r2', delta: 'second' }
        yield {
          type: 'done',
          requestId: 'r2',
          text: 'First second',
          inputTokens: 8,
          outputTokens: 2,
        }
      },
    })
    const liveModel = createLocalCliLanguageModel({
      localCli: liveCli,
      provider: 'claude-code',
      model: 'default',
      id: createTestIdService(),
    })

    const liveResult = await liveModel.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Stream live' }] }],
    })
    const reader = liveResult.stream.getReader()
    expect((await reader.read()).value).toEqual({ type: 'stream-start', warnings: [] })
    expect((await reader.read()).value).toMatchObject({ type: 'text-start' })
    // Must arrive before releaseSecondDelta() is called.
    expect((await reader.read()).value).toMatchObject({ type: 'text-delta', delta: 'First ' })

    releaseSecondDelta()
    expect((await reader.read()).value).toMatchObject({ type: 'text-delta', delta: 'second' })
    expect((await reader.read()).value).toMatchObject({ type: 'text-end' })
    expect((await reader.read()).value).toMatchObject({ type: 'finish' })
    expect((await reader.read()).done).toBe(true)
  })

  it('does not emit an error part if aborted or cancelled while awaiting stream error mapping', async () => {
    // 1. Parent AbortSignal aborts while awaiting mapCliStreamError.
    let releaseErrorEvent!: () => void
    const errorEventGate = new Promise<void>((resolve) => {
      releaseErrorEvent = resolve
    })
    const errorCli = createTestLocalCliService({
      async *runStream() {
        await Promise.resolve()
        yield { type: 'textDelta', requestId: 'r1', delta: 'Partial ' }
        await errorEventGate
        yield { type: 'error', requestId: 'r1', kind: 'auth', message: 'token expired' }
      },
    })
    const errorModel = createLocalCliLanguageModel({
      localCli: errorCli,
      provider: 'claude-code',
      model: 'default',
      id: createTestIdService(),
    })

    const abortController = new AbortController()
    const streamResult = await errorModel.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      abortSignal: abortController.signal,
    })
    const reader = streamResult.stream.getReader()
    expect((await reader.read()).value).toEqual({ type: 'stream-start', warnings: [] })
    expect((await reader.read()).value).toMatchObject({ type: 'text-start' })
    expect((await reader.read()).value).toMatchObject({ type: 'text-delta', delta: 'Partial ' })

    // Queue reader.read() before yielding the CLI error so `text-end` (flushed right
    // before `await mapCliStreamError`) wakes the test while error mapping is pending.
    const textEndRead = reader.read()
    releaseErrorEvent()
    expect((await textEndRead).value).toMatchObject({ type: 'text-end' })
    abortController.abort()

    await expect(reader.read()).rejects.toSatisfy(
      (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
    )

    // 2. Consumer cancels the reader while awaiting mapCliStreamError.
    let releaseCancelError!: () => void
    const cancelErrorGate = new Promise<void>((resolve) => {
      releaseCancelError = resolve
    })
    const cancelCli = createTestLocalCliService({
      async *runStream() {
        await Promise.resolve()
        yield { type: 'textDelta', requestId: 'r2', delta: 'Partial ' }
        await cancelErrorGate
        yield { type: 'error', requestId: 'r2', kind: 'auth', message: 'token expired' }
      },
    })
    const cancelModel = createLocalCliLanguageModel({
      localCli: cancelCli,
      provider: 'claude-code',
      model: 'default',
      id: createTestIdService(),
    })
    const cancelStream = await cancelModel.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    })
    const cancelReader = cancelStream.stream.getReader()
    await cancelReader.read()
    await cancelReader.read()
    await cancelReader.read()
    const cancelTextEnd = cancelReader.read()
    releaseCancelError()
    expect((await cancelTextEnd).value).toMatchObject({ type: 'text-end' })
    await expect(cancelReader.cancel()).resolves.toBeUndefined()

    // 3. Parent AbortSignal aborts while awaiting missingRequiredToolCallError in finalizeStream.
    let releaseDoneEvent!: () => void
    const doneEventGate = new Promise<void>((resolve) => {
      releaseDoneEvent = resolve
    })
    const requiredToolCli = createTestLocalCliService({
      async *runStream() {
        await Promise.resolve()
        yield { type: 'textDelta', requestId: 'r3', delta: 'Plain prose only' }
        await doneEventGate
        yield {
          type: 'done',
          requestId: 'r3',
          text: 'Plain prose only',
          inputTokens: 5,
          outputTokens: 3,
        }
      },
    })
    const requiredToolModel = createLocalCliLanguageModel({
      localCli: requiredToolCli,
      provider: 'claude-code',
      model: 'default',
      id: createTestIdService(),
    })
    const requiredAbort = new AbortController()
    const requiredStream = await requiredToolModel.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Search' }] }],
      tools: [
        {
          type: 'function',
          name: 'search_notes',
          description: 'Search notes',
          inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
        },
      ],
      toolChoice: { type: 'required' },
      abortSignal: requiredAbort.signal,
    })
    const requiredReader = requiredStream.stream.getReader()
    await requiredReader.read()
    await requiredReader.read()
    await requiredReader.read()
    const requiredTextEnd = requiredReader.read()
    releaseDoneEvent()
    expect((await requiredTextEnd).value).toMatchObject({ type: 'text-end' })
    requiredAbort.abort()

    await expect(requiredReader.read()).rejects.toSatisfy(
      (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
    )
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
