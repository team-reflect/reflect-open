import { APICallError, type LanguageModelMiddleware } from '@reflect/modules/ai'

/**
 * What a ChatGPT plan request failure means for the user:
 * - `usage-limit`: the account used up its plan usage for Reflect.
 * - `not-eligible`: the account or workspace cannot use its plan in Reflect.
 * - `reauth`: the sign-in is no longer accepted.
 * - `unsupported`: the request asked for something plan requests do not support.
 * - `unavailable`: the service is down for now.
 */
export type ChatGptPlanErrorKind =
  | 'usage-limit'
  | 'not-eligible'
  | 'reauth'
  | 'unsupported'
  | 'unavailable'

/**
 * Where users manage their ChatGPT plan usage.
 */
export const CHATGPT_MANAGE_USAGE_URL = 'https://chatgpt.com/settings/usage'

/**
 * A ChatGPT plan request failure with a known meaning.
 */
export class ChatGptPlanError extends Error {
  readonly kind: ChatGptPlanErrorKind
  readonly code: string

  constructor(kind: ChatGptPlanErrorKind, code: string, options?: ErrorOptions) {
    super(chatGptPlanErrorMessage(kind), options)
    this.name = 'ChatGptPlanError'
    this.kind = kind
    this.code = code
  }
}

function chatGptPlanErrorMessage(kind: ChatGptPlanErrorKind): string {
  switch (kind) {
    case 'usage-limit':
      return 'You’ve reached your ChatGPT usage limit for Reflect.'
    case 'not-eligible':
      return 'This ChatGPT account can’t be used with Reflect.'
    case 'reauth':
      return 'Reconnect ChatGPT to keep using your plan.'
    case 'unsupported':
      return 'Your ChatGPT plan doesn’t support this request.'
    case 'unavailable':
      return 'ChatGPT is unavailable right now. Try again later.'
  }
}

const KIND_BY_CODE: Record<string, ChatGptPlanErrorKind> = {
  usage_limit_exceeded: 'usage-limit',
  usage_unavailable: 'unavailable',
  user_not_eligible: 'not-eligible',
  unsupported_capability: 'unsupported',
  route_not_supported: 'unsupported',
  invalid_user: 'reauth',
  user_unavailable: 'unavailable',
}

/**
 * The kind of a ChatGPT error code, or null for a code without a known meaning.
 */
export function chatGptPlanErrorKind(code: string): ChatGptPlanErrorKind | null {
  if (code.startsWith('chatpass_')) {
    return 'unsupported'
  }
  const match = /^subscription_sharing_(?:v2_)?(.+)$/.exec(code)
  return match === null ? null : (KIND_BY_CODE[match[1]!] ?? null)
}

/**
 * The error code inside an API error body or a stream error part.
 */
function errorCode(value: unknown): string | null {
  if (typeof value === 'string') {
    try {
      return errorCode(JSON.parse(value))
    } catch {
      return null
    }
  }
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const record = value as { code?: unknown; error?: unknown; response?: unknown }
  if (typeof record.code === 'string') {
    return record.code
  }
  return errorCode(record.error) ?? errorCode(record.response)
}

/**
 * `error` as a {@link ChatGptPlanError} when it carries a known ChatGPT code.
 */
export function toChatGptPlanError(error: unknown): ChatGptPlanError | null {
  if (error instanceof ChatGptPlanError) {
    return error
  }
  const code = APICallError.isInstance(error)
    ? (errorCode(error.data) ?? errorCode(error.responseBody))
    : errorCode(error)
  const kind = code === null ? null : chatGptPlanErrorKind(code)
  return kind === null || code === null ? null : new ChatGptPlanError(kind, code, { cause: error })
}

/**
 * Applies the request rules the provider options carry, and turns ChatGPT
 * error codes into {@link ChatGptPlanError}s. Only `unavailable` errors stay
 * retryable: the SDK retries an `APICallError` only, so a usage limit is never
 * retried.
 */
export function chatGptMiddleware(listener: {
  /**
   * Hears every classified error.
   */
  readonly onError: (error: ChatGptPlanError) => void
  /**
   * Hears every stream that finished.
   */
  readonly onFinish: () => void
}): LanguageModelMiddleware {
  const classify = (error: unknown): unknown => {
    const planError = toChatGptPlanError(error)
    if (planError === null) {
      return error
    }
    listener.onError(planError)
    return planError.kind === 'unavailable' ? error : planError
  }
  return {
    specificationVersion: 'v3',
    transformParams: ({ params }) => {
      const { temperature: _t, topP: _p, maxOutputTokens: _m, ...rest } = params
      return Promise.resolve({
        ...rest,
        providerOptions: {
          ...params.providerOptions,
          openai: {
            ...params.providerOptions?.['openai'],
            store: false,
            systemMessageMode: 'developer',
          },
        },
      })
    },
    wrapStream: async ({ doStream }) => {
      let result
      try {
        result = await doStream()
      } catch (error) {
        throw classify(error)
      }
      return {
        ...result,
        stream: result.stream.pipeThrough(
          new TransformStream({
            transform(part, controller) {
              if (part.type === 'finish') {
                listener.onFinish()
              }
              controller.enqueue(
                part.type === 'error' ? { ...part, error: classify(part.error) } : part,
              )
            },
          }),
        ),
      }
    },
  }
}
