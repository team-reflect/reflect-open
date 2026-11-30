import type {
  LanguageModelV3CallOptions,
  LanguageModelV3FunctionTool,
  LanguageModelV3ToolChoice,
} from '@ai-sdk/provider'
import { z } from 'zod'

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
 * A `toolChoice` value that requires the model to emit at least one tool call.
 */
export type RequiredToolChoice = Extract<LanguageModelV3ToolChoice, { type: 'required' | 'tool' }>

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
 * Resolved tool-calling contract for a single local CLI invocation.
 */
export interface ToolPlan {
  readonly allowedToolNames: ReadonlySet<string>
  readonly toolsEnabled: boolean
  readonly requiredToolChoice: RequiredToolChoice | null
  readonly systemPromptSection: string | null
}

/**
 * Build the system-prompt instructions describing Reflect's text-emulated
 * tool-calling envelope and the JSON schemas for `tools`.
 */
export function buildToolUseSystemPrompt(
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

/**
 * Resolve which function tools are permitted, whether a tool call is required,
 * and the optional tool-use system prompt section for a model call.
 */
export function resolveToolPlan(
  tools: LanguageModelV3CallOptions['tools'],
  toolChoice: LanguageModelV3ToolChoice | undefined,
): ToolPlan {
  const functionTools = (tools ?? []).filter(
    (tool): tool is LanguageModelV3FunctionTool => tool.type === 'function',
  )
  const allToolNames = new Set(functionTools.map((tool) => tool.name))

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
  const systemPromptSection = toolsEnabled
    ? buildToolUseSystemPrompt(promptTools, toolChoice)
    : null

  return {
    allowedToolNames,
    toolsEnabled,
    requiredToolChoice,
    systemPromptSection,
  }
}

type ParsedToolCallItem = Extract<ToolCallStreamItem, { type: 'tool-call' }>

function parseToolCallBody(
  rawBody: string,
  allowedToolNames: ReadonlySet<string>,
): ParsedToolCallItem | null {
  let decoded: unknown
  try {
    decoded = JSON.parse(rawBody.trim())
  } catch {
    return null
  }
  const parsed = rawToolCallPayloadSchema.safeParse(decoded)
  if (!parsed.success || !allowedToolNames.has(parsed.data.name)) {
    return null
  }
  return {
    type: 'tool-call',
    toolName: parsed.data.name,
    input: JSON.stringify(parsed.data.arguments ?? {}),
  }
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

type TagScanMatch =
  | { readonly kind: 'incomplete' }
  | { readonly kind: 'close'; readonly index: number }
  | { readonly kind: 'open'; readonly index: number }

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

  const resetTagScan = (offset: number): void => {
    scanOffset = offset
    inString = false
    escaped = false
  }

  // Incremental O(n) scan inside a tool-call envelope for the next top-level
  // `</reflect_tool_call>` or `<reflect_tool_call>` outside JSON string
  // literals. Pauses at a `<` whose trailing suffix could still grow into a
  // full tag when more chunks arrive.
  const advanceInsideTag = (): TagScanMatch => {
    let index = scanOffset
    while (index < buffer.length) {
      const char = buffer[index]
      if (inString) {
        if (char === '\n' || char === '\r') {
          // Raw line breaks cannot appear inside valid JSON string literals;
          // treat the string as broken so a later top-level tag can recover.
          inString = false
          escaped = false
        } else if (escaped) {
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
        if (remaining >= TOOL_CALL_CLOSE_TAG.length) {
          if (buffer.startsWith(TOOL_CALL_CLOSE_TAG, index)) {
            return { kind: 'close', index }
          }
        } else if (TOOL_CALL_CLOSE_TAG.startsWith(buffer.slice(index))) {
          scanOffset = index
          return { kind: 'incomplete' }
        }
        if (remaining >= TOOL_CALL_OPEN_TAG.length) {
          if (buffer.startsWith(TOOL_CALL_OPEN_TAG, index)) {
            return { kind: 'open', index }
          }
        } else if (TOOL_CALL_OPEN_TAG.startsWith(buffer.slice(index))) {
          scanOffset = index
          return { kind: 'incomplete' }
        }
      }
      index += 1
    }
    scanOffset = index
    return { kind: 'incomplete' }
  }

  const drain = (items: ToolCallStreamItem[]): void => {
    let cursor = 0
    while (cursor < buffer.length) {
      if (!insideTag) {
        const openIndex = buffer.indexOf(TOOL_CALL_OPEN_TAG, cursor)
        if (openIndex !== -1) {
          if (openIndex > cursor) {
            items.push({ type: 'text', text: buffer.slice(cursor, openIndex) })
          }
          cursor = openIndex + TOOL_CALL_OPEN_TAG.length
          insideTag = true
          resetTagScan(cursor)
          continue
        }
        const tail = cursor === 0 ? buffer : buffer.slice(cursor)
        const keepLength = partialOpenTagSuffixLength(tail)
        const safeLength = tail.length - keepLength
        if (safeLength > 0) {
          items.push({ type: 'text', text: tail.slice(0, safeLength) })
        }
        cursor = buffer.length - keepLength
        break
      }

      const match = advanceInsideTag()
      if (match.kind === 'incomplete') {
        break
      }
      if (match.kind === 'open') {
        // A top-level opening tag cannot appear inside valid JSON, so emit the
        // malformed prefix literally and start scanning the new envelope once.
        items.push({
          type: 'text',
          text: `${TOOL_CALL_OPEN_TAG}${buffer.slice(cursor, match.index)}`,
        })
        cursor = match.index + TOOL_CALL_OPEN_TAG.length
        insideTag = true
        resetTagScan(cursor)
        continue
      }

      const rawBody = buffer.slice(cursor, match.index)
      cursor = match.index + TOOL_CALL_CLOSE_TAG.length
      insideTag = false
      resetTagScan(cursor)

      const parsed = parseToolCallBody(rawBody, allowedToolNames)
      if (parsed !== null) {
        items.push(parsed)
      } else {
        items.push({
          type: 'text',
          text: `${TOOL_CALL_OPEN_TAG}${rawBody}${TOOL_CALL_CLOSE_TAG}`,
        })
      }
    }

    if (cursor > 0) {
      buffer = buffer.slice(cursor)
      scanOffset = Math.max(0, scanOffset - cursor)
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
      if (insideTag) {
        items.push({ type: 'text', text: `${TOOL_CALL_OPEN_TAG}${buffer}` })
        insideTag = false
        resetTagScan(0)
        buffer = ''
      } else if (buffer.length > 0) {
        items.push({ type: 'text', text: buffer })
        buffer = ''
      }
      return items
    },
  }
}
