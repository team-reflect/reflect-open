import { useEffect } from 'react'
import { trackContextMenuPoints } from '@/services/browser-context-menu-service.tsx'
import { useOwnerWindow } from '@/windows/owner-window.ts'

/**
 * Mirrors the selectable regions in `styles/index.css`, plus `select-text`.
 */
const TEXT_REGION_SELECTOR =
  'input, textarea, [contenteditable], .reflect-editor, .reflect-chat-message, .reflect-protected-note, .select-text'

/**
 * Keep the web view's own context menu to text regions of this window, and
 * open the app's in-page context menus at the right-click.
 */
export function useSuppressDefaultContextMenu(): void {
  const ownerWindow = useOwnerWindow()
  useEffect(() => {
    const doc = ownerWindow.document
    const controller = new AbortController()
    doc.addEventListener(
      'contextmenu',
      (event) => {
        if (!(event.target instanceof Element && event.target.closest(TEXT_REGION_SELECTOR))) {
          event.preventDefault()
        }
      },
      { signal: controller.signal },
    )
    const untrack = trackContextMenuPoints(doc)
    return () => {
      controller.abort()
      untrack()
    }
  }, [ownerWindow])
}
