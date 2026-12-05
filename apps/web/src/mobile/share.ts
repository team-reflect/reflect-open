import type { ShareService } from '@reflect/app'

/**
 * Shares a note through the Web Share API. The iOS WKWebView exposes a
 * working `navigator.share` that presents `UIActivityViewController`, so no
 * native plugin is needed.
 *
 * `navigator.share` requires the tap's transient user activation, which any
 * `await` before the call consumes. So the content is read synchronously from
 * the open editor session's live buffer, which exists only on the note screen.
 */
export async function shareNote(share: ShareService, path: string): Promise<void> {
  await navigator.share(share.noteContent(path))
}
