import { beforeEach, describe, expect, it } from 'vitest'
import {
  createTestLanguageModelService,
  createTestLoggerService,
  createTestModelTextStream,
  type TestLanguageModelService,
  type TestLoggerService,
} from '../testing/index.ts'
import { MockLanguageModelV3 } from '@reflect/modules/ai/test'
import type { LanguageModelV3CallOptions } from '@ai-sdk/provider'
import type { AiProviderConfig } from '../settings/schema.ts'
import {
  audioMemoEnrichmentConfig,
  createTranscriptEnrichmentService,
  FORMAT_MAX_CHARS,
  pickAudioMemoEnrichmentConfig,
  TITLE_INPUT_MAX_CHARS,
  type TranscriptEnrichmentService,
} from './transcript-enrichment-service.ts'

const CONFIG: AiProviderConfig = {
  id: 'cfg-openai',
  provider: 'openai',
  model: 'gpt-5.5',
  keyHint: 'wxyz1',
}

const ANTHROPIC_CONFIG: AiProviderConfig = {
  id: 'cfg-anthropic',
  provider: 'anthropic',
  model: 'claude-sonnet-4-6',
  keyHint: 'wxyz1',
}

const GOOGLE_CONFIG: AiProviderConfig = {
  id: 'cfg-google',
  provider: 'google',
  model: 'gemini-3.1-pro-preview',
  keyHint: 'wxyz1',
}

const OPENROUTER_CONFIG: AiProviderConfig = {
  id: 'cfg-openrouter',
  provider: 'openrouter',
  model: 'openrouter/auto',
  keyHint: 'wxyz1',
}

let languageModelService: TestLanguageModelService
let logger: TestLoggerService
let enrichment: TranscriptEnrichmentService

beforeEach(() => {
  languageModelService = createTestLanguageModelService()
  logger = createTestLoggerService()
  enrichment = createTranscriptEnrichmentService({ languageModel: languageModelService, logger })
})

