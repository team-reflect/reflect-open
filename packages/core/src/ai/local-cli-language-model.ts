import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3FilePart,
  LanguageModelV3FunctionTool,
  LanguageModelV3GenerateResult,
  LanguageModelV3Prompt,
  LanguageModelV3StreamPart,
  LanguageModelV3StreamResult,
  LanguageModelV3ToolChoice,
  LanguageModelV3ToolResultOutput,
  LanguageModelV3Usage,
} from '@ai-sdk/provider'
import type { LocalCliAttachment } from '@reflect/types'
import { z } from 'zod'
import { AppError } from '../errors.ts'
import type { IdService } from '../ports/id-service.ts'
import type { LocalCliProviderId } from '../settings/schema.ts'
import type { LocalCliRunInput, LocalCliService } from './local-cli-service.ts'
import { aiProvider, LOCAL_CLI_DEFAULT_MODEL } from './provider-catalog.ts'

/**
 * Opening delimiter for Reflect's text-emulated tool-call envelope.
 */
export const TOOL_CALL_OPEN_TAG = '<reflect_tool_call>'

/**
 * Closing delimiter for Reflect's text-emulated tool-call envelope.
 */
export const TOOL_CALL_CLOSE_TAG = '</reflect_tool_call>'

const rawToolCallPayloadSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).nullish(),
})

/**
 * Result of serializing a Vercel AI SDK v3 prompt into the flat text + system
 * prompt + attachments shape expected by `local_cli_run`.
 */
export interface SerializedCliPrompt {
  readonly systemPrompt: string | null
  readonly prompt: string
  readonly attachments: LocalCliAttachment[]
}

/**
 * One item produced by {@link ToolCallStreamParser}.
 */
export type ToolCallStreamItem =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'tool-call'; readonly toolName: string; readonly input: string }

/**
 * Incremental parser that separates live prose deltas from
 * `<reflect_tool_call>...</reflect_tool_call>` tool-call blocks.
 */
export interface ToolCallStreamParser {
  push(delta: string): ToolCallStreamItem[]
  flush(): ToolCallStreamItem[]
}

/**
 * Options for {@link createLocalCliLanguageModel}.
 */
export interface LocalCliLanguageModelOptions {
  readonly localCli: LocalCliService
  readonly provider: LocalCliProviderId
  readonly model: string
  readonly id: IdService
}

/**
 * Encode raw bytes to base64 without Node `Buffer` so it runs cleanly in
 * WebKit and browser runtimes.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

function stripDataUrlPrefix(value: string): string {
  const commaIndex = value.indexOf(',')
  if (value.startsWith('data:') && commaIndex !== -1) {
    return value.slice(commaIndex + 1)
  }
  return value
}

function filePartToAttachment(part: LanguageModelV3FilePart): LocalCliAttachment | null {
  if (part.data instanceof URL) {
    return null
  }
  const dataBase64 =
    part.data instanceof Uint8Array ? bytesToBase64(part.data) : stripDataUrlPrefix(part.data)
  return {
    mediaType: part.mediaType,
    dataBase64,
    ...(part.filename !== undefined ? { filename: part.filename } : {}),
  }
}

function formatToolResultOutput(
  output: LanguageModelV3ToolResultOutput,
  attachments: LocalCliAttachment[],
): string {
  switch (output.type) {
    case 'text':
      return output.value
    case 'json':
      return JSON.stringify(output.value)
    case 'error-text':
      return `Error: ${output.value}`
    case 'error-json':
      return `Error: ${JSON.stringify(output.value)}`
    case 'execution-denied':
      return output.reason === undefined ? 'Execution denied' : `Execution denied: ${output.reason}`
    case 'content': {
      const segments: string[] = []
      for (const item of output.value) {
        switch (item.type) {
          case 'text':
            segments.push(item.text)
            break
          case 'file-data':
            attachments.push({
              mediaType: item.mediaType,
              dataBase64: stripDataUrlPrefix(item.data),
              ...(item.filename !== undefined ? { filename: item.filename } : {}),
            })
            segments.push(`[Attached ${item.filename ?? item.mediaType}]`)
            break
          case 'image-data':
            attachments.push({
              mediaType: item.mediaType,
              dataBase64: stripDataUrlPrefix(item.data),
            })
            segments.push(`[Attached ${item.mediaType}]`)
            break
          case 'file-url':
          case 'image-url':
            segments.push(`[Attached URL: ${item.url}]`)
            break
          case 'file-id':
          case 'image-file-id':
            segments.push(
              `[File reference: ${typeof item.fileId === 'string' ? item.fileId : JSON.stringify(item.fileId)}]`,
            )
            break
          case 'custom':
            break
        }
      }
      return segments.join('\n')
    }
  }
}

/**
 * Convert a Vercel AI SDK v3 prompt into a system prompt, user/transcript
 * prompt string, and extracted binary attachments for a local CLI call.
 */
