import { APICallError } from '@reflect/modules/ai'
import { createTestLanguageModelService, type TestLanguageModelService } from '../testing/index.ts'
import { convertArrayToReadableStream, MockLanguageModelV3 } from '@reflect/modules/ai/test'
import type {
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
  LanguageModelV3StreamResult,
  LanguageModelV3Usage,
} from '@ai-sdk/provider'
import { beforeEach, describe, expect, it } from 'vitest'
import type { AiProviderConfig } from '../settings/schema.ts'
import {
  createAssetDescriberService,
  isAssetDescriptionRejected,
  type AssetDescriberService,
  type DescribeAssetRequest,
} from './asset-describer-service.ts'

let languageModelService: TestLanguageModelService
let assetDescriber: AssetDescriberService

beforeEach(() => {
  languageModelService = createTestLanguageModelService()
  assetDescriber = createAssetDescriberService({ languageModel: languageModelService })
})

const USAGE: LanguageModelV3Usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}

function stream(parts: LanguageModelV3StreamPart[]): LanguageModelV3StreamResult {
  return {
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: 'stream-start', warnings: [] },
      ...parts,
    ]),
  }
}

function textStream(text: string): LanguageModelV3StreamResult {
  return stream([
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: text },
    { type: 'text-end', id: 'text-1' },
    { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: USAGE },
  ])
}

const CONFIG: AiProviderConfig = {
  id: 'cfg-anthropic',
  provider: 'anthropic',
  model: 'claude-opus-4-8',
  keyHint: 'wxyz1',
}

function modelAnswering(text: string): LanguageModelV3CallOptions[] {
  const calls: LanguageModelV3CallOptions[] = []
  languageModelService.setModel(
    new MockLanguageModelV3({
      doStream: (options) => {
        calls.push(options)
        return Promise.resolve(textStream(text))
      },
    }),
  )
  return calls
}

function modelThrowing(error: unknown): void {
  languageModelService.setModel(
    new MockLanguageModelV3({
      doStream: () => {
        return Promise.try(() => {
          throw error
        })
      },
    }),
  )
}

function apiError(statusCode: number): APICallError {
  return new APICallError({
    message: `provider answered ${statusCode}`,
    url: 'https://api.anthropic.com/v1/messages',
    requestBodyValues: {},
    statusCode,
  })
}

function request(overrides: Partial<DescribeAssetRequest> = {}): Promise<string> {
  return assetDescriber.describe({
    config: CONFIG,
    apiKey: 'sk-live-key',
    kind: 'image',
    mediaType: 'image/png',
    data: 'aGVsbG8=',
    filename: 'diagram.png',
    ...overrides,
  })
}

type PromptPart = { type: string; mediaType?: string; text?: string }

function partsOf(calls: LanguageModelV3CallOptions[]): PromptPart[] {
  return calls[0]!.prompt[0]!.content as PromptPart[]
}

describe('AssetDescriberService', () => {
  it('returns the trimmed description and sends an image as a file part', async () => {
    const calls = modelAnswering('  A flow diagram.  ')

    const body = await request()

    expect(body).toBe('A flow diagram.')
    // AI SDK normalizes image parts to file parts at the call-options level.
    const image = partsOf(calls).find((part) => part.type === 'file')
    expect(image?.mediaType).toBe('image/png')
    const text = partsOf(calls).find((part) => part.type === 'text')?.text ?? ''
    expect(text).toContain('diagram.png')
    expect(text).toContain('image')
  })

  it('instructs OCR to preserve visible sensitive text without redaction', async () => {
    const calls = modelAnswering('A driving license.\n\n## Text\nDLN D1234567')

    await request({ filename: 'license.png' })

    const text = partsOf(calls).find((part) => part.type === 'text')?.text ?? ''
    expect(text).toContain('Transcribe visible text exactly as shown.')
    expect(text).toContain('Do not redact')
    expect(text).toContain('driving license')
    expect(text).toContain("driver's license numbers")
    expect(text).toContain('If a character is unreadable, use [?]')
  })

  it('sends a PDF as a file part with its media type', async () => {
    const calls = modelAnswering('A report.')

    await request({ kind: 'pdf', mediaType: 'application/pdf', filename: 'report.pdf' })

    const file = partsOf(calls).find((part) => part.type === 'file')
    expect(file?.mediaType).toBe('application/pdf')
    const text = partsOf(calls).find((part) => part.type === 'text')?.text ?? ''
    expect(text).toContain('PDF document')
  })

  it('sends an SVG as text, never as an image/file part', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title>Logo</title></svg>'
    const calls = modelAnswering('A logo.')

    await request({ kind: 'svg', mediaType: 'image/svg+xml', data: svg, filename: 'logo.svg' })

    const parts = partsOf(calls)
    expect(parts.every((part) => part.type === 'text')).toBe(true)
    expect(parts.map((part) => part.text).join('\n')).toContain('<title>Logo</title>')
  })

  it.each([
    [401, 'auth'],
    [403, 'auth'],
  ])('a %d from the provider throws an auth error (stop the pass)', async (status, kind) => {
    modelThrowing(apiError(status))
    await expect(request()).rejects.toMatchObject({ kind })
  })

  it.each([
    [429, 'network'],
    [500, 'network'],
    [503, 'network'],
  ])('a %d from the provider throws a network error (retry later)', async (status, kind) => {
    modelThrowing(apiError(status))
    await expect(request()).rejects.toMatchObject({ kind })
  })

  it('a 4xx refusal becomes AssetDescriptionRejectedError — log only, no description', async () => {
    modelThrowing(apiError(415))
    const failure = await request().catch((cause: unknown) => cause)
    expect(isAssetDescriptionRejected(failure)).toBe(true)
  })

  it('a timeout reads as a network error', async () => {
    modelThrowing(new DOMException('timed out', 'TimeoutError'))
    await expect(request()).rejects.toMatchObject({ kind: 'network' })
  })

  it('an unrecognized failure propagates unwrapped', async () => {
    const cause = new Error('something else entirely')
    modelThrowing(cause)
    await expect(request()).rejects.toBe(cause)
  })

  it('an error part in a finished stream reads as the provider error, not an empty description', async () => {
    languageModelService.setModel(
      new MockLanguageModelV3({
        doStream: () => {
          return Promise.resolve(
            stream([
              { type: 'error', error: apiError(429) },
              { type: 'finish', finishReason: { unified: 'error', raw: undefined }, usage: USAGE },
            ]),
          )
        },
      }),
    )
    await expect(request()).rejects.toMatchObject({ kind: 'network' })
  })
})
