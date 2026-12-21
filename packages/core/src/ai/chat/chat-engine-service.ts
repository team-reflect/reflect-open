import type { LanguageModel, ModelMessage } from '@reflect/modules/ai'
import { errorMessage } from '../../errors.ts'
import type { LoggerService } from '../../ports/logger-service.ts'
import type { CloudGraphContext } from '../../privacy/privacy-service.ts'
import type { CloudSafe } from '../../privacy/cloud-safe.ts'
import type { AiProviderConfig } from '../../settings/schema.ts'
import type { LanguageModelService } from '../language-model-service.ts'
import { modelContextWindow } from '../provider-catalog.ts'
import type { ContextWindowOptions } from './context-window.ts'
import {
  noteToolCall,
  noteToolResult,
  type NoteToolCall,
  type NoteToolResult,
  type NoteTools,
  type NoteToolsService,
} from './note-tools-service.ts'
import { chatSystemPrompt } from './system-prompt.ts'

/**
 * The streaming chat engine: one BYOK call direct from the app to the user's
 * provider, grounded in local notes via read-only tools. The provider stream
 * is normalized into one typed event union for every provider. Tool payloads
 * stay opaque here; their shapes and tool names live in `./note-tools-service`.
 */

/**
 * Ceiling on model-tool round-trips per user turn. The model batches tool
 * calls into each step, so this is headroom, not a tight budget. The
 * `prepareStep` hook in {@link streamChatTurn} still ends the turn with a
 * reply when the ceiling is reached.
 */
export const MAX_STEPS = 12

export interface ChatTurnRequest {
  /**
   * `model` holds the model id to use.
   */
  config: AiProviderConfig
  /**
   * An empty string for no-key compatible endpoints.
   */
  apiKey: string
  /**
   * Full model-facing history, including the new user message.
   */
  messages: ModelMessage[]
  /**
   * Local ISO date, in the daily-note key space.
   */
  today: string
  semanticSearchEnabled: boolean
  /**
   * The file generation of the graph session. Note tools read at it.
   */
  generation: number
  /**
   * User-authored instructions appended to Reflect's built-in system prompt.
   */
  customSystemPrompt: string
  /**
   * Graph overview for the system prompt, or `null` to omit it. Required, so
   * every caller chooses the degraded mode explicitly.
   */
  context: CloudSafe<CloudGraphContext> | null
  signal?: AbortSignal
}

export type ChatStreamEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'tool-call'; call: NoteToolCall }
  | { type: 'tool-result'; result: NoteToolResult }
  | { type: 'tool-error'; toolCallId: string; message: string }
  | { type: 'error'; message: string; messages: ModelMessage[] }
  | { type: 'aborted'; messages: ModelMessage[] }
  | { type: 'complete'; messages: ModelMessage[] }

/**
 * Fits a model-facing history into a context budget; see `fitToContextWindow`.
 */
export type FitToContextWindow = (
  messages: ModelMessage[],
  options: ContextWindowOptions,
) => ModelMessage[]

export interface ChatEngineServiceDeps {
  readonly logger: LoggerService
  readonly languageModel: LanguageModelService
  readonly noteTools: NoteToolsService
  readonly fitToContextWindow: FitToContextWindow
}

export interface ChatEngineService {
  /**
   * Run one chat turn. The history is first fitted to the model's context
   * budget, so a long conversation drops its oldest turns instead of failing
   * at the provider. See {@link streamChatTurn} for the stream's contract.
   */
  streamTurn(request: ChatTurnRequest): AsyncGenerator<ChatStreamEvent>
}

class ChatEngineServiceImpl implements ChatEngineService {
  readonly #deps: ChatEngineServiceDeps

  constructor(deps: ChatEngineServiceDeps) {
    this.#deps = deps
  }

  async *streamTurn(request: ChatTurnRequest): AsyncGenerator<ChatStreamEvent> {
    const { logger, languageModel, noteTools, fitToContextWindow } = this.#deps
    try {
      request.signal?.throwIfAborted()
      const messages = fitToContextWindow(request.messages, {
        contextWindow: modelContextWindow(request.config.provider, request.config.model),
        systemPrompt: chatSystemPrompt({
          today: request.today,
          context: request.context,
          semanticSearchEnabled: request.semanticSearchEnabled,
          customSystemPrompt: request.customSystemPrompt,
        }),
      })
      const model = await languageModel.create(request.config, request.apiKey)
      request.signal?.throwIfAborted()
      yield* streamChatTurn({ logger }, model, {
        messages,
        today: request.today,
        semanticSearchEnabled: request.semanticSearchEnabled,
        customSystemPrompt: request.customSystemPrompt,
        context: request.context,
        signal: request.signal,
        tools: noteTools.build({
          semanticSearchEnabled: request.semanticSearchEnabled,
          generation: request.generation,
        }),
      })
    } catch (cause) {
      yield request.signal?.aborted
        ? { type: 'aborted', messages: [] }
        : { type: 'error', message: errorMessage(cause), messages: [] }
    }
  }
}

