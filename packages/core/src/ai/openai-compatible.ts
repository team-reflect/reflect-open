import { normalizeOpenAICompatibleBaseUrl } from '../lib/http-url.ts'

export const OPENAI_COMPATIBLE_PROVIDER_ID = 'openai-compatible'

export const DEFAULT_OPENAI_COMPATIBLE_BASE_URL = 'http://localhost:1234/v1'

export const DEFAULT_OPENAI_COMPATIBLE_MODEL = 'local-model'

/**
 * True for an `http:` base URL that leaves this machine, so it crosses the
 * network unencrypted. This warns and never blocks, because LAN endpoints are
 * a legitimate setup.
 */
export function isPlainHttpRemoteBaseUrl(value: string): boolean {
  try {
    const url = new URL(normalizeOpenAICompatibleBaseUrl(value))
    if (url.protocol !== 'http:') {
      return false
    }
    return url.hostname !== 'localhost' && url.hostname !== '127.0.0.1' && url.hostname !== '[::1]'
  } catch {
    return false
  }
}
