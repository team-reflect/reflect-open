import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

/**
 * Lowercase hex SHA-256 of the UTF-8 bytes of `text`.
 */
export async function sha256Hex(text: string): Promise<string> {
  // Fall back to the synchronous implementation if the Web Crypto API is not available (e.g. in some test environments).
  if (typeof globalThis?.crypto?.subtle?.digest !== 'function') {
    return sha256HexSync(text)
  }

  const bytes = new TextEncoder().encode(text)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return bytesToHex(new Uint8Array(digest))
}

/**
 * Lowercase hex SHA-256 of the UTF-8 bytes of `text`, computed synchronously.
 */
export function sha256HexSync(text: string): string {
  const bytes = new TextEncoder().encode(text)
  const digest = sha256(bytes)
  return bytesToHex(digest)
}
