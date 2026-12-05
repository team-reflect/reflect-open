import type { ReactElement } from 'react'
import type { ImageUrlResolver, WikiEmbedResolver } from '@meowdown/core'
import { MarkdownPreview } from '@/editor/markdown-preview.tsx'
import { dateFromDailyPath, type DateFormat, formatDayLabel } from '@reflect/core'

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
      className="reflect-hover-preview max-h-48 overflow-hidden px-3.5 py-3 text-xs text-popover-foreground"
      data-testid="wiki-link-hover-preview"
    >
      <div>
        {dailyDate !== null ? (
          <div className="reflect-daily-subject mb-1">{formatDayLabel(dailyDate, dateFormat)}</div>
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
  )
}
