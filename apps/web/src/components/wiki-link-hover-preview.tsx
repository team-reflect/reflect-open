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

// Fits inside Meowdown's `max-height: 12rem` (192 px) hover card after `py-3` (24 px).
const PREVIEW_BODY_MAX_HEIGHT_PX = 168
// Space reserved for the static `…` indicator row (`mt-1` + `text-xs leading-none`).
const MORE_INDICATOR_HEIGHT_PX = 16

function supportsAutoLineClamp(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('line-clamp', 'auto')
  )
}

interface ClipMeasurement {
  readonly clipHeightPx: number | null
  readonly overflowing: boolean
}

function measureSnappedClipHeight(
  container: HTMLElement,
  maxHeightPx: number,
  alreadyTruncated: boolean,
): ClipMeasurement {
  const overflowing = container.scrollHeight > maxHeightPx + 1
  const budgetPx =
    overflowing || alreadyTruncated ? maxHeightPx - MORE_INDICATOR_HEIGHT_PX : maxHeightPx
  if (container.scrollHeight <= budgetPx + 1) {
    return { clipHeightPx: null, overflowing }
  }

  const containerTop = container.getBoundingClientRect().top
  let lastCompleteBottom = 0
  let firstOverflowTop = Infinity

  const recordBox = (rect: DOMRect): void => {
    if (rect.width <= 0 || rect.height <= 0) return
    const top = rect.top - containerTop
    const bottom = rect.bottom - containerTop
    if (bottom <= budgetPx + 0.5) {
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

  if (lastCompleteBottom > 0) {
    const safeCeiling = firstOverflowTop < Infinity ? Math.floor(firstOverflowTop) : budgetPx
    const snapped = Math.min(Math.ceil(lastCompleteBottom), safeCeiling)
    if (snapped > 0) {
      return { clipHeightPx: snapped, overflowing: true }
    }
  }

  return { clipHeightPx: budgetPx, overflowing: true }
}

/**
 * Snap the fallback clip box to the bottom of the last fully visible line when
 * standard `line-clamp: auto` is unavailable.
 */
function useLineSnappedClip(
  enabled: boolean,
  truncated: boolean,
): {
  setBody: (node: HTMLDivElement | null) => void
  clipHeightPx: number | null
  overflowing: boolean
} {
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const [measurement, setMeasurement] = useState<ClipMeasurement>({
    clipHeightPx: null,
    overflowing: false,
  })

  useLayoutEffect(() => {
    if (!enabled || body === null) {
      return
    }

    const update = (): void => {
      const next = measureSnappedClipHeight(body, PREVIEW_BODY_MAX_HEIGHT_PX, truncated)
      setMeasurement((current) => {
        return current.clipHeightPx === next.clipHeightPx &&
          current.overflowing === next.overflowing
          ? current
          : next
      })
    }

    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(body)
    for (const child of body.children) {
      observer.observe(child)
    }
    return () => observer.disconnect()
  }, [body, enabled, truncated])

  return {
    setBody,
    clipHeightPx: enabled ? measurement.clipHeightPx : null,
    overflowing: enabled ? measurement.overflowing : false,
  }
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
  const { content, truncated } = useMemo(
    () => (empty ? { content: '', truncated: false } : truncatePreviewMarkdown(markdown)),
    [empty, markdown],
  )
  const autoLineClamp = supportsAutoLineClamp()
  const { setBody, clipHeightPx, overflowing } = useLineSnappedClip(
    !autoLineClamp && !empty,
    truncated,
  )
  const showMore = !autoLineClamp && (truncated || overflowing)
  const bodyMaxHeightPx =
    clipHeightPx ??
    (showMore ? PREVIEW_BODY_MAX_HEIGHT_PX - MORE_INDICATOR_HEIGHT_PX : PREVIEW_BODY_MAX_HEIGHT_PX)

  return (
    <div
      className="reflect-hover-preview px-3.5 py-3 text-xs text-popover-foreground"
      data-testid="wiki-link-hover-preview"
    >
      <div
        ref={setBody}
        className="reflect-hover-preview-body"
        data-testid="wiki-link-hover-preview-body"
        style={{ maxHeight: `${bodyMaxHeightPx}px` }}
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
      {showMore ? (
        <div
          className="mt-1 text-xs leading-none text-text-muted"
          data-testid="wiki-link-hover-preview-more"
        >
          …
        </div>
      ) : null}
    </div>
  )
}
