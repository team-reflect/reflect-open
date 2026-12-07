import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { WikiLinkHoverPreview } from './wiki-link-hover-preview.tsx'

const resolveImageUrl = (src: string): string => src

describe('WikiLinkHoverPreview', () => {
  it('snaps overflowing rich text to a complete line boundary and fits inside 12rem', async () => {
    const longNote = [
      '# Architecture notes',
      '',
      'First paragraph explaining how the sync engine batches writes and keeps the local index consistent across restarts.',
      '',
      'Second paragraph describing how hover previews cap top-level Markdown blocks before mounting the preview editor.',
      '',
      '- Bullet one with enough words to wrap onto a second line inside the narrow preview card.',
      '- Bullet two verifying that no line of text gets sliced horizontally at the bottom edge.',
      '- Bullet three that overflows the preview budget and should be hidden completely.',
      '- Bullet four well below the fold.',
    ].join('\n')

    await renderInApp(
      <div className="w-80 rounded-xl border border-border bg-popover shadow-md">
        <WikiLinkHoverPreview
          path="notes/architecture.md"
          markdown={longNote}
          dateFormat="mdy"
          resolveImageUrl={resolveImageUrl}
        />
      </div>,
    )

    const card = page.getByTestId('wiki-link-hover-preview')
    const body = page.getByTestId('wiki-link-hover-preview-body')
    await expect.element(card).toBeVisible()
    await expect.element(body).toBeVisible()

    const cardRect = card.element().getBoundingClientRect()
    expect(cardRect.height).toBeLessThanOrEqual(192.5)

    const bodyEl = body.element()
    const bodyRect = bodyEl.getBoundingClientRect()
    const walker = document.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let textNode = walker.nextNode()
    while (textNode !== null) {
      if (textNode.textContent && textNode.textContent.trim().length > 0) {
        range.selectNodeContents(textNode)
        for (const rect of range.getClientRects()) {
          if (rect.width <= 0 || rect.height <= 0) continue
          const crossesBottom = rect.top < bodyRect.bottom - 1 && rect.bottom > bodyRect.bottom + 1
          expect(crossesBottom).toBe(false)
        }
      }
      textNode = walker.nextNode()
    }
  })

  it('omits the overflow indicator for short notes', async () => {
    await renderInApp(
      <div className="w-80 rounded-xl border border-border bg-popover shadow-md">
        <WikiLinkHoverPreview
          path="notes/short.md"
          markdown={'# Short\n\nJust one line.'}
          dateFormat="mdy"
          resolveImageUrl={resolveImageUrl}
        />
      </div>,
    )

    await expect.element(page.getByTestId('wiki-link-hover-preview')).toBeVisible()
    await expect.element(page.getByTestId('wiki-link-hover-preview-more')).not.toBeInTheDocument()
  })
})
