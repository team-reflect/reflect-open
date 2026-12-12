import { useLayoutEffect, useMemo, useState, type ReactElement } from 'react'
import type { ImageUrlResolver, WikiEmbedResolver } from '@meowdown/core'
import { MarkdownPreview } from '@/editor/markdown-preview.tsx'
import { dateFromDailyPath, type DateFormat, formatDayLabel } from '@reflect/core'
import { truncatePreviewMarkdown } from './wiki-link-hover-preview-truncate.ts'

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

// Meowdown's `12rem` hover card minus the `py-3` around this body.
const PREVIEW_BODY_MAX_HEIGHT_PX = 168

function measureSnappedClipHeight(container: HTMLElement): number | null {
  if (container.scrollHeight <= PREVIEW_BODY_MAX_HEIGHT_PX + 1) {
    return null
  }

  const containerTop = container.getBoundingClientRect().top
  let lastCompleteBottom = 0
  let firstOverflowTop = Infinity

  const recordBox = (rect: DOMRect): void => {
    if (rect.width <= 0 || rect.height <= 0) return
    const top = rect.top - containerTop
    const bottom = rect.bottom - containerTop
    if (bottom <= PREVIEW_BODY_MAX_HEIGHT_PX + 0.5) {
      if (bottom > lastCompleteBottom) lastCompleteBottom = bottom
    } else if (top < firstOverflowTop) {
      firstOverflowTop = top
    }
  }

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let textNode = walker.nextNode()
  while (textNode !== null) {
    if (textNode.textContent && textNode.textContent.trim().length > 0) {
      range.selectNodeContents(textNode)
      for (const rect of range.getClientRects()) {
        recordBox(rect)
      }
    }
    textNode = walker.nextNode()
  }

  for (const element of container.querySelectorAll('img, hr, pre')) {
    recordBox(element.getBoundingClientRect())
  }

  const snapped = Math.min(Math.ceil(lastCompleteBottom), Math.floor(firstOverflowTop))
  return snapped > 0 ? snapped : PREVIEW_BODY_MAX_HEIGHT_PX
}

/**
 * Snap the clip box to the bottom of the last fully visible line, so the
 * card's bottom edge never cuts through text.
 */
function useLineSnappedClip(): {
  setBody: (node: HTMLDivElement | null) => void
  clipHeightPx: number | null
} {
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const [clipHeightPx, setClipHeightPx] = useState<number | null>(null)

  useLayoutEffect(() => {
    if (body === null) {
      return
    }

    const update = (): void => {
      setClipHeightPx(measureSnappedClipHeight(body))
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(body)
    for (const child of body.children) {
      observer.observe(child)
    }
    return () => observer.disconnect()
  }, [body])

  return { setBody, clipHeightPx }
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
  const content = useMemo(() => truncatePreviewMarkdown(markdown), [markdown])
  const { setBody, clipHeightPx } = useLineSnappedClip()

  return (
    <div
      className="reflect-hover-preview px-3.5 py-3 text-xs text-popover-foreground"
      data-testid="wiki-link-hover-preview"
    >
      <div
        ref={setBody}
        className="overflow-hidden"
        data-testid="wiki-link-hover-preview-body"
        style={{ maxHeight: `${clipHeightPx ?? PREVIEW_BODY_MAX_HEIGHT_PX}px` }}
      >
        {dailyDate !== null ? (
          <div className="reflect-daily-subject mb-1">{formatDayLabel(dailyDate, dateFormat)}</div>
        ) : null}
        {empty ? (
          <p className="text-text-muted italic">Empty note</p>
        ) : (
          <MarkdownPreview
            content={content}
            sourcePath={path}
            resolveImageUrl={resolveImageUrl}
            resolveWikiEmbed={resolveWikiEmbed}
            interactive={false}
            className="text-xs leading-relaxed"
          />
        )}
      </div>
    </div>
  )
}
