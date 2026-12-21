import type { MaybePromise } from '@reflect/utils'
import type { LanguageModel } from '@reflect/modules/ai'
import { convertArrayToReadableStream, MockLanguageModelV3 } from '@reflect/modules/ai/test'
import type {
  LanguageModelV3FinishReason,
  LanguageModelV3StreamPart,
  LanguageModelV3StreamResult,
} from '@ai-sdk/provider'
import type {
  AiKeyValidationService,
  ApiKeyValidation,
  ApiKeyValidationInput,
} from '../ai/ai-key-validation-service.ts'
import type {
  LanguageModelService,
  LanguageModelServiceDeps,
} from '../ai/language-model-service.ts'
import type { ChatGptEntryStatus } from '../ai/chatgpt/chatgpt-auth-service.ts'
import type { AssetDescriberService, DescribeAssetRequest } from '../ai/asset-describer-service.ts'
import type {
  DescribePageRequest,
  PageDescriberService,
  PageEnrichment,
} from '../ai/page-describer-service.ts'
import {
  createTranscriptionService,
  type TranscriptionRequest,
  type TranscriptionService,
} from '../ai/transcription-service.ts'
import type { AiProviderConfig } from '../settings/schema.ts'

/**
 * The ChatGPT token source of a language model service: hands out
 * `accessToken` (a rejected token gets `refreshedToken`) and records
 * each reported status.
 */
export function createTestChatGptAuth(
  accessToken = 'chatgpt-token',
  refreshedToken = 'chatgpt-token-2',
): LanguageModelServiceDeps['chatGptAuth'] & {
  readonly reported: Array<[configId: string, status: ChatGptEntryStatus]>
} {
  const reported: Array<[string, ChatGptEntryStatus]> = []
  return {
    reported,
    accessToken: (_configId, options) => {
      return Promise.resolve(options?.rejected === undefined ? accessToken : refreshedToken)
    },
    reportStatus: (configId, status) => {
      reported.push([configId, status])
    },
  }
}

/**
 * A `doStream` result that emits `parts`, then finishes with `finishReason`.
 */
export function createTestModelStream(
  parts: LanguageModelV3StreamPart[],
  finishReason: LanguageModelV3FinishReason['unified'],
): LanguageModelV3StreamResult {
  return {
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: 'stream-start', warnings: [] },
      ...parts,
      {
        type: 'finish',
        finishReason: { unified: finishReason, raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 1, text: 1, reasoning: undefined },
        },
      },
    ]),
  }
}

export function createTestModelTextStream(text: string): LanguageModelV3StreamResult {
  return createTestModelStream(
    [
      { type: 'text-start', id: 'text-1' },
      { type: 'text-delta', id: 'text-1', delta: text },
      { type: 'text-end', id: 'text-1' },
    ],
    'stop',
  )
}

export type TestLanguageModelSource =
  | LanguageModel
  | ((config: AiProviderConfig, apiKey: string) => MaybePromise<LanguageModel>)

export interface TestLanguageModelCall {
  config: AiProviderConfig
  apiKey: string
}

export interface TestLanguageModelService extends LanguageModelService {
  calls(): readonly TestLanguageModelCall[]
  setModel(model: TestLanguageModelSource): void
}

class TestLanguageModelServiceImpl implements TestLanguageModelService {
  #source: TestLanguageModelSource
  readonly #log: TestLanguageModelCall[] = []

  constructor(source: TestLanguageModelSource) {
    this.#source = source
  }

  async create(config: AiProviderConfig, apiKey: string): Promise<LanguageModel> {
    this.#log.push({ config, apiKey })
    const source = this.#source
    return typeof source === 'function' ? await source(config, apiKey) : source
  }

  calls(): readonly TestLanguageModelCall[] {
    return [...this.#log]
  }

  setModel(model: TestLanguageModelSource): void {
    this.#source = model
  }
}

/**
 * A {@link LanguageModelService} that answers every `create` call with
 * `model`. No provider SDK loads and no request leaves the process.
 */
export function createTestLanguageModelService(
  model: TestLanguageModelSource = new MockLanguageModelV3(),
): TestLanguageModelService {
  return new TestLanguageModelServiceImpl(model)
}

export interface TestAiKeyValidationService extends AiKeyValidationService {
  calls(): readonly ApiKeyValidationInput[]
  setResult(result: ApiKeyValidation): void
}

class TestAiKeyValidationServiceImpl implements TestAiKeyValidationService {
  #current: ApiKeyValidation
  readonly #log: ApiKeyValidationInput[] = []

