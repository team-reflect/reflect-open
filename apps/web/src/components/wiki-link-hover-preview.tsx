import type { ReactElement } from 'react'
import type { ImageUrlResolver, WikiEmbedResolver } from '@meowdown/core'
import { MarkdownPreview } from '@/editor/markdown-preview.tsx'
import { dateFromDailyPath, type DateFormat, formatDayLabel } from '@reflect/core'
import { noop } from '@ocavue/utils'

interface WikiLinkHoverPreviewProps {
  path: string
  /**
   * The note body with frontmatter already stripped.
   */
  markdown: string
  dateFormat: DateFormat
  resolveImageUrl: ImageUrlResolver
  /**
   * Classify the note's `![[embeds]]`, resolved from its own folder.
   */
  resolveWikiEmbed?: WikiEmbedResolver
}

/**
 * Shrink `body` so that it ends above the first text line that crosses its bottom edge.
 */
function snapToLine(body: HTMLElement, content: HTMLElement): void {
  body.style.maxHeight = ''
  const limitPx = body.clientHeight
  if (content.offsetHeight <= limitPx) {
    return
  }

  const bodyRect = body.getBoundingClientRect()
  const scale = bodyRect.width / body.offsetWidth
  const edgePx = bodyRect.top + limitPx * scale
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let clipPx = edgePx
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    range.selectNodeContents(node)
    let below = false
    for (const rect of range.getClientRects()) {
      if (rect.height === 0) {
        continue
      }
      if (rect.top >= edgePx) {
        below = true
      } else if (rect.bottom > edgePx && node.parentElement !== null) {
        const lineHeightPx = parseFloat(getComputedStyle(node.parentElement).lineHeight) * scale
        const leadingPx = lineHeightPx - rect.height
        clipPx = Math.min(clipPx, leadingPx > 0 ? rect.top - leadingPx / 2 : rect.top)
      }
    }
    if (below) {
      break
    }
  }
  body.style.maxHeight = `${Math.floor((clipPx - bodyRect.top) / scale)}px`
}

function observeLineSnap(body: HTMLDivElement): () => void {
  const content = body.firstElementChild
  if (!(content instanceof HTMLElement)) {
    return noop
  }
  const observer = new ResizeObserver(() => snapToLine(body, content))
  observer.observe(content)
  return () => observer.disconnect()
}

/**
 * Reflect's passive body for Meowdown's wiki-link hover card. Meowdown owns
 * the card chrome, sizing, and lifecycle; this renders only the content, from
 * a snapshot read at hover time. The `reflect-hover-preview` class re-scales
 * the editor type ramp to the card's compact size (styles/index.css).
 */
export function WikiLinkHoverPreview({
  path,
  markdown,
  dateFormat,
  resolveImageUrl,
  resolveWikiEmbed,
}: WikiLinkHoverPreviewProps): ReactElement {
  const dailyDate = dateFromDailyPath(path)
  const empty = markdown.trim().length === 0

  return (
    <div
      className="reflect-hover-preview px-3.5 py-3 text-xs text-popover-foreground"
      data-testid="wiki-link-hover-preview"
    >
      <div
        ref={observeLineSnap}
        className="max-h-41.5 overflow-hidden"
        data-testid="wiki-link-hover-preview-body"
      >
        <div>
          {dailyDate !== null ? (
            <div className="reflect-daily-subject mb-1">
              {formatDayLabel(dailyDate, dateFormat)}
            </div>
          ) : null}
          {empty ? (
            <p className="text-text-muted italic">Empty note</p>
          ) : (
            <MarkdownPreview
              content={markdown}
              sourcePath={path}
              resolveImageUrl={resolveImageUrl}
              resolveWikiEmbed={resolveWikiEmbed}
              interactive={false}
              className="text-xs leading-relaxed"
            />
          )}
        </div>
      </div>
    </div>
  )
}
