import { browser } from 'wxt/browser'
import { xPostEnvelopeSchema, type XPostKind } from '@reflect/core/capture-envelope'
import { captureLookupResponseSchema } from './x-capture-messages.ts'
import { enqueueCapture, flushQueue } from './flush.ts'

interface SaveXPostOptions {
  kind?: XPostKind
  capturedAt?: string
  shouldAdmit?: () => Promise<boolean>
  selection?: string | undefined
}

export async function saveXPost(
  tabId: number,
  postId: string,
  {
    kind = 'x-bookmark',
    capturedAt = new Date().toISOString(),
    shouldAdmit,
    selection,
  }: SaveXPostOptions = {},
): Promise<void> {
  const tab = await browser.tabs.get(tabId)
  // X save actions can originate from the home timeline.
  if (tab.incognito || !tab.url || new URL(tab.url).origin !== 'https://x.com') {
    throw new Error('unsupported-tab')
  }
  // Page scripts can miss already-rendered tweets after extension installation or updates.
  // Preserve the URL even when authenticated post data cannot be captured.
  let post
  try {
    const response = captureLookupResponseSchema.parse(
      await browser.tabs.sendMessage(tabId, { type: 'x-capture:lookup', postId }, { frameId: 0 }),
    )
    const current = await browser.tabs.get(tabId)
    if (response.ok && current.url === response.pageUrl && response.post.id === postId) {
      post = response.post
    }
  } catch {
    // A missing bridge or closed tab does not erase the original save intent.
  }
  const envelope = xPostEnvelopeSchema.parse({
    version: 2,
    kind,
    id: crypto.randomUUID(),
    source: 'extension',
    capturedAt,
    selection,
    ...(post ? { data: post } : { postId }),
  })
  await enqueueCapture({ envelope }, shouldAdmit)
  await flushQueue()
}
