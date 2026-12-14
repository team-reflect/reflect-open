const MIRRORED_SELECTOR = 'style, link[rel="stylesheet"]'

function copyAttributes(from: Element, to: Element): void {
  for (const name of to.getAttributeNames()) {
    if (!from.hasAttribute(name)) {
      to.removeAttribute(name)
    }
  }
  for (const name of from.getAttributeNames()) {
    const value = from.getAttribute(name)
    if (value !== null && to.getAttribute(name) !== value) {
      to.setAttribute(name, value)
    }
  }
}

function cloneSheet(node: Element, into: Document): Element {
  const clone = into.importNode(node, true)
  clone.removeAttribute('crossorigin')
  return clone
}

/**
 * Keep the stylesheets of `source`'s head and the attributes of its `<html>`
 * and `<body>` (theme class, color scheme, CSS variables) on `target` until
 * the returned function runs, which removes the copied stylesheets.
 * Stylesheet links lose `crossorigin`.
 */
export function mirrorDocument(source: Document, target: Document): () => void {
  const clones = new Map<Element, Element>()

  const syncSheets = (): void => {
    const sheets = [...source.head.querySelectorAll(MIRRORED_SELECTOR)]
    for (const [original, clone] of clones) {
      if (!sheets.includes(original)) {
        clone.remove()
        clones.delete(original)
      }
    }
    let previous: Element | null = null
    for (const sheet of sheets) {
      let clone = clones.get(sheet)
      if (clone === undefined) {
        clone = cloneSheet(sheet, target)
        clones.set(sheet, clone)
      } else if (sheet instanceof HTMLStyleElement && clone.textContent !== sheet.textContent) {
        clone.textContent = sheet.textContent
      }
      const next: ChildNode | null =
        previous === null ? target.head.firstChild : previous.nextSibling
      if (clone !== next) {
        target.head.insertBefore(clone, next)
      }
      previous = clone
    }
  }

  const syncAttributes = (): void => {
    copyAttributes(source.documentElement, target.documentElement)
    copyAttributes(source.body, target.body)
  }

  syncSheets()
  syncAttributes()
  const sheetObserver = new MutationObserver(syncSheets)
  sheetObserver.observe(source.head, { childList: true, subtree: true, characterData: true })
  const attributeObserver = new MutationObserver(syncAttributes)
  attributeObserver.observe(source.documentElement, { attributes: true })
  attributeObserver.observe(source.body, { attributes: true })
  return () => {
    sheetObserver.disconnect()
    attributeObserver.disconnect()
    for (const clone of clones.values()) {
      clone.remove()
    }
  }
}
