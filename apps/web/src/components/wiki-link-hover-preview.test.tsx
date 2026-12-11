import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { WikiLinkHoverPreview } from './wiki-link-hover-preview.tsx'

const resolveImageUrl = (src: string): string => src

const LONG_PARAGRAPH = Array.from({ length: 200 }, (_, index) => `word${index}`).join(' ')
const LEADING_CODE_BLOCK = [
  '```ts',
  ...Array.from({ length: 16 }, (_, index) => `const value${index} = compute(${index})`),
  '```',
].join('\n')

async function renderCard(markdown: string, transform?: string): Promise<HTMLElement> {
  await renderInApp(
    <div className="w-80" style={{ transform }} data-testid="card">
      <WikiLinkHoverPreview
        path="notes/long.md"
        markdown={markdown}
        dateFormat="mdy"
        resolveImageUrl={resolveImageUrl}
      />
    </div>,
  )
  const body = page.getByTestId('wiki-link-hover-preview-body')
  await expect.element(body).toBeVisible()
  return body.element() as HTMLElement
}

async function renderSnappedCard(markdown: string, transform?: string): Promise<HTMLElement> {
  const body = await renderCard(markdown, transform)
  await expect.poll(() => body.style.maxHeight).not.toBe('')
  return body
}

function countLines(body: HTMLElement): { visible: number; cut: number } {
  const bottom = body.getBoundingClientRect().bottom
  const visibleTops = new Set<number>()
  let cut = 0
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    range.selectNodeContents(node)
    for (const rect of range.getClientRects()) {
      if (rect.height === 0 || rect.top >= bottom - 1) {
        continue
      }
      if (rect.bottom > bottom + 1) {
        cut += 1
      } else {
        visibleTops.add(Math.round(rect.top))
      }
    }
  }
  return { visible: visibleTops.size, cut }
}

describe('WikiLinkHoverPreview', () => {
  it('ends above the paragraph line that crosses the bottom edge', async () => {
    const body = await renderSnappedCard(LONG_PARAGRAPH)

    const lines = countLines(body)
    expect(lines.cut).toBe(0)
    expect(lines.visible).toBeGreaterThanOrEqual(6)
  })

  it('keeps the visible lines of a leading code block', async () => {
    const body = await renderSnappedCard(LEADING_CODE_BLOCK)

    const lines = countLines(body)
    expect(lines.cut).toBe(0)
    expect(lines.visible).toBeGreaterThanOrEqual(5)
  })

  it('ends above the crossing line when measured in a scaled card', async () => {
    const body = await renderSnappedCard(LONG_PARAGRAPH, 'scale(0.96)')

    page.getByTestId('card').element().removeAttribute('style')

    const lines = countLines(body)
    expect(lines.cut).toBe(0)
    expect(lines.visible).toBeGreaterThanOrEqual(6)
  })

  it('leaves a note that fits unclipped', async () => {
    const body = await renderCard('# Alpha\n\nBody paragraph.')

    expect(body.scrollHeight).toBe(body.clientHeight)
  })
})
