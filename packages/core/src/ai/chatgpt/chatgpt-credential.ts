import { z } from 'zod'
import type { SecretStoreService } from '../../secrets/secret-store-service.ts'

/**
 * The keychain account name holding the ChatGPT tokens of an entry.
 */
export function chatGptCredentialName(configId: string): string {
  return `chatgpt-auth:${configId}`
}

const chatGptCredentialSchema = z.object({
  version: z.literal(1),
  clientId: z.string().min(1),
  subject: z.string().min(1),
  email: z.string(),
  name: z.string(),
  accessToken: z.string().min(1).nullable(),
  refreshToken: z.string().min(1).nullable(),
  idToken: z.string().min(1).nullable(),
  expiresAt: z.number(),
  earliestRefreshAt: z.number().nullable(),
  scopes: z.array(z.string()),
  savedAt: z.number(),
})

/**
 * The keychain record of a ChatGPT entry. The token fields are null after a
 * sign-out; the account fields stay for a later sign-in.
 */
export type ChatGptCredential = z.infer<typeof chatGptCredentialSchema>

/**
 * The stored credential of `configId`, or null when none or unreadable.
 */
export async function readChatGptCredential(
  secretStore: SecretStoreService,
  configId: string,
): Promise<ChatGptCredential | null> {
  const raw = await secretStore.get(chatGptCredentialName(configId))
  if (raw === null) {
    return null
  }
  try {
    const parsed = chatGptCredentialSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export async function writeChatGptCredential(
  secretStore: SecretStoreService,
  configId: string,
  credential: ChatGptCredential,
): Promise<void> {
  await secretStore.set(chatGptCredentialName(configId), JSON.stringify(credential))
}

export async function deleteChatGptCredential(
  secretStore: SecretStoreService,
  configId: string,
): Promise<void> {
  await secretStore.delete(chatGptCredentialName(configId))
}

/**
 * The credential without its tokens.
 */
export function withoutTokens(credential: ChatGptCredential): ChatGptCredential {
  return { ...credential, accessToken: null, refreshToken: null, idToken: null }
}
