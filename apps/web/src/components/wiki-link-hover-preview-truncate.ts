import { parseMarkdownAst, serializeMarkdownAst } from '@meowdown/markdown'

const MAX_PREVIEW_BLOCKS = 8
const MAX_PREVIEW_CHARS = 900

export interface TruncatedPreviewMarkdown {
  readonly content: string
  readonly truncated: boolean
}

/**
 * Cap a note body to a bounded prefix of top-level Markdown blocks before
 * mounting `<MarkdownPreview>` inside a hover card. Short notes pass through
 * verbatim without re-serialization.
 */
export function truncatePreviewMarkdown(markdown: string): TruncatedPreviewMarkdown {
  const document = parseMarkdownAst(markdown)
  if (document.children.length === 0) {
    return { content: markdown, truncated: false }
  }

  let charCount = 0
  let keptCount = 0
  for (const block of document.children) {
    if (keptCount >= MAX_PREVIEW_BLOCKS) break
    if (keptCount > 0 && charCount >= MAX_PREVIEW_CHARS) break
    if (block.position !== undefined) {
      charCount += block.position.to - block.position.from
    }
    keptCount += 1
  }

  if (keptCount >= document.children.length) {
    return { content: markdown, truncated: false }
  }

  const content = serializeMarkdownAst({
    ...document,
    children: document.children.slice(0, keptCount),
  })
  return { content, truncated: true }
}