export function serializeCliPrompt(prompt: LanguageModelV3Prompt): SerializedCliPrompt {
  const systemParts: string[] = []
  const nonSystemMessages: Exclude<LanguageModelV3Prompt[number], { role: 'system' }>[] = []

  for (const message of prompt) {
    if (message.role === 'system') {
      if (message.content.trim() !== '') {
        systemParts.push(message.content)
      }
    } else {
      nonSystemMessages.push(message)
    }
  }

  const attachments: LocalCliAttachment[] = []

  if (nonSystemMessages.length === 1 && nonSystemMessages[0]!.role === 'user') {
    const singleUserMessage = nonSystemMessages[0]!
    const textSegments: string[] = []
    for (const part of singleUserMessage.content) {
      if (part.type === 'text') {
        textSegments.push(part.text)
      } else {
        const attachment = filePartToAttachment(part)
        if (attachment !== null) {
          attachments.push(attachment)
        } else if (part.data instanceof URL) {
          textSegments.push(`[Attached file URL: ${part.data.href}]`)
        }
      }
    }
    const hasText = textSegments.some((segment) => segment.trim() !== '')
    if (!hasText && attachments.length > 0) {
      textSegments.length = 0
      textSegments.push(`[Attached ${attachments.length} file(s)]`)
    }
    return {
      systemPrompt: systemParts.length > 0 ? systemParts.join('\n\n') : null,
      prompt: textSegments.join('\n\n'),
      attachments,
    }
  }

  const turns: string[] = []

  for (const message of nonSystemMessages) {
    if (message.role === 'user') {
      const segments: string[] = []
      let turnAttachmentCount = 0
      for (const part of message.content) {
        if (part.type === 'text') {
          segments.push(part.text)
        } else {
          const attachment = filePartToAttachment(part)
          if (attachment !== null) {
            attachments.push(attachment)
            turnAttachmentCount += 1
          } else if (part.data instanceof URL) {
            segments.push(`[Attached file URL: ${part.data.href}]`)
          }
        }
      }
      const hasText = segments.some((segment) => segment.trim() !== '')
      if (!hasText && turnAttachmentCount > 0) {
        segments.length = 0
        segments.push(`[Attached ${turnAttachmentCount} file(s)]`)
      }
      turns.push(`User:\n${segments.join('\n\n')}`)
    } else if (message.role === 'assistant') {
      const segments: string[] = []
      for (const part of message.content) {
        switch (part.type) {
          case 'text':
            if (part.text !== '') {
              segments.push(part.text)
            }
            break
          case 'tool-call':
            segments.push(
              `${TOOL_CALL_OPEN_TAG}${JSON.stringify({ name: part.toolName, arguments: part.input })}${TOOL_CALL_CLOSE_TAG}`,
            )
            break
          case 'tool-result':
            segments.push(
              `Tool result (${part.toolName}, call ${part.toolCallId}):\n${formatToolResultOutput(part.output, attachments)}`,
            )
            break
          case 'file': {
            const attachment = filePartToAttachment(part)
            if (attachment !== null) {
              attachments.push(attachment)
            }
            break
          }
          case 'reasoning':
            break
        }
      }
      if (segments.length > 0) {
        turns.push(`Assistant:\n${segments.join('\n')}`)
      }
    } else {
      const segments: string[] = []
      for (const part of message.content) {
        if (part.type === 'tool-result') {
          segments.push(
            `Tool result (${part.toolName}, call ${part.toolCallId}):\n${formatToolResultOutput(part.output, attachments)}`,
          )
        } else {
          segments.push(
            `Tool approval (${part.approvalId}): ${part.approved ? 'approved' : 'denied'}${part.reason ? ` (${part.reason})` : ''}`,
          )
        }
      }
      if (segments.length > 0) {
        turns.push(segments.join('\n\n'))
      }
    }
  }

  return {
    systemPrompt: systemParts.length > 0 ? systemParts.join('\n\n') : null,
    prompt: turns.join('\n\n'),
    attachments,
  }
}