function modelAnswering(text: string): void {
  languageModelService.setModel(
    new MockLanguageModelV3({
      doStream: () => {
        return Promise.resolve(createTestModelTextStream(JSON.stringify({ title: text })))
      },
    }),
  )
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

async function request(transcript = 'talked about planning the Rome trip'): Promise<string> {
  const enriched = await enrichment.enrich({
    transcript,
    enrichmentCredentials: { config: CONFIG, apiKey: 'sk-live-key' },
    formatTranscript: false,
    fallbackTitle: 'Audio memo 2026-06-11 15:30:22',
  })
  return enriched.title
}

describe('audio memo enrichment config', () => {
  it.each([
    [CONFIG, 'gpt-5.5', 'gpt-6-luna'],
    [ANTHROPIC_CONFIG, 'claude-sonnet-4-6', 'claude-haiku-5-5'],
    [GOOGLE_CONFIG, 'gemini-3.1-pro-preview', 'gemini-3.5-flash-lite'],
  ])('maps %s to its fixed small model', (config, originalModel, titleModel) => {
    expect(audioMemoEnrichmentConfig(config)).toEqual({ ...config, model: titleModel })
    expect(config.model).toBe(originalModel)
  })

  it('prefers the default supported provider for title generation', () => {
    expect(
      pickAudioMemoEnrichmentConfig({
        providers: [CONFIG, ANTHROPIC_CONFIG],
        defaultProviderId: ANTHROPIC_CONFIG.id,
      }),
    ).toMatchObject({
      id: ANTHROPIC_CONFIG.id,
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
    })
  })

  it('skips OpenRouter because it does not guarantee a small model', () => {
    expect(
      pickAudioMemoEnrichmentConfig({
        providers: [OPENROUTER_CONFIG, GOOGLE_CONFIG],
        defaultProviderId: OPENROUTER_CONFIG.id,
      }),
    ).toMatchObject({
      id: GOOGLE_CONFIG.id,
      provider: 'google',
      model: 'gemini-3.5-flash-lite',
    })
  })
})

describe('TranscriptEnrichmentService.enrich naming', () => {
  it('returns a sanitized generated title', async () => {
    modelAnswering('  Rome itinerary!  ')

    await expect(request()).resolves.toBe('Rome itinerary')
  })

  it('passes the given credentials through unchanged', async () => {
    modelAnswering('Planning notes')

    await request('planning notes')

    expect(
      languageModelService.calls().map(({ config, apiKey }) => ({ model: config.model, apiKey })),
    ).toEqual([{ model: 'gpt-5.5', apiKey: 'sk-live-key' }])
  })

  it('falls back to the timestamp when the provider returns nothing useful', async () => {
    modelAnswering('[]')

    await expect(request('first idea. second idea')).resolves.toBe('Audio memo 2026-06-11 15:30:22')
  })

  it('falls back to the timestamp when the answer is not JSON, and logs why', async () => {
    languageModelService.setModel(
      new MockLanguageModelV3({
        doStream: () => Promise.resolve(createTestModelTextStream('not json')),
      }),
    )

    await expect(request('first idea. second idea')).resolves.toBe('Audio memo 2026-06-11 15:30:22')
    expect(logger.getWarnings().map((entry) => entry.cause)).toContainEqual(
      expect.objectContaining({ name: 'AI_NoObjectGeneratedError' }),
    )
  })

  it('falls back to the timestamp when the provider call fails, and logs the failure', async () => {
    const error = new Error('model unavailable')
    modelThrowing(error)

    await expect(request('review launch checklist and beta feedback')).resolves.toBe(
      'Audio memo 2026-06-11 15:30:22',
    )
    expect(logger.getWarnings().map((entry) => entry.cause)).toContain(error)
  })

  it('uses the timestamp fallback for empty transcripts', async () => {
    modelAnswering('Ignored')

    await expect(request('')).resolves.toBe('Audio memo 2026-06-11 15:30:22')
    expect(languageModelService.calls()).toEqual([])
  })
})

describe('TranscriptEnrichmentService.enrich', () => {
  const FALLBACK_TITLE = 'Audio memo 2026-06-11 15:30:22'
  const CREDENTIALS = { config: CONFIG, apiKey: 'sk-live-key' }

  /**
   * Install a model answering `output` as JSON; returns the captured call options.
   */
  function modelAnsweringObject(output: Record<string, string>): LanguageModelV3CallOptions[] {
    const calls: LanguageModelV3CallOptions[] = []
    languageModelService.setModel(
      new MockLanguageModelV3({
        doStream: (options) => {
          calls.push(options)
          return Promise.resolve(createTestModelTextStream(JSON.stringify(output)))
        },
      }),
    )
    return calls
  }

  function promptText(call: LanguageModelV3CallOptions): string {
    const message = call.prompt.find((candidate) => candidate.role === 'user')
    const parts = message?.content as Array<{ type: string; text?: string }>
    return parts.find((part) => part.type === 'text')?.text ?? ''
  }

  it('formats and names the transcript in one call when formatting is on', async () => {
    const calls = modelAnsweringObject({ title: 'Rome trip', body: 'Talked about Rome.' })

    await expect(
      enrichment.enrich({
        transcript: 'talked about rome',
        enrichmentCredentials: CREDENTIALS,
        formatTranscript: true,
        fallbackTitle: FALLBACK_TITLE,
      }),
    ).resolves.toEqual({ title: 'Rome trip', body: 'Talked about Rome.' })
    expect(calls).toHaveLength(1)
    expect(promptText(calls[0]!)).toContain('Transcript JSON string:')
  })

  it('only names the transcript when formatting is off', async () => {
    const calls = modelAnsweringObject({ title: 'Rome trip' })

    await expect(
      enrichment.enrich({
        transcript: 'talked about rome',
        enrichmentCredentials: CREDENTIALS,
        formatTranscript: false,
        fallbackTitle: FALLBACK_TITLE,
      }),
    ).resolves.toEqual({ title: 'Rome trip', body: 'talked about rome' })
    expect(calls).toHaveLength(1)
    expect(promptText(calls[0]!)).toContain('Name this audio memo')
  })

  it('only names a transcript that is too long to format, from its opening', async () => {
    const calls = modelAnsweringObject({ title: 'Long meeting' })
    const transcript = `${'a'.repeat(TITLE_INPUT_MAX_CHARS)}${'b'.repeat(FORMAT_MAX_CHARS)}`

    await expect(
      enrichment.enrich({
        transcript,
        enrichmentCredentials: CREDENTIALS,
        formatTranscript: true,
        fallbackTitle: FALLBACK_TITLE,
      }),
    ).resolves.toEqual({ title: 'Long meeting', body: transcript })
    expect(calls).toHaveLength(1)
    expect(promptText(calls[0]!)).toContain('Name this audio memo')
    expect(promptText(calls[0]!)).not.toContain('b')
  })

  it('uses the timestamp title when there are no credentials', async () => {
    modelAnsweringObject({ title: 'Ignored' })

    await expect(
      enrichment.enrich({
        transcript: 'review launch checklist',
        enrichmentCredentials: null,
        formatTranscript: true,
        fallbackTitle: FALLBACK_TITLE,
      }),
    ).resolves.toEqual({ title: FALLBACK_TITLE, body: 'review launch checklist' })
    expect(languageModelService.calls()).toEqual([])
  })
})