  constructor(result: ApiKeyValidation) {
    this.#current = result
  }

  validate(input: ApiKeyValidationInput): ApiKeyValidation {
    this.#log.push(input)
    return this.#current
  }

  calls(): readonly ApiKeyValidationInput[] {
    return [...this.#log]
  }

  setResult(result: ApiKeyValidation): void {
    this.#current = result
  }
}

/**
 * An {@link AiKeyValidationService} that answers `result` without any request.
 */
export function createTestAiKeyValidationService(
  result: ApiKeyValidation = 'valid',
): TestAiKeyValidationService {
  return new TestAiKeyValidationServiceImpl(result)
}

export type TestPageDescriberSource =
  | PageEnrichment
  | ((request: DescribePageRequest) => MaybePromise<PageEnrichment>)

export interface TestPageDescriberService extends PageDescriberService {
  calls(): readonly DescribePageRequest[]
  setResult(result: TestPageDescriberSource): void
}

class TestPageDescriberServiceImpl implements TestPageDescriberService {
  #source: TestPageDescriberSource
  readonly #log: DescribePageRequest[] = []

  constructor(result: TestPageDescriberSource) {
    this.#source = result
  }

  async describe(request: DescribePageRequest): Promise<PageEnrichment> {
    this.#log.push(request)
    const source = this.#source
    return typeof source === 'function' ? await source(request) : source
  }

  calls(): readonly DescribePageRequest[] {
    return [...this.#log]
  }

  setResult(result: TestPageDescriberSource): void {
    this.#source = result
  }
}

/**
 * A {@link PageDescriberService} that answers `result` without any provider
 * call.
 */
export function createTestPageDescriberService(
  result: TestPageDescriberSource = { title: null, description: '' },
): TestPageDescriberService {
  return new TestPageDescriberServiceImpl(result)
}

export type TestAssetDescriberSource =
  | string
  | ((request: DescribeAssetRequest) => MaybePromise<string>)

export interface TestAssetDescriberService extends AssetDescriberService {
  calls(): readonly DescribeAssetRequest[]
  setResult(result: TestAssetDescriberSource): void
}

class TestAssetDescriberServiceImpl implements TestAssetDescriberService {
  #source: TestAssetDescriberSource
  readonly #log: DescribeAssetRequest[] = []

  constructor(result: TestAssetDescriberSource) {
    this.#source = result
  }

  async describe(request: DescribeAssetRequest): Promise<string> {
    this.#log.push(request)
    const source = this.#source
    return typeof source === 'function' ? await source(request) : source
  }

  calls(): readonly DescribeAssetRequest[] {
    return [...this.#log]
  }

  setResult(result: TestAssetDescriberSource): void {
    this.#source = result
  }
}

/**
 * An {@link AssetDescriberService} that answers `result` without any provider
 * call.
 */
export function createTestAssetDescriberService(
  result: TestAssetDescriberSource = '',
): TestAssetDescriberService {
  return new TestAssetDescriberServiceImpl(result)
}

export type TestTranscriptionSource =
  | string
  | ((request: TranscriptionRequest) => MaybePromise<string>)

export interface TestTranscriptionService extends TranscriptionService {
  calls(): readonly TranscriptionRequest[]
  setResult(result: TestTranscriptionSource): void
}

class TestTranscriptionServiceImpl implements TestTranscriptionService {
  #source: TestTranscriptionSource
  readonly #log: TranscriptionRequest[] = []
  readonly #real: TranscriptionService

  constructor(result: TestTranscriptionSource) {
    this.#source = result
    this.#real = createTranscriptionService({
      http: {
        fetch: () => Promise.reject(new Error('The test transcription service has no network')),
      },
    })
  }

  async transcribe(request: TranscriptionRequest): Promise<string> {
    this.#log.push(request)
    const source = this.#source
    return typeof source === 'function' ? await source(request) : source
  }

  sessionTranscript(apiKey: string): string | null {
    return this.#real.sessionTranscript(apiKey)
  }

  calls(): readonly TranscriptionRequest[] {
    return [...this.#log]
  }

  setResult(result: TestTranscriptionSource): void {
    this.#source = result
  }
}

/**
 * A {@link TranscriptionService} that answers `result` without any request.
 * `sessionTranscript` is the real one, so the App Review demo key gets its
 * canned transcript.
 */
export function createTestTranscriptionService(
  result: TestTranscriptionSource = '',
): TestTranscriptionService {
  return new TestTranscriptionServiceImpl(result)
}