const OPEN_FENCE_PATTERN = /^[ \t]*```[\w-]*[ \t]*\r?\n/m
const CLOSE_FENCE_LINE_PATTERN = /^[ \t]*```[ \t]*$/

function extractFencedBody(text: string): string | null {
  const openMatch = OPEN_FENCE_PATTERN.exec(text)
  if (openMatch === null) {
    return null
  }
  const bodyStart = openMatch.index + openMatch[0].length
  const remainder = text.slice(bodyStart)

  let inString = false
  let escaped = false
  let lineStart = 0

  while (lineStart <= remainder.length) {
    const newlineIndex = remainder.indexOf('\n', lineStart)
    const lineEnd = newlineIndex === -1 ? remainder.length : newlineIndex
    const rawLine =
      lineEnd > lineStart && remainder[lineEnd - 1] === '\r'
        ? remainder.slice(lineStart, lineEnd - 1)
        : remainder.slice(lineStart, lineEnd)

    if (!inString && CLOSE_FENCE_LINE_PATTERN.test(rawLine)) {
      return remainder.slice(0, lineStart).trim()
    }

    for (let index = lineStart; index < lineEnd; index += 1) {
      const char = remainder[index]
      if (inString) {
        if (escaped) {
          escaped = false
        } else if (char === '\\') {
          escaped = true
        } else if (char === '"') {
          inString = false
        }
      } else if (char === '"') {
        inString = true
      }
    }

    if (newlineIndex === -1) {
      break
    }
    lineStart = newlineIndex + 1
  }

  return null
}

/**
 * Strip surrounding Markdown code fences (e.g. ```` ```json ... ``` ````) from
 * a JSON-mode CLI response so structured object parsing succeeds reliably.
 */
export function stripJsonCodeFence(text: string): string {
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return trimmed
  }
  return extractFencedBody(trimmed) ?? trimmed
}

function buildJsonFormatInstruction(
  responseFormat: Extract<
    NonNullable<LanguageModelV3CallOptions['responseFormat']>,
    { type: 'json' }
  >,
): string {
  const lines = [
    'Output format requirement:',
    'Respond ONLY with raw valid JSON matching the requested schema.',
    'Do not wrap the JSON in Markdown code fences, and do not include any preamble, commentary, or trailing text.',
  ]
  if (responseFormat.name !== undefined) {
    lines.push(`Output name: ${responseFormat.name}`)
  }
  if (responseFormat.description !== undefined) {
    lines.push(`Output description: ${responseFormat.description}`)
  }
  if (responseFormat.schema !== undefined) {
    lines.push(`JSON Schema:\n${JSON.stringify(responseFormat.schema)}`)
  }
  return lines.join('\n')
}

function buildToolInstructions(
  tools: readonly LanguageModelV3FunctionTool[],
  toolChoice: LanguageModelV3ToolChoice | undefined,
): string {
  const lines = [
    'Tool calling instructions:',
    `When you need to call a tool, output a tag in the exact format: ${TOOL_CALL_OPEN_TAG}{"name":"<tool_name>","arguments":{...}}${TOOL_CALL_CLOSE_TAG}`,
    'Emit one tag per tool call. You may emit multiple tool call tags in a single turn.',
    'After emitting tool call tags, stop immediately and wait for the tool results — never fabricate tool results.',
  ]
  if (toolChoice?.type === 'required') {
    lines.push('You MUST call at least one tool in this response.')
  } else if (toolChoice?.type === 'tool') {
    lines.push(
      `You MUST call the tool "${toolChoice.toolName}" in this response. Do not call any other tool.`,
    )
  } else {
    lines.push(
      `When no tool is needed (or once tool results answer the question), reply directly in plain Markdown without any ${TOOL_CALL_OPEN_TAG} tags.`,
    )
  }
  lines.push('Available tools:')
  for (const tool of tools) {
    const description = tool.description ? `: ${tool.description}` : ''
    lines.push(`- ${tool.name}${description}`)
    lines.push(`  Input JSON Schema: ${JSON.stringify(tool.inputSchema)}`)
  }
  return lines.join('\n')
}