export function createChatEngineService(deps: ChatEngineServiceDeps): ChatEngineService {
  return new ChatEngineServiceImpl(deps)
}

/**
 * {@link ChatTurnRequest} minus provider wiring, plus the tools.
 */
export interface ChatTurnOptions {
  messages: ModelMessage[]
  today: string
  semanticSearchEnabled: boolean
  customSystemPrompt: string
  context: CloudSafe<CloudGraphContext> | null
  signal?: AbortSignal | undefined
  tools: NoteTools
}

/**
 * The engine under {@link ChatEngineService.streamTurn}, taking a concrete
 * model. The stream ends with exactly one of `complete`, `aborted`, or
 * `error`, each carrying the assistant and tool messages to append to the
 * history. For a cut-short turn these are the completed steps' messages plus
 * the interrupted step's partial text. Completed steps keep tool calls paired
 * with results, because providers reject a dangling tool call.
 */
export async function* streamChatTurn(
  ctx: { logger: LoggerService },
  model: LanguageModel,
  options: ChatTurnOptions,
): AsyncGenerator<ChatStreamEvent> {
  // Messages for all completed steps, cumulative.
  let stepMessages: ModelMessage[] = []
  // Text streamed so far in the step still in flight.
  let pendingText = ''
  const partialMessages = (): ModelMessage[] => {
    return pendingText === ''
      ? stepMessages
      : [...stepMessages, { role: 'assistant', content: pendingText }]
  }

  try {
    const { isStepCount, streamText } = await import('@reflect/modules/ai')
    options.signal?.throwIfAborted()
    const result = streamText({
      model,
      instructions: chatSystemPrompt({
        today: options.today,
        context: options.context,
        semanticSearchEnabled: options.semanticSearchEnabled,
        customSystemPrompt: options.customSystemPrompt,
      }),
      messages: options.messages,
      tools: options.tools,
      stopWhen: isStepCount(MAX_STEPS),
      // On the final permitted step, disable tools so the model must answer
      // from what it has gathered. `stepNumber` counts completed steps, so
      // the last step that runs is `MAX_STEPS - 1`.
      prepareStep: ({ stepNumber }) => (stepNumber >= MAX_STEPS - 1 ? { toolChoice: 'none' } : {}),
      ...(options.signal !== undefined ? { abortSignal: options.signal } : {}),
      // `step.response.messages` holds only the messages that step created,
      // so the running history is accumulated here rather than assigned.
      onStepEnd: (step) => {
        stepMessages = [...stepMessages, ...step.response.messages]
      },
      // Without a handler the SDK prints the error to the console itself. The
      // error also arrives as an `error` part below.
      onError: ({ error }) => {
        ctx.logger.error('chat stream failed:', error)
      },
    })

    for await (const part of result.stream) {
      switch (part.type) {
        case 'text-delta':
          pendingText += part.text
          yield { type: 'text-delta', text: part.text }
          break
        case 'finish-step':
          // onStepEnd has already folded this step's text into stepMessages.
          pendingText = ''
          break
        case 'tool-call': {
          const call = noteToolCall(part)
          if (call) {
            yield { type: 'tool-call', call }
          }
          break
        }
        case 'tool-result': {
          const toolResult = noteToolResult(part)
          if (toolResult) {
            yield { type: 'tool-result', result: toolResult }
          }
          break
        }
        case 'tool-error':
          // `dynamic` marks a call the SDK rejected before running it. The
          // model gets the error as the tool result and can retry.
          if (part.dynamic === true) {
            ctx.logger.warn(`chat tool call rejected: ${part.toolName}`, part.error)
            break
          }
          yield {
            type: 'tool-error',
            toolCallId: part.toolCallId,
            message: errorMessage(part.error),
          }
          break
        case 'abort':
          yield { type: 'aborted', messages: partialMessages() }
          return
        case 'error':
          yield { type: 'error', message: errorMessage(part.error), messages: partialMessages() }
          return
        default:
          break
      }
    }

    yield { type: 'complete', messages: await result.responseMessages }
  } catch (cause) {
    // Most failures arrive as `error` parts. A synchronous throw (bad config,
    // abort before the first byte) lands here.
    if (options.signal?.aborted === true) {
      yield { type: 'aborted', messages: partialMessages() }
      return
    }
    yield { type: 'error', message: errorMessage(cause), messages: partialMessages() }
  }
}
