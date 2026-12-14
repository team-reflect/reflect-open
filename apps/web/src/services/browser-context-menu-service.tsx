import type { ContextMenuService } from '@reflect/app'
import { createRoot, type Root } from 'react-dom/client'

interface Point {
  readonly x: number
  readonly y: number
}

const points = new WeakMap<Document, Point>()
const roots = new WeakMap<Document, Root>()

/**
 * Remember where the context menus of `doc` open: at its last right-click.
 */
export function trackContextMenuPoints(doc: Document): () => void {
  const controller = new AbortController()
  // Capture phase: the right-clicked row stops the event from bubbling.
  doc.addEventListener(
    'contextmenu',
    (event) => {
      points.set(doc, { x: event.clientX, y: event.clientY })
    },
    { capture: true, signal: controller.signal },
  )
  return () => controller.abort()
}

/**
 * Context menus drawn in the page, at the last right-click in the document
 * of `realm()`, the window that opens them.
 */
export function createBrowserContextMenuService(
  realm: () => Window = () => window,
): ContextMenuService {
  let opened = 0
  if (!points.has(document)) {
    points.set(document, { x: 0, y: 0 })
    trackContextMenuPoints(document)
  }
  return {
    async open({ items, onSelect }) {
      const doc = realm().document
      const at = points.get(doc) ?? { x: 0, y: 0 }
      const { BrowserContextMenu } = await import('@/components/browser-context-menu.tsx')
      let root = roots.get(doc)
      if (root === undefined) {
        root = createRoot(doc.body.appendChild(doc.createElement('div')))
        roots.set(doc, root)
      }
      opened += 1
      // A new key replaces the open menu, even one that is still closing.
      root.render(<BrowserContextMenu key={opened} items={items} onSelect={onSelect} point={at} />)
    },
  }
}