function partialOpenTagSuffixLength(text: string): number {
  const maxCheck = Math.min(text.length, TOOL_CALL_OPEN_TAG.length - 1)
  for (let length = maxCheck; length >= 1; length -= 1) {
    if (TOOL_CALL_OPEN_TAG.startsWith(text.slice(text.length - length))) {
      return length
    }
  }
  return 0
}

/**
 * Create a stateful streaming parser that emits prose deltas live while
 * extracting valid `<reflect_tool_call>...</reflect_tool_call>` blocks for
 * tools in `allowedToolNames`. Malformed JSON or unknown tool names fall back
 * to literal text so nothing is silently lost.
 */
export function createToolCallStreamParser(
  allowedToolNames: ReadonlySet<string>,
): ToolCallStreamParser {
  let buffer = ''
  let insideTag = false
  let scanOffset = 0
  let inString = false
  let escaped = false

  const resetTagScan = (): void => {
    scanOffset = 0
    inString = false
    escaped = false
  }

  // Incremental O(n) scan for `</reflect_tool_call>` outside JSON string
  // literals. Pauses at a `<` whose trailing suffix could still grow into a
  // full closing tag when more chunks arrive.
  const advanceToClosingTag = (): number => {
    let index = scanOffset
    while (index < buffer.length) {
      const char = buffer[index]
      if (inString) {
        if (escaped) {
          escaped = false
        } else if (char === '\\') {
          escaped = true
        } else if (char === '"') {
          inString = false
        }
        index += 1
        continue
      }
      if (char === '"') {
        inString = true
        index += 1
        continue
      }
      if (char === '<') {
        const remaining = buffer.length - index
        if (remaining < TOOL_CALL_CLOSE_TAG.length) {
          if (TOOL_CALL_CLOSE_TAG.startsWith(buffer.slice(index))) {
            scanOffset = index
            return -1
          }
        } else if (buffer.startsWith(TOOL_CALL_CLOSE_TAG, index)) {
          return index
        }
      }
      index += 1
    }
    scanOffset = index
    return -1
  }

  const drain = (items: ToolCallStreamItem[]): void => {
    while (buffer.length > 0) {
      if (!insideTag) {
        const openIndex = buffer.indexOf(TOOL_CALL_OPEN_TAG)
        if (openIndex !== -1) {
          if (openIndex > 0) {
            items.push({ type: 'text', text: buffer.slice(0, openIndex) })
          }
          buffer = buffer.slice(openIndex + TOOL_CALL_OPEN_TAG.length)
          insideTag = true
          resetTagScan()
          continue
        }
        const keepLength = partialOpenTagSuffixLength(buffer)
        const safeLength = buffer.length - keepLength
        if (safeLength > 0) {
          items.push({ type: 'text', text: buffer.slice(0, safeLength) })
          buffer = buffer.slice(safeLength)
        }
        break
      }

      const closeIndex = advanceToClosingTag()
      if (closeIndex === -1) {
        break
      }
      const rawBody = buffer.slice(0, closeIndex)
      buffer = buffer.slice(closeIndex + TOOL_CALL_CLOSE_TAG.length)
      insideTag = false
      resetTagScan()

      const parsed = parseToolCallBody(rawBody, allowedToolNames)
      if (parsed.kind === 'tool-call') {
        items.push(parsed.item)
      } else if (parsed.kind === 'invalid-json') {
        const innerCloseIndex = rawBody.indexOf(TOOL_CALL_CLOSE_TAG)
        const innerOpenIndex = rawBody.indexOf(TOOL_CALL_OPEN_TAG)
        if (innerCloseIndex !== -1 && (innerOpenIndex === -1 || innerCloseIndex < innerOpenIndex)) {
          const consumedEnd = innerCloseIndex + TOOL_CALL_CLOSE_TAG.length
          items.push({
            type: 'text',
            text: `${TOOL_CALL_OPEN_TAG}${rawBody.slice(0, consumedEnd)}`,
          })
          buffer = `${rawBody.slice(consumedEnd)}${TOOL_CALL_CLOSE_TAG}${buffer}`
        } else if (innerOpenIndex !== -1) {
          items.push({
            type: 'text',
            text: `${TOOL_CALL_OPEN_TAG}${rawBody.slice(0, innerOpenIndex)}`,
          })
          buffer = `${rawBody.slice(innerOpenIndex)}${TOOL_CALL_CLOSE_TAG}${buffer}`
        } else {
          items.push({
            type: 'text',
            text: `${TOOL_CALL_OPEN_TAG}${rawBody}${TOOL_CALL_CLOSE_TAG}`,
          })
        }
      } else {
        items.push({
          type: 'text',
          text: `${TOOL_CALL_OPEN_TAG}${rawBody}${TOOL_CALL_CLOSE_TAG}`,
        })
      }
    }
  }

  return {
    push(delta: string): ToolCallStreamItem[] {
      if (delta === '') {
        return []
      }
      buffer += delta
      const items: ToolCallStreamItem[] = []
      drain(items)
      return items
    },

    flush(): ToolCallStreamItem[] {
      const items: ToolCallStreamItem[] = []
      while (insideTag || buffer.length > 0) {
        if (insideTag) {
          const literalCloseIndex = buffer.indexOf(TOOL_CALL_CLOSE_TAG)
          const literalOpenIndex = buffer.indexOf(TOOL_CALL_OPEN_TAG)
          if (
            literalCloseIndex !== -1 &&
            (literalOpenIndex === -1 || literalCloseIndex < literalOpenIndex)
          ) {
            const consumedEnd = literalCloseIndex + TOOL_CALL_CLOSE_TAG.length
            items.push({
              type: 'text',
              text: `${TOOL_CALL_OPEN_TAG}${buffer.slice(0, consumedEnd)}`,
            })
            buffer = buffer.slice(consumedEnd)
            insideTag = false
            resetTagScan()
            drain(items)
            continue
          }
          if (literalOpenIndex !== -1) {
            items.push({
              type: 'text',
              text: `${TOOL_CALL_OPEN_TAG}${buffer.slice(0, literalOpenIndex)}`,
            })
            buffer = buffer.slice(literalOpenIndex)
            insideTag = false
            resetTagScan()
            drain(items)
            continue
          }
          items.push({ type: 'text', text: `${TOOL_CALL_OPEN_TAG}${buffer}` })
          insideTag = false
          resetTagScan()
          buffer = ''
        } else {
          items.push({ type: 'text', text: buffer })
          buffer = ''
        }
      }
      return items
    },
  }
}

