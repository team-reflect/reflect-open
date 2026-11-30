import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3GenerateResult,
  LanguageModelV3StreamPart,
  LanguageModelV3StreamResult,
  LanguageModelV3Usage,
} from '@ai-sdk/provider'
import { AppError } from '../../errors.ts'
import type { IdService } from '../../ports/id-service.ts'
import type { LocalCliProviderId } from '../../settings/schema.ts'
import { aiProvider, LOCAL_CLI_DEFAULT_MODEL } from '../provider-catalog.ts'
import {
  appendSystemSection,
  buildJsonResponseSystemPrompt,
  serializeCliPrompt,
  stripJsonCodeFence,
} from './prompt.ts'
import { reconcileTrailingText, type LocalCliRunInput, type LocalCliService } from './service.ts'
import {
  createToolCallStreamParser,
  resolveToolPlan,
  type RequiredToolChoice,
  type ToolCallStreamItem,
  type ToolPlan,
} from './tool-parser.ts'

/**
 * Options for {@link createLocalCliLanguageModel}.
 */
export interface LocalCliLanguageModelOptions {
  readonly localCli: LocalCliService
  readonly provider: LocalCliProviderId
  readonly model: string
  readonly id: IdService
}

interface PreparedCliCall {
  readonly runInput: LocalCliRunInput
  readonly toolPlan: ToolPlan
  readonly jsonMode: boolean
}

function prepareCliCall(
  provider: LocalCliProviderId,
  model: string,
  options: LanguageModelV3CallOptions,
): PreparedCliCall {
  const serialized = serializeCliPrompt(options.prompt)
  const toolPlan = resolveToolPlan(options.tools, options.toolChoice)
  const jsonMode = options.responseFormat?.type === 'json'

  let systemPrompt = serialized.systemPrompt
  if (options.responseFormat?.type === 'json') {
    systemPrompt = appendSystemSection(
      systemPrompt,
      buildJsonResponseSystemPrompt(options.responseFormat),
    )
  }
  systemPrompt = appendSystemSection(systemPrompt, toolPlan.systemPromptSection)

  const runInput: LocalCliRunInput = {
    provider,
    model: model === LOCAL_CLI_DEFAULT_MODEL ? null : model,
    systemPrompt,
    prompt: serialized.prompt,
    ...(serialized.attachments.length > 0 ? { attachments: serialized.attachments } : {}),
  }

  return { runInput, toolPlan, jsonMode }
}

function buildUsage(inputTokens: number | null, outputTokens: number | null): LanguageModelV3Usage {
  const inputTotal = inputTokens ?? undefined
  const outputTotal = outputTokens ?? undefined
  return {
    inputTokens: {
      total: inputTotal,
      noCache: inputTotal,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: {
      total: outputTotal,
      text: outputTotal,
      reasoning: undefined,
    },
  }
}

function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason
  }
  return new DOMException('The operation was aborted.', 'AbortError')
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw abortError(signal)
  }
}

async function mapCliStreamError(
  provider: LocalCliProviderId,
  kind: string,
  message: string,
): Promise<Error> {
  const label = aiProvider(provider).label
  const detail = message.trim()
  if (kind === 'auth') {
    const { APICallError } = await import('@reflect/modules/ai')
    return new APICallError({
      message:
        `${label} is not signed in. Sign in from Terminal or configure an API key in Settings.` +
        (detail === '' ? '' : ` (${detail})`),
      url: `local-cli://${provider}`,
      requestBodyValues: undefined,
      statusCode: 401,
      isRetryable: false,
    })
  }
  if (kind === 'unsupported') {
    const { APICallError } = await import('@reflect/modules/ai')
    return new APICallError({
      message: detail || `${label} does not support this request.`,
      url: `local-cli://${provider}`,
      requestBodyValues: undefined,
      statusCode: 400,
      isRetryable: false,
    })
  }
  if (kind === 'timeout') {
    return new DOMException(detail || `${label} request timed out.`, 'TimeoutError')
  }
  if (kind === 'cancelled') {
    return new DOMException(detail || 'The operation was aborted.', 'AbortError')
  }
  if (kind === 'notFound' || kind === 'not_found') {
    return new AppError('notFound', detail || `${label} CLI is not installed.`)
  }
  return new AppError('unknown', detail || `${label} failed.`)
}

