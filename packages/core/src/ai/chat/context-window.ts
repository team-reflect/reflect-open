import type { ModelMessage } from '@reflect/modules/ai'
import { MAX_NOTE_CONTENT_CHARS, MAX_READ_NOTES } from './read-notes.ts'

/**
 * The moving context window: fit a conversation's model-facing history into
 * a model's context budget before each turn. Both stages are deterministic
 * and make no summarization calls on the user's BYOK key:
 *
 * 1. **Elide** old tool results. A single `read_notes` result can be large,
 *    so dropping whole turns first would evict real conversation to keep
 *    note dumps the model has already digested.
 * 2. **Drop** the oldest turns whole. Trimming happens only at turn
 *    boundaries (a segment starts at each `user` message), so a tool call is
 *    never split from its result. Providers reject dangling pairs.
 *
 * Token counts are estimates. Every constant errs toward sending less.
 */

/**
 * Rough chars-per-token for prose and JSON. The headroom factor covers the error.
 */
const CHARS_PER_TOKEN = 4

/**
 * Flat per-image estimate. Providers downscale images and bill far below the
 * data URL's size, so estimating from `data.length` would overshoot.
 */
const IMAGE_TOKENS = 1_600

/**
 * Per-message framing overhead, such as role markers.
 */
const MESSAGE_OVERHEAD_TOKENS = 4

/**
 * History budget ceiling even on larger models: beyond it, the extra recall
 * is not worth the per-turn BYOK cost, and some providers bill long-context
 * requests at a higher rate.
 */
const PRACTICAL_WINDOW_CEILING = 200_000

/**
 * Reserve for what the turn adds after trimming, sized to one full read_notes
 * batch. A reply-only reserve would let the window overflow mid-turn.
 */
const TURN_RESERVE_TOKENS = (MAX_READ_NOTES * MAX_NOTE_CONTENT_CHARS) / CHARS_PER_TOKEN

/**
 * Spend at most this share of the budget, to absorb estimation error.
 */
const ESTIMATE_HEADROOM = 0.8

/**
 * The newest turns keep their tool results verbatim during elision.
 */
const KEEP_INTACT_SEGMENTS = 2

/**
 * Replaces an elided tool result, so the model still sees that a call happened.
 */
const ELIDED_TOOL_RESULT = '[Old tool result elided to fit the context window.]'

export interface ContextWindowOptions {
  /**
   * The model's context window in tokens (`modelContextWindow`).
   */
  contextWindow: number
  /**
   * Counted against the window.
   */
  systemPrompt: string
}

type ContentPart = Exclude<ModelMessage['content'], string>[number]

export function estimateTokens(message: ModelMessage): number {
  const content: string | readonly ContentPart[] = message.content
  if (typeof content === 'string') {
    return MESSAGE_OVERHEAD_TOKENS + textTokens(content)
  }
  return content.reduce((total, part) => total + partTokens(part), MESSAGE_OVERHEAD_TOKENS)
}

function partTokens(part: ContentPart): number {
  switch (part.type) {
    case 'text':
    case 'reasoning':
      return textTokens(part.text)
    case 'file':
      // Attachments arrive as image file parts. Other files count by JSON size.
      return part.mediaType.startsWith('image') ? IMAGE_TOKENS : textTokens(JSON.stringify(part))
    default:
      // The JSON encoding is what travels.
      return textTokens(JSON.stringify(part))
  }
}

function textTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

function totalTokens(messages: readonly ModelMessage[]): number {
  return messages.reduce((total, message) => total + estimateTokens(message), 0)
}

/**
 * Fit `messages` into the model's context budget. Under budget the history
 * passes through untouched. Over budget, old tool results are elided first,
 * then the oldest turns are dropped whole. The newest turn always survives,
 * even over budget: the provider's own limit is the backstop.
 */
export function fitToContextWindow(
  messages: ModelMessage[],
  options: ContextWindowOptions,
): ModelMessage[] {
  const window = Math.min(options.contextWindow, PRACTICAL_WINDOW_CEILING)
  const budget = Math.floor(
    (window - textTokens(options.systemPrompt) - TURN_RESERVE_TOKENS) * ESTIMATE_HEADROOM,
  )
  if (totalTokens(messages) <= budget) {
    return messages
  }

  const segments = splitIntoTurnSegments(messages)
  const elided = segments.map((segment, index) => {
    return index < segments.length - KEEP_INTACT_SEGMENTS ? segment.map(elideToolResults) : segment
  })

  // Keep the longest newest-first run of whole segments that fits.
  const kept: ModelMessage[][] = []
  let used = 0
  for (let index = elided.length - 1; index >= 0; index -= 1) {
    const segment = elided[index]
    if (segment === undefined) {
      continue
    }
    const cost = totalTokens(segment)
    if (kept.length > 0 && used + cost > budget) {
      break
    }
    kept.unshift(segment)
    used += cost
  }
  return kept.flat()
}

/**
 * Each segment starts at a `user` message and carries the assistant's
 * response. Trimming whole segments keeps tool pairs intact.
 */
function splitIntoTurnSegments(messages: ModelMessage[]): ModelMessage[][] {
  const segments: ModelMessage[][] = []
  for (const message of messages) {
    const current = segments.at(-1)
    if (message.role === 'user' || current === undefined) {
      segments.push([message])
    } else {
      current.push(message)
    }
  }
  return segments
}

/**
 * The call/result pairing survives, because providers require it.
 */
function elideToolResults(message: ModelMessage): ModelMessage {
  if (message.role !== 'tool') {
    return message
  }
  return {
    ...message,
    content: message.content.map((part) => {
      return part.type === 'tool-result'
        ? { ...part, output: { type: 'text' as const, value: ELIDED_TOOL_RESULT } }
        : part
    }),
  }
}
