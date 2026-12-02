import type {
  LanguageModelV3CallOptions,
  LanguageModelV3FilePart,
  LanguageModelV3Prompt,
  LanguageModelV3ToolResultOutput,
} from '@ai-sdk/provider'
import type { LocalCliAttachment } from '@reflect/types'
import { TOOL_CALL_CLOSE_TAG, TOOL_CALL_OPEN_TAG } from './tool-parser.ts'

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

function pushAttachmentMarker(
  attachments: LocalCliAttachment[],
  attachment: LocalCliAttachment,
): string {
  attachments.push(attachment)
  const attachmentNumber = attachments.length
  const filename = attachment.filename?.trim()
  if (filename !== undefined && filename !== '') {
    return `[Attached file #${attachmentNumber}: ${filename}]`
  }
  return `[Attached file #${attachmentNumber} (${attachment.mediaType})]`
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
            segments.push(
              pushAttachmentMarker(attachments, {
                mediaType: item.mediaType,
                dataBase64: stripDataUrlPrefix(item.data),
                ...(item.filename !== undefined ? { filename: item.filename } : {}),
              }),
            )
            break
          case 'image-data':
            segments.push(
              pushAttachmentMarker(attachments, {
                mediaType: item.mediaType,
                dataBase64: stripDataUrlPrefix(item.data),
              }),
            )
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

type PromptUserMessage = Extract<LanguageModelV3Prompt[number], { role: 'user' }>
type PromptAssistantMessage = Extract<LanguageModelV3Prompt[number], { role: 'assistant' }>
type PromptToolMessage = Extract<LanguageModelV3Prompt[number], { role: 'tool' }>

function serializeUserContent(
  content: PromptUserMessage['content'],
  attachments: LocalCliAttachment[],
): string {
  const segments: string[] = []
  let hasAttachmentSegments = false
  for (const part of content) {
    if (part.type === 'text') {
      segments.push(part.text)
    } else {
      const attachment = filePartToAttachment(part)
      if (attachment !== null) {
        segments.push(pushAttachmentMarker(attachments, attachment))
        hasAttachmentSegments = true
      } else if (part.data instanceof URL) {
        segments.push(`[Attached file URL: ${part.data.href}]`)
        hasAttachmentSegments = true
      }
    }
  }
  const filteredSegments = hasAttachmentSegments
    ? segments.filter((segment) => segment.trim() !== '')
    : segments
  return filteredSegments.join('\n\n')
}

function serializeAssistantTurn(
  content: PromptAssistantMessage['content'],
  attachments: LocalCliAttachment[],
): string | null {
  const segments: string[] = []
  for (const part of content) {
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
          segments.push(pushAttachmentMarker(attachments, attachment))
        } else if (part.data instanceof URL) {
          segments.push(`[Attached file URL: ${part.data.href}]`)
        }
        break
      }
      case 'reasoning':
        break
    }
  }
  return segments.length > 0 ? `Assistant:\n${segments.join('\n')}` : null
}

function serializeToolTurn(
  content: PromptToolMessage['content'],
  attachments: LocalCliAttachment[],
): string | null {
  const segments: string[] = []
  for (const part of content) {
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
  return segments.length > 0 ? segments.join('\n\n') : null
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

  const systemPrompt = systemParts.length > 0 ? systemParts.join('\n\n') : null
  const attachments: LocalCliAttachment[] = []

  if (nonSystemMessages.length === 1 && nonSystemMessages[0]!.role === 'user') {
    return {
      systemPrompt,
      prompt: serializeUserContent(nonSystemMessages[0]!.content, attachments),
      attachments,
    }
  }

  const turns: string[] = []
  for (const message of nonSystemMessages) {
    if (message.role === 'user') {
      turns.push(`User:\n${serializeUserContent(message.content, attachments)}`)
    } else if (message.role === 'assistant') {
      const turn = serializeAssistantTurn(message.content, attachments)
      if (turn !== null) {
        turns.push(turn)
      }
    } else {
      const turn = serializeToolTurn(message.content, attachments)
      if (turn !== null) {
        turns.push(turn)
      }
    }
  }

  return {
    systemPrompt,
    prompt: turns.join('\n\n'),
    attachments,
  }
}

/**
 * Append a non-empty instruction section to an optional system prompt,
 * separated by a blank line.
 */
export function appendSystemSection(base: string | null, section: string | null): string | null {
  if (section === null || section === '') {
    return base
  }
  if (base === null || base === '') {
    return section
  }
  return `${base}\n\n${section}`
}

/**
 * Build the system-prompt instructions requesting raw JSON output matching
 * `responseFormat`.
 */
export function buildJsonResponseSystemPrompt(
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
