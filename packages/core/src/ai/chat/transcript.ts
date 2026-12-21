import { z } from 'zod'
import type { ModelMessage } from '@reflect/modules/ai'
import type { ChatStreamEvent } from './chat-engine-service.ts'
import { noteToolCallSchema, noteToolResultSchema } from './note-tool-activity.ts'

/**
 * The chat conversation model. A {@link ChatTurn} is the single source of
 * truth for one exchange: the user's text and images, the assistant's
 * renderable parts, and the model-facing messages the turn contributed. The
 * history a new turn resends is derived via {@link buildHistory}, so the
 * transcript and the model's view never drift apart. `./chat-history-service`
 * persists the same record, so a restored conversation renders and resends
 * identically.
 *
 * Parts are built by folding the engine's {@link ChatStreamEvent}s with the
 * pure {@link appendEvent}.
 */

export const chatAttachmentSchema = z.object({
  id: z.string(),
  /**
   * Original filename, used as the preview's alt text.
   */
  name: z.string(),
  /**
   * IANA media type, e.g. `image/png`.
   */
  mediaType: z.string(),
  /**
   * The image bytes as a `data:` URL, rendered as-is and sent to the provider.
   */
  dataUrl: z.string(),
})

export type ChatAttachment = z.infer<typeof chatAttachmentSchema>

/**
 * Saved as JSON, so a shape change must still read saved parts.
 */
export const assistantPartSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  z.object({
    kind: z.literal('tool'),
    call: noteToolCallSchema,
    result: noteToolResultSchema.nullable(),
    error: z.string().nullable(),
  }),
  z.object({ kind: z.literal('notice'), tone: z.enum(['error', 'info']), text: z.string() }),
])

export type AssistantPart = z.infer<typeof assistantPartSchema>

/**
 * One user message and everything the assistant did in response.
 */
export interface ChatTurn {
  id: string
  userText: string
  /**
   * May be the whole user message, with empty `userText`.
   */
  attachments: ChatAttachment[]
  parts: AssistantPart[]
  /**
   * The model-facing messages this turn contributed once it settled.
   */
  responseMessages: ModelMessage[]
  status: 'streaming' | 'done'
}

export function isToolPending(part: Extract<AssistantPart, { kind: 'tool' }>): boolean {
  return part.result === null && part.error === null
}

/**
 * Shown when a turn settles with neither answer text nor a notice. A backstop
 * for the engine's `prepareStep` guard, and for an empty provider response.
 */
export const NO_REPLY_NOTICE =
  'I couldn’t finish answering — try narrowing your question or asking again.'

function hasRenderableReply(parts: AssistantPart[]): boolean {
  return parts.some(
    (part) => (part.kind === 'text' && part.text.trim() !== '') || part.kind === 'notice',
  )
}

/**
 * Fold one stream event into an assistant message's parts. Returns a new array.
 */
export function appendEvent(parts: AssistantPart[], event: ChatStreamEvent): AssistantPart[] {
  switch (event.type) {
    case 'text-delta': {
      const last = parts.at(-1)
      if (last?.kind === 'text') {
        return [...parts.slice(0, -1), { kind: 'text', text: last.text + event.text }]
      }
      return [...parts, { kind: 'text', text: event.text }]
    }
    case 'tool-call':
      return [...parts, { kind: 'tool', call: event.call, result: null, error: null }]
    case 'tool-result':
      return parts.map((part) => {
        return part.kind === 'tool' && part.call.toolCallId === event.result.toolCallId
          ? { ...part, result: event.result }
          : part
      })
    case 'tool-error':
      return settleTools(parts, event.message, event.toolCallId)
    case 'error':
      // A terminal event settles every pending tool call, so no chip keeps
      // spinning after its turn ends.
      return [
        ...settleTools(parts, event.message),
        { kind: 'notice', tone: 'error', text: event.message },
      ]
    case 'aborted':
      return [...settleTools(parts, 'Stopped.'), { kind: 'notice', tone: 'info', text: 'Stopped.' }]
    case 'complete': {
      // The SDK runs no tools after a step cut off by a length limit or a
      // content filter, and the turn still completes.
      const settled = settleTools(parts, 'Not run.')
      // A turn that settles with no reply gets a notice instead of silence.
      return hasRenderableReply(settled)
        ? settled
        : [...settled, { kind: 'notice', tone: 'info', text: NO_REPLY_NOTICE }]
    }
  }
}

/**
 * Mark pending tool parts as failed with `message`: only `toolCallId` when
 * given, otherwise every pending call.
 */
function settleTools(
  parts: AssistantPart[],
  message: string,
  toolCallId?: string,
): AssistantPart[] {
  return parts.map((part): AssistantPart => {
    return part.kind === 'tool' &&
      isToolPending(part) &&
      (toolCallId === undefined || part.call.toolCallId === toolCallId)
      ? { ...part, error: message }
      : part
  })
}

/**
 * Plain text when nothing is attached, otherwise image file parts followed by
 * the text, which is absent for a photo-only message.
 */
export function userMessage(text: string, attachments: readonly ChatAttachment[]): ModelMessage {
  if (attachments.length === 0) {
    return { role: 'user', content: text }
  }
  return {
    role: 'user',
    content: [
      ...attachments.map((attachment) => ({
        type: 'file' as const,
        data: attachment.dataUrl,
        mediaType: attachment.mediaType,
      })),
      ...(text === '' ? [] : [{ type: 'text' as const, text }]),
    ],
  }
}

/**
 * The model-facing history a new turn resends: each user message followed by
 * the messages its turn contributed, including tool calls and results.
 *
 * A turn with nothing to resend is omitted with its user message. Resending an
 * unanswered question would break the role alternation some providers
 * enforce, and invite an answer to a question the transcript shows as failed.
 */
export function buildHistory(turns: readonly ChatTurn[]): ModelMessage[] {
  return turns.flatMap((turn): ModelMessage[] => {
    const replies = resendableMessages(turn.responseMessages)
    return replies.length === 0 ? [] : [userMessage(turn.userText, turn.attachments), ...replies]
  })
}

/**
 * One turn's messages without the parts a later turn cannot resend:
 *
 * - Tool calls that the next message does not answer, left by a step that was
 *   cut off before its tools ran. The AI SDK refuses to send them.
 * - Reasoning. Providers need it only between tool calls of the same turn, and
 *   encrypted reasoning from one OpenAI account cannot be read by another when
 *   a conversation moves between BYOK and a ChatGPT plan.
 */
function resendableMessages(messages: readonly ModelMessage[]): ModelMessage[] {
  return messages.flatMap((message, index): ModelMessage[] => {
    if (message.role !== 'assistant' || typeof message.content === 'string') {
      return [message]
    }
    const next = messages[index + 1]
    const results = next?.role === 'tool' ? next.content : []
    const content = message.content.filter((part) => {
      return part.type === 'tool-call'
        ? results.some((result) => {
            return result.type === 'tool-result' && result.toolCallId === part.toolCallId
          })
        : part.type !== 'reasoning'
    })
    return content.length === 0 ? [] : [{ ...message, content }]
  })
}
