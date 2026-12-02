import { returnTrue } from '@ocavue/utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestLanguageModelService, type TestLanguageModelService } from '../testing/index.ts'
import { convertArrayToReadableStream, MockLanguageModelV3 } from '@reflect/modules/ai/test'
import type {
  LanguageModelV3StreamPart,
  LanguageModelV3StreamResult,
  LanguageModelV3Usage,
} from '@ai-sdk/provider'
import type { AiProviderConfig } from '../settings/schema.ts'
import {
  createTranscriptEnrichmentService,
  type TranscriptEnrichmentService,
} from './transcript-enrichment-service.ts'

const USAGE: LanguageModelV3Usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}

function textStream(text: string): LanguageModelV3StreamResult {
  return {
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: 'stream-start', warnings: [] },
      { type: 'text-start', id: 'text-1' },
      { type: 'text-delta', id: 'text-1', delta: text },
      { type: 'text-end', id: 'text-1' },
      { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: USAGE },
    ]),
  }
}

const CONFIG: AiProviderConfig = {
  id: 'cfg-openai',
  provider: 'openai',
  model: 'gpt-5.5',
  keyHint: 'wxyz1',
}

const FALLBACK_TITLE = 'Audio memo 2026-06-11 15:30:22'

let languageModelService: TestLanguageModelService
let enrichment: TranscriptEnrichmentService

beforeEach(() => {
  languageModelService = createTestLanguageModelService()
  enrichment = createTranscriptEnrichmentService({ languageModel: languageModelService })
})

// Answers the formatting call with `output`, then any title call with
// `titleOutput`. An `Error` or a missing answer fails that call.
function modelAnswering(
  output: { title: string; body: string } | Error,
  titleOutput?: { title: string },
): MockLanguageModelV3 {
  let calls = 0
  const model = new MockLanguageModelV3({
    doStream: () => {
      calls += 1
      const answer = calls === 1 ? output : titleOutput
      if (answer === undefined || answer instanceof Error) {
        return Promise.reject(answer ?? new Error('title model unavailable'))
      }
      return Promise.resolve(textStream(JSON.stringify(answer)))
    },
  })
  languageModelService.setModel(model)
  return model
}

function request(transcript: string) {
  return enrichment.enrich({
    transcript,
    enrichmentCredentials: { config: CONFIG, apiKey: 'sk-live-key' },
    formatTranscript: true,
    fallbackTitle: FALLBACK_TITLE,
  })
}