type ParsedToolCallBody =
  | {
      readonly kind: 'tool-call'
      readonly item: Extract<ToolCallStreamItem, { type: 'tool-call' }>
    }
  | { readonly kind: 'invalid-json' }
  | { readonly kind: 'rejected' }

function parseToolCallBody(
  rawBody: string,
  allowedToolNames: ReadonlySet<string>,
): ParsedToolCallBody {
  let decoded: unknown
  try {
    decoded = JSON.parse(rawBody.trim())
  } catch {
    return { kind: 'invalid-json' }
  }
  const parsed = rawToolCallPayloadSchema.safeParse(decoded)
  if (!parsed.success || !allowedToolNames.has(parsed.data.name)) {
    return { kind: 'rejected' }
  }
  return {
    kind: 'tool-call',
    item: {
      type: 'tool-call',
      toolName: parsed.data.name,
      input: JSON.stringify(parsed.data.arguments ?? {}),
    },
  }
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

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason
  }
  return new DOMException('The operation was aborted.', 'AbortError')
}

async function mapLocalCliError(
  provider: LocalCliProviderId,
  kind: string,
  message: string,
): Promise<Error> {
  const label = aiProvider(provider).label
  if (kind === 'auth') {
    const { APICallError } = await import('@reflect/modules/ai')
    const detail = message.trim()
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
      message: message.trim() || `${label} does not support this request.`,
      url: `local-cli://${provider}`,
      requestBodyValues: undefined,
      statusCode: 400,
      isRetryable: false,
    })
  }
  if (kind === 'timeout') {
    return new DOMException(message.trim() || `${label} request timed out.`, 'TimeoutError')
  }
  if (kind === 'cancelled') {
    return new DOMException(message.trim() || 'The operation was aborted.', 'AbortError')
  }
  if (kind === 'notFound' || kind === 'not_found') {
    return new AppError('notFound', message.trim() || `${label} CLI is not installed.`)
  }
  return new AppError('unknown', message.trim() || `${label} failed.`)
}

