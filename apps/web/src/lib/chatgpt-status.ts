import type { ChatGptEntryStatus } from '@reflect/core'

/**
 * The line a ChatGPT entry shows for a state that needs the user; null when connected.
 */
export function chatGptStatusMessage(status: ChatGptEntryStatus | undefined): string | null {
  switch (status) {
    case undefined:
    case 'connected':
      return null
    case 'reauth-required':
      return 'Signed out of ChatGPT. Reconnect to keep using your plan.'
    case 'plan-disabled':
      return 'Plan use is off for Reflect.'
    case 'not-eligible':
      return 'This ChatGPT account can’t use its plan in Reflect.'
    case 'usage-limit':
      return 'You’ve reached your ChatGPT usage limit for Reflect.'
  }
}

/**
 * The sign-in a ChatGPT entry offers for its state; null when none helps.
 */
export function chatGptReconnectAction(
  status: ChatGptEntryStatus | undefined,
): { label: string; forceConsent: boolean } | null {
  switch (status) {
    case 'reauth-required':
      return { label: 'Reconnect', forceConsent: false }
    case 'plan-disabled':
      return { label: 'Turn on plan use', forceConsent: true }
    default:
      return null
  }
}