async function missingRequiredToolCallError(
  provider: LocalCliProviderId,
  toolChoice: RequiredToolChoice,
): Promise<Error> {
  const { NoOutputGeneratedError } = await import('@reflect/modules/ai')
  const label = aiProvider(provider).label
  const message =
    toolChoice.type === 'tool'
      ? `${label} did not invoke required tool "${toolChoice.toolName}".`
      : `${label} did not invoke any required tool.`
  return new NoOutputGeneratedError({ message })
}

function buildGenerateContent(
  rawText: string,
  toolPlan: ToolPlan,
  jsonMode: boolean,
  id: IdService,
): { readonly content: LanguageModelV3Content[]; readonly hasToolCalls: boolean } {
  if (!toolPlan.toolsEnabled) {
    const finalText = jsonMode ? stripJsonCodeFence(rawText) : rawText
    return { content: [{ type: 'text', text: finalText }], hasToolCalls: false }
  }

  const parser = createToolCallStreamParser(toolPlan.allowedToolNames)
  const parsedItems = [...parser.push(rawText), ...parser.flush()]
  const content: LanguageModelV3Content[] = []
  let hasToolCalls = false
  let pendingText = ''

  const flushText = (): void => {
    if (pendingText !== '') {
      content.push({ type: 'text', text: pendingText })
      pendingText = ''
    }
  }

  for (const item of parsedItems) {
    if (item.type === 'text') {
      pendingText += item.text
    } else {
      flushText()
      hasToolCalls = true
      content.push({
        type: 'tool-call',
        toolCallId: id.uuid(),
        toolName: item.toolName,
        input: item.input,
      })
    }
  }
  if (!hasToolCalls && jsonMode) {
    pendingText = stripJsonCodeFence(pendingText)
  }
  flushText()
  return { content, hasToolCalls }
}

/**
 * Create a Vercel AI SDK `LanguageModelV3` backed by a locally installed macOS
 * AI CLI (`claude`, `codex`, or `gemini`) through {@link LocalCliService}.
 */