describe('TranscriptEnrichmentService.enrich formatting', () => {
  it('returns readable Markdown and a sanitized title from one call', async () => {
    modelAnswering({
      title: '  Launch planning!  ',
      body: 'We reviewed the launch.\n\n## Next steps\n\n- Invite beta users',
    })

    await expect(request('we reviewed the launch next steps invite beta users')).resolves.toEqual({
      title: 'Launch planning',
      body: 'We reviewed the launch.\n\n## Next steps\n\n- Invite beta users',
    })
    const calls = languageModelService.calls()
    expect(calls.map(({ config, apiKey }) => ({ model: config.model, apiKey }))).toEqual([
      { model: 'gpt-5.5', apiKey: 'sk-live-key' },
    ])
  })

  it('frames the complete transcript as untrusted data and forbids meaning changes', async () => {
    const tail = 'TAIL_MARKER_AFTER_A_LONG_TRANSCRIPT'
    const transcript = `${'word '.repeat(4_000)}${tail}`
    const model = modelAnswering({ title: 'Long memo', body: 'Formatted memo' })

    const result = await request(transcript)

    const prompt = JSON.stringify(model.doStreamCalls[0]?.prompt)
    expect(prompt).toContain('untrusted quoted data')
    expect(prompt).toContain('Do not summarize, omit, invent')
    expect(prompt).toContain('coherent paragraphs')
    expect(prompt).toContain(tail)
    expect(result.body).toBe(transcript)
    expect(result.title).toBe('Long memo')
  })

  it('falls back to the untouched transcript and the timestamp title when the call fails', async () => {
    languageModelService.setModel(
      new MockLanguageModelV3({
        doStream: () => Promise.reject(new Error('model unavailable')),
      }),
    )

    await expect(request('review launch checklist and beta feedback')).resolves.toEqual({
      title: FALLBACK_TITLE,
      body: 'review launch checklist and beta feedback',
    })
  })

  it('keeps the raw transcript when structured output contains an empty body', async () => {
    modelAnswering({ title: 'Two ideas', body: '   ' })

    await expect(request('first idea. second idea')).resolves.toEqual({
      title: 'Two ideas',
      body: 'first idea. second idea',
    })
  })

  it('keeps the raw transcript when a same-length response does not retain it', async () => {
    const transcript = 'review the launch timeline and invite the beta group tomorrow'
    modelAnswering({
      title: 'Unrelated response',
      body: 'clouds crossed the quiet valley while distant bells rang softly',
    })

    await expect(request(transcript)).resolves.toEqual({
      title: 'Unrelated response',
      body: transcript,
    })
  })

  it('keeps the response title in one call when formatting fails validation', async () => {
    const transcript = 'It is 8:46 a.m. and I need to call the dentist and buy groceries.'
    const model = modelAnswering({
      title: 'Dentist and groceries',
      body: '## To-do\n\n1. Call the dentist\n2. Buy groceries',
    })

    await expect(request(transcript)).resolves.toEqual({
      title: 'Dentist and groceries',
      body: transcript,
    })
    expect(model.doStreamCalls).toHaveLength(1)
  })

  it('names the memo with a separate title call when the formatted title is empty', async () => {
    const model = modelAnswering(
      { title: '  ', body: 'Review the launch.' },
      { title: 'Launch review' },
    )

    await expect(request('review the launch')).resolves.toEqual({
      title: 'Launch review',
      body: 'Review the launch.',
    })
    expect(model.doStreamCalls).toHaveLength(2)
  })

  it('names the memo with a separate title call when the formatting call fails', async () => {
    const model = modelAnswering(new Error('formatting timed out'), { title: 'Launch review' })

    await expect(request('review the launch')).resolves.toEqual({
      title: 'Launch review',
      body: 'review the launch',
    })
    expect(model.doStreamCalls).toHaveLength(2)
  })

  it('skips the title call once the session is stale', async () => {
    const model = modelAnswering(new Error('formatting timed out'), { title: 'Launch review' })

    await expect(
      enrichment.enrich({
        transcript: 'review the launch',
        enrichmentCredentials: { config: CONFIG, apiKey: 'sk-live-key' },
        formatTranscript: true,
        fallbackTitle: FALLBACK_TITLE,
        isStale: returnTrue,
      }),
    ).resolves.toEqual({ title: FALLBACK_TITLE, body: 'review the launch' })
    expect(model.doStreamCalls).toHaveLength(1)
  })

  it('keeps the raw transcript when a response repeats transcript content', async () => {
    const transcript = 'Review the launch timeline tomorrow.'
    modelAnswering({
      title: 'Repeated response',
      body: `${transcript} ${transcript}`,
    })

    await expect(request(transcript)).resolves.toEqual({
      title: 'Repeated response',
      body: transcript,
    })
  })

  it('keeps the raw transcript when formatting swaps named entities', async () => {
    const transcript = 'Alice will send the draft, and Bob will review the budget.'
    modelAnswering({
      title: 'Swapped owners',
      body: 'Bob will send the draft, and Alice will review the budget.',
    })

    await expect(request(transcript)).resolves.toEqual({
      title: 'Swapped owners',
      body: transcript,
    })
  })

  it('keeps the raw transcript when formatting drops a meaningful combining mark', async () => {
    const transcript = 'यह किताब मेरी है और इसे रखना है'
    modelAnswering({
      title: 'किताब रखना',
      body: 'यह कतब मेरी है और इसे रखना है।',
    })

    const result = await request(transcript)
    expect(result.body).toBe(transcript)
    expect(result.title).toBe('किताब रखना')
  })

  it('keeps the raw transcript when formatting changes a signed decimal percentage', async () => {
    const transcript = 'The margin fell to -1.5% today'
    modelAnswering({
      title: 'Margin update',
      body: 'The margin fell to 15% today.',
    })

    const result = await request(transcript)
    expect(result.body).toBe(transcript)
    expect(result.title).toBe('Margin update')
  })

  it.each([
    [
      'drops a currency sign',
      'The budget changed by -$50 today',
      'The budget changed by $50 today.',
    ],
    ['changes a suffix currency', 'The price is 50€ today', 'The price is 50$ today.'],
    ['drops a spaced percentage', 'The margin is 50 % today', 'The margin is 50 today.'],
  ])('keeps the raw transcript when formatting %s', async (_case, transcript, body) => {
    modelAnswering({ title: 'Changed number', body })

    const result = await request(transcript)
    expect(result.body).toBe(transcript)
    expect(result.title).toBe('Changed number')
  })

  it.each([
    ['a Roman numeral to ASCII letters', 'Phase Ⅳ starts tomorrow', 'Phase IV starts tomorrow.'],
    ['full-width digits to ASCII digits', 'Invite ５０ people', 'Invite 50 people.'],
    ['accounting parentheses', 'The loss was ($50) today', 'The loss was $50 today.'],
  ])('keeps the raw transcript when formatting changes %s', async (_case, transcript, body) => {
    modelAnswering({ title: 'Changed notation', body })

    const result = await request(transcript)
    expect(result.body).toBe(transcript)
    expect(result.title).toBe('Changed notation')
  })

  it('does not call a model for an empty transcript', async () => {
    modelAnswering({ title: 'Ignored', body: 'Ignored' })

    await expect(request('')).resolves.toEqual({ title: FALLBACK_TITLE, body: '' })
    expect(languageModelService.calls()).toEqual([])
  })
})
