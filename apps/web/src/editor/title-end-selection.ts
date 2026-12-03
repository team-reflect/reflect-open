import { isNodeOfType } from '@meowdown/core'
import type { SelectionHint } from '@meowdown/react'

/**
 * Selects the end of a leading heading, or the document start when the first
 * block is not a heading.
 */
export const selectTitleEnd: SelectionHint = (doc) => {
  const first = doc.firstChild
  if (first && isNodeOfType(first, 'heading')) {
    const position = 1 + first.content.size
    return { type: 'text', anchor: position, head: position }
  }
  return 'start'
}
