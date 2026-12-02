import { NOTE_TOOLS_NAMESPACE } from '../chat/note-tools-service.ts'

/**
 * Rewrites the AI SDK's OpenAI Responses requests into the shape ChatGPT plan
 * requests accept (https://developers.openai.com/siwc/models-and-inference).
 */

/**
 * Bodies above this size are compressed: ChatGPT rejects larger uncompressed bodies.
 */
export const CHATGPT_COMPRESS_THRESHOLD_BYTES = 1_000_000

const OMITTED_FIELDS = [
  'background',
  'conversation',
  'max_output_tokens',
  'max_tool_calls',
  'metadata',
  'moderation',
  'multi_agent',
  'prompt',
  'prompt_cache_retention',
  'safety_identifier',
  'temperature',
  'top_logprobs',
  'top_p',
  'truncation',
  'user',
  'previous_response_id',
  'service_tier',
  'prompt_cache_options',
  'context_management',
]

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The Responses request body with every ChatGPT plan rule applied.
 */
export function rewriteResponsesBody(body: JsonObject): JsonObject {
  const next: JsonObject = { ...body, store: false, stream: true }
  for (const field of OMITTED_FIELDS) {
    delete next[field]
  }
  if (Array.isArray(body['input'])) {
    next['input'] = body['input'].map(rewriteInputItem)
  }
  if (Array.isArray(body['tools'])) {
    next['tools'] = namespaceTools(body['tools'])
  }
  return next
}

function rewriteInputItem(item: unknown): unknown {
  if (!isObject(item)) {
    return item
  }
  if (item['role'] === 'system') {
    return { ...item, role: 'developer' }
  }
  if (item['type'] === 'reasoning') {
    const { id: _id, ...rest } = item
    return rest
  }
  if (item['type'] === 'function_call' && item['namespace'] == null) {
    return { ...item, namespace: NOTE_TOOLS_NAMESPACE.name }
  }
  return item
}

/**
 * Moves top-level function tools into the note tools namespace.
 */
function namespaceTools(tools: readonly unknown[]): unknown[] {
  const flat = tools.filter((tool) => isObject(tool) && tool['type'] === 'function')
  if (flat.length === 0) {
    return [...tools]
  }
  const rest = tools.filter((tool) => !flat.includes(tool))
  const existing = rest.find((tool): tool is JsonObject => {
    return (
      isObject(tool) && tool['type'] === 'namespace' && tool['name'] === NOTE_TOOLS_NAMESPACE.name
    )
  })
  if (existing !== undefined) {
    const tools: readonly unknown[] = Array.isArray(existing['tools']) ? existing['tools'] : []
    return rest.map((tool) => {
      return tool === existing ? { ...existing, tools: [...tools, ...flat] } : tool
    })
  }
  return [
    ...rest,
    {
      type: 'namespace',
      ...NOTE_TOOLS_NAMESPACE,
      tools: flat,
    },
  ]
}

/**
 * The body gzip-compressed when it is larger than the threshold.
 */
async function compressBody(
  text: string,
): Promise<{ body: string | Uint8Array<ArrayBuffer>; encoding: string | null }> {
  const bytes = new TextEncoder().encode(text)
  if (bytes.length <= CHATGPT_COMPRESS_THRESHOLD_BYTES) {
    return { body: text, encoding: null }
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
  return { body: new Uint8Array(await new Response(stream).arrayBuffer()), encoding: 'gzip' }
}

export interface ChatGptFetchOptions {
  /**
   * A new access token after the server rejected `rejected`.
   */
  readonly refreshAccessToken: (rejected: string) => Promise<string>
}

/**
 * Wraps `fetchFn` for the `chatgpt` provider: rewrites Responses requests,
 * compresses large bodies, retries a 401 once with a refreshed token, and
 * labels a stream without a content type.
 */
export function chatGptFetch(fetchFn: typeof fetch, options: ChatGptFetchOptions): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (init?.method !== 'POST' || !url.endsWith('/responses') || typeof init.body !== 'string') {
      return await fetchFn(input, init)
    }
    const parsed: unknown = JSON.parse(init.body)
    const text = JSON.stringify(isObject(parsed) ? rewriteResponsesBody(parsed) : parsed)
    const { body, encoding } = await compressBody(text)
    const headers = new Headers(init.headers)
    if (encoding !== null) {
      headers.set('Content-Encoding', encoding)
    }
    let response = await fetchFn(input, { ...init, headers, body })
    if (response.status === 401) {
      await response.body?.cancel()
      const rejected = headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''
      headers.set('Authorization', `Bearer ${await options.refreshAccessToken(rejected)}`)
      response = await fetchFn(input, { ...init, headers, body })
    }
    return withStreamContentType(response)
  }
}

function withStreamContentType(response: Response): Response {
  if (!response.ok || response.headers.get('Content-Type')?.includes('text/event-stream')) {
    return response
  }
  const contentType = response.headers.get('Content-Type')
  if (contentType !== null && !contentType.startsWith('text/plain')) {
    return response
  }
  const headers = new Headers(response.headers)
  headers.set('Content-Type', 'text/event-stream')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