type RequiredToolChoice = Extract<LanguageModelV3ToolChoice, { type: 'required' | 'tool' }>

function missingDoneText(streamedText: string, doneText: string): string {
  if (doneText.length > streamedText.length && doneText.startsWith(streamedText)) {
    return doneText.slice(streamedText.length)
  }
  return ''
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

function prepareCall(
  provider: LocalCliProviderId,
  model: string,
  options: LanguageModelV3CallOptions,
): {
  readonly runRequest: LocalCliRunInput
  readonly allowedToolNames: ReadonlySet<string>
  readonly toolsEnabled: boolean
  readonly requiredToolChoice: RequiredToolChoice | null
} {
  const serialized = serializeCliPrompt(options.prompt)
  const functionTools = (options.tools ?? []).filter(
    (tool): tool is LanguageModelV3FunctionTool => tool.type === 'function',
  )
  const allToolNames = new Set(functionTools.map((tool) => tool.name))
  const toolChoice = options.toolChoice

  let allowedToolNames: ReadonlySet<string>
  if (toolChoice?.type === 'none') {
    allowedToolNames = new Set<string>()
  } else if (toolChoice?.type === 'tool') {
    allowedToolNames = allToolNames.has(toolChoice.toolName)
      ? new Set([toolChoice.toolName])
      : new Set<string>()
  } else {
    allowedToolNames = allToolNames
  }

  const toolsEnabled = allowedToolNames.size > 0
  const requiredToolChoice: RequiredToolChoice | null =
    toolChoice?.type === 'required' || toolChoice?.type === 'tool' ? toolChoice : null
  const promptTools = functionTools.filter((tool) => allowedToolNames.has(tool.name))

  const systemSections: string[] = []
  if (serialized.systemPrompt !== null) {
    systemSections.push(serialized.systemPrompt)
  }
  if (options.responseFormat?.type === 'json') {
    systemSections.push(buildJsonFormatInstruction(options.responseFormat))
  }
  if (toolsEnabled) {
    systemSections.push(buildToolInstructions(promptTools, toolChoice))
  }

  const systemPrompt = systemSections.length > 0 ? systemSections.join('\n\n') : null
  const runRequest: LocalCliRunInput = {
    provider,
    model: model === LOCAL_CLI_DEFAULT_MODEL ? null : model,
    systemPrompt,
    prompt: serialized.prompt,
    ...(serialized.attachments.length > 0 ? { attachments: serialized.attachments } : {}),
  }

  return { runRequest, allowedToolNames, toolsEnabled, requiredToolChoice }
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
      if (isAborted(options.abortSignal)) {
        throw abortError(options.abortSignal!)
      }
      const { runRequest, allowedToolNames, toolsEnabled, requiredToolChoice } = prepareCall(
        provider,
        model,
        options,
      )

      let rawText = ''
      let inputTokens: number | null = null
      let outputTokens: number | null = null

      for await (const event of localCli.runStream(runRequest, options.abortSignal)) {
        if (event.type === 'textDelta') {
          rawText += event.delta
        } else if (event.type === 'done') {
          const suffix = missingDoneText(rawText, event.text)
          if (suffix !== '') {
            rawText += suffix
          }
          inputTokens = event.inputTokens
          outputTokens = event.outputTokens
          break
        } else {
          throw await mapLocalCliError(provider, event.kind, event.message)
        }
      }

      if (isAborted(options.abortSignal)) {
        throw abortError(options.abortSignal!)
      }

      const content: LanguageModelV3Content[] = []
      let hasToolCalls = false

      if (toolsEnabled) {
        const parser = createToolCallStreamParser(allowedToolNames)
        const parsedItems = [...parser.push(rawText), ...parser.flush()]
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
        flushText()
      } else {
        const finalText =
          options.responseFormat?.type === 'json' ? stripJsonCodeFence(rawText) : rawText
        content.push({ type: 'text', text: finalText })
      }

      if (requiredToolChoice !== null && !hasToolCalls) {
        throw await missingRequiredToolCallError(provider, requiredToolChoice)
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
      const { runRequest, allowedToolNames, toolsEnabled, requiredToolChoice } = prepareCall(
        provider,
        model,
        options,
      )
      const streamAbort = new AbortController()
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
          const parser = toolsEnabled ? createToolCallStreamParser(allowedToolNames) : null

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

          const closeTextIfOpen = (): void => {
            if (textStarted) {
              controller.enqueue({ type: 'text-end', id: textId })
              textStarted = false
            }
          }

          try {
            controller.enqueue({ type: 'stream-start', warnings: [] })

            for await (const event of localCli.runStream(runRequest, streamAbort.signal)) {
              if (streamAbort.signal.aborted) {
                break
              }
              if (event.type === 'textDelta') {
                streamedText += event.delta
                emitItems(
                  parser !== null
                    ? parser.push(event.delta)
                    : [{ type: 'text', text: event.delta }],
                )
              } else if (event.type === 'done') {
                const suffix = missingDoneText(streamedText, event.text)
                if (suffix !== '') {
                  streamedText += suffix
                  emitItems(
                    parser !== null ? parser.push(suffix) : [{ type: 'text', text: suffix }],
                  )
                }
                if (parser !== null) {
                  emitItems(parser.flush())
                }
                closeTextIfOpen()
                if (requiredToolChoice !== null && !hasToolCalls) {
                  const missingError = await missingRequiredToolCallError(
                    provider,
                    requiredToolChoice,
                  )
                  controller.enqueue({ type: 'error', error: missingError })
                  finished = true
                  controller.close()
                  return
                }
                controller.enqueue({
                  type: 'finish',
                  finishReason: { unified: hasToolCalls ? 'tool-calls' : 'stop', raw: undefined },
                  usage: buildUsage(event.inputTokens, event.outputTokens),
                })
                finished = true
                controller.close()
                return
              } else {
                if (parser !== null) {
                  emitItems(parser.flush())
                }
                closeTextIfOpen()
                const mappedError = await mapLocalCliError(provider, event.kind, event.message)
                controller.enqueue({ type: 'error', error: mappedError })
                finished = true
                controller.close()
                return
              }
            }

            if (finished) {
              return
            }
            if (options.abortSignal?.aborted === true) {
              controller.error(abortError(options.abortSignal))
              return
            }
            if (streamAbort.signal.aborted) {
              return
            }
            if (parser !== null) {
              emitItems(parser.flush())
            }
            closeTextIfOpen()
            if (requiredToolChoice !== null && !hasToolCalls) {
              const missingError = await missingRequiredToolCallError(provider, requiredToolChoice)
              controller.enqueue({ type: 'error', error: missingError })
              finished = true
              controller.close()
              return
            }
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: hasToolCalls ? 'tool-calls' : 'stop', raw: undefined },
              usage: buildUsage(null, null),
            })
            controller.close()
          } catch (cause) {
            if (!finished) {
              controller.error(cause)
            }
          } finally {
            options.abortSignal?.removeEventListener('abort', onParentAbort)
          }
        },
        cancel() {
          options.abortSignal?.removeEventListener('abort', onParentAbort)
          streamAbort.abort()
        },
      })

      return Promise.resolve({ stream })
    },
  }
}