export function createLocalCliLanguageModel(
  modelOptions: LocalCliLanguageModelOptions,
): LanguageModelV3 {
  const { localCli, provider, model, id } = modelOptions

  return {
    specificationVersion: 'v3',
    provider,
    modelId: model,
    supportedUrls: {},

    async doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult> {
      throwIfAborted(options.abortSignal)
      const { runInput, toolPlan, jsonMode } = prepareCliCall(provider, model, options)

      let rawText = ''
      let inputTokens: number | null = null
      let outputTokens: number | null = null

      for await (const event of localCli.runStream(runInput, options.abortSignal)) {
        if (event.type === 'textDelta') {
          rawText += event.delta
        } else if (event.type === 'done') {
          rawText += reconcileTrailingText(rawText, event.text)
          inputTokens = event.inputTokens
          outputTokens = event.outputTokens
          break
        } else {
          throw await mapCliStreamError(provider, event.kind, event.message)
        }
      }

      throwIfAborted(options.abortSignal)

      const { content, hasToolCalls } = buildGenerateContent(rawText, toolPlan, jsonMode, id)

      if (toolPlan.requiredToolChoice !== null && !hasToolCalls) {
        throw await missingRequiredToolCallError(provider, toolPlan.requiredToolChoice)
      }

      return {
        content,
        finishReason: { unified: hasToolCalls ? 'tool-calls' : 'stop', raw: undefined },
        usage: buildUsage(inputTokens, outputTokens),
        warnings: [],
      }
    },

    doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
      if (options.abortSignal?.aborted === true) {
        return Promise.reject(abortError(options.abortSignal))
      }
      const { runInput, toolPlan, jsonMode } = prepareCliCall(provider, model, options)
      const streamAbort = new AbortController()
      let cancelled = false
      const onParentAbort = (): void => {
        streamAbort.abort(options.abortSignal?.reason)
      }
      options.abortSignal?.addEventListener('abort', onParentAbort, { once: true })

      const stream = new ReadableStream<LanguageModelV3StreamPart>({
        async start(controller) {
          let textStarted = false
          let textId = id.uuid()
          let hasToolCalls = false
          let streamedText = ''
          let finished = false
          const bufferedItems: ToolCallStreamItem[] = []
          const parser = toolPlan.toolsEnabled
            ? createToolCallStreamParser(toolPlan.allowedToolNames)
            : null

          const emitItems = (items: readonly ToolCallStreamItem[]): void => {
            for (const item of items) {
              if (item.type === 'text') {
                if (item.text === '') {
                  continue
                }
                if (!textStarted) {
                  controller.enqueue({ type: 'text-start', id: textId })
                  textStarted = true
                }
                controller.enqueue({ type: 'text-delta', id: textId, delta: item.text })
              } else {
                if (textStarted) {
                  controller.enqueue({ type: 'text-end', id: textId })
                  textStarted = false
                  textId = id.uuid()
                }
                hasToolCalls = true
                controller.enqueue({
                  type: 'tool-call',
                  toolCallId: id.uuid(),
                  toolName: item.toolName,
                  input: item.input,
                })
              }
            }
          }

          const emitTextDelta = (delta: string): void => {
            streamedText += delta
            const items: readonly ToolCallStreamItem[] =
              parser !== null ? parser.push(delta) : [{ type: 'text', text: delta }]
            if (jsonMode) {
              bufferedItems.push(...items)
            } else {
              emitItems(items)
            }
          }

          const flushOpenOutput = (emitBufferedJson: boolean): void => {
            if (jsonMode) {
              if (parser !== null) {
                bufferedItems.push(...parser.flush())
              }
              if (emitBufferedJson) {
                const bufferedHasToolCalls = bufferedItems.some((item) => item.type === 'tool-call')
                if (bufferedHasToolCalls) {
                  emitItems(bufferedItems)
                } else {
                  const combinedText = bufferedItems
                    .map((item) => (item.type === 'text' ? item.text : ''))
                    .join('')
                  emitItems([{ type: 'text', text: stripJsonCodeFence(combinedText) }])
                }
              }
              bufferedItems.length = 0
            } else if (parser !== null) {
              emitItems(parser.flush())
            }
            if (textStarted) {
              controller.enqueue({ type: 'text-end', id: textId })
              textStarted = false
            }
          }

          const abortIfNeeded = (): boolean => {
            if (cancelled) {
              finished = true
              return true
            }
            if (options.abortSignal?.aborted === true) {
              controller.error(abortError(options.abortSignal))
              finished = true
              return true
            }
            if (streamAbort.signal.aborted) {
              finished = true
              return true
            }
            return false
          }

          const finishWithError = (error: Error): void => {
            controller.enqueue({ type: 'error', error })
            finished = true
            controller.close()
          }

          const finalizeStream = async (
            inputTokens: number | null,
            outputTokens: number | null,
          ): Promise<void> => {
            if (abortIfNeeded()) {
              return
            }
            flushOpenOutput(true)
            if (toolPlan.requiredToolChoice !== null && !hasToolCalls) {
              const error = await missingRequiredToolCallError(
                provider,
                toolPlan.requiredToolChoice,
              )
              if (abortIfNeeded()) {
                return
              }
              finishWithError(error)
              return
            }
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: hasToolCalls ? 'tool-calls' : 'stop', raw: undefined },
              usage: buildUsage(inputTokens, outputTokens),
            })
            finished = true
            controller.close()
          }

          try {
            controller.enqueue({ type: 'stream-start', warnings: [] })

            for await (const event of localCli.runStream(runInput, streamAbort.signal)) {
              if (streamAbort.signal.aborted) {
                break
              }
              if (event.type === 'textDelta') {
                emitTextDelta(event.delta)
              } else if (event.type === 'done') {
                const suffix = reconcileTrailingText(streamedText, event.text)
                if (suffix !== '') {
                  emitTextDelta(suffix)
                }
                await finalizeStream(event.inputTokens, event.outputTokens)
                return
              } else {
                flushOpenOutput(false)
                const mappedError = await mapCliStreamError(provider, event.kind, event.message)
                if (abortIfNeeded()) {
                  return
                }
                finishWithError(mappedError)
                return
              }
            }

            if (finished || abortIfNeeded()) {
              return
            }
            await finalizeStream(null, null)
          } catch (cause) {
            if (!finished && !cancelled) {
              controller.error(cause)
            }
          } finally {
            options.abortSignal?.removeEventListener('abort', onParentAbort)
          }
        },
        cancel() {
          cancelled = true
          options.abortSignal?.removeEventListener('abort', onParentAbort)
          streamAbort.abort()
        },
      })

      return Promise.resolve({ stream })
    },
  }
}
